-- Apply transactionally after trip-equipment-freshness-v1.sql, with discovery closed.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close discovery before upgrading review equipment source integrity'; END IF;
END $$;

-- Only the original, source-validated submission or a uniquely proven legacy selection
-- writes this anchor. An equipment scope can retire without erasing a review's source.
CREATE TABLE rmg_private.review_equipment_origins_v1 (
 review_id uuid PRIMARY KEY REFERENCES public.reviews ON DELETE CASCADE,
 guide_id uuid NOT NULL REFERENCES public.guides,
 jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR','WA')),
 source_id text NOT NULL
);
ALTER TABLE rmg_private.review_equipment_origins_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.review_equipment_origins_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Count distinct listing identities even if a carrier is held or publishes no offerings.
-- Multiple proofs for the very same jurisdiction and source are one identity.
CREATE FUNCTION rmg_private.unique_equipment_review_source_v1(gid uuid)
RETURNS TABLE(jurisdiction text,source_id text) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT min(identity.jurisdiction),min(identity.source_id) FROM (
  SELECT m.jurisdiction,m.source_id FROM rmg_private.guide_identity_map m WHERE m.guide_id=gid
  UNION SELECT 'WA',p.source_id FROM rmg_private.wa_review_pilot_v1 p WHERE p.guide_id=gid
  UNION SELECT 'WA',w.source_id FROM rmg_private.wa_listed_review_identity_v1 w WHERE w.review_identity=gid
  UNION SELECT 'WA',c.source_id FROM rmg_private.wa_catalog_review_targets_v1 c WHERE c.review_identity=gid
 ) identity HAVING count(*)=1
$$;
CREATE FUNCTION rmg_private.equipment_review_source_v1(rid uuid,gid uuid)
RETURNS TABLE(jurisdiction text,source_id text) LANGUAGE sql STABLE SET search_path='' AS $$
 WITH recorded AS MATERIALIZED (
  SELECT o.guide_id,o.jurisdiction,o.source_id FROM rmg_private.review_equipment_origins_v1 o WHERE o.review_id=rid
 )
 SELECT source.* FROM (
  SELECT o.jurisdiction,o.source_id FROM recorded o WHERE o.guide_id=gid
  UNION ALL
  SELECT u.* FROM rmg_private.unique_equipment_review_source_v1(gid) u WHERE NOT EXISTS(SELECT 1 FROM recorded)
 ) source WHERE EXISTS(SELECT 1 FROM public.reviews r WHERE r.id=rid AND r.guide_id=gid)
$$;
REVOKE ALL ON FUNCTION rmg_private.unique_equipment_review_source_v1(uuid),
 rmg_private.equipment_review_source_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('public.rmg_instant_review_v1(text,uuid,jsonb)',
   $old$  IF p_input ? 'p_equipment_trip' THEN$old$,
   $new$  -- The submit path already validated this exact route against the stored review's guide.
  -- Retries return their receipt without repeating this write or reconsidering the binding.
  IF p_operation='submit_review' THEN
   INSERT INTO rmg_private.review_equipment_origins_v1(review_id,guide_id,jurisdiction,source_id)
   VALUES(rid,gid,p_input->>'p_jurisdiction',split_part(p_input->>'p_source_id','@',1));
  END IF;
  IF p_input ? 'p_equipment_trip' THEN$new$),
  ('public.rmg_instant_review_v1(text,uuid,jsonb)',
   $old$   PERFORM rmg_private.bind_review_equipment_v1(rid,gid,$old$,
   $new$   -- Normal author revisions carry only review_id. If a caller supplies a route, it
   -- must agree with the independently established origin and pass existing version checks.
   IF p_operation='submit_revision' AND p_input ?| ARRAY['p_jurisdiction','p_source_id'] THEN
    IF NOT EXISTS(SELECT 1 FROM rmg_private.equipment_review_source_v1(rid,gid) origin
     WHERE origin.jurisdiction=p_input->>'p_jurisdiction'
      AND origin.source_id=split_part(p_input->>'p_source_id','@',1)) THEN
     RAISE EXCEPTION 'Selected trip changed or is unavailable' USING ERRCODE='P0001';
    END IF;
    IF rmg_private.review_target_for_write_v1(p_input->>'p_jurisdiction',p_input->>'p_source_id') IS DISTINCT FROM gid THEN
     RAISE EXCEPTION 'Selected trip changed or is unavailable' USING ERRCODE='P0001';
    END IF;
   END IF;
   PERFORM rmg_private.bind_review_equipment_v1(rid,gid,$new$),
  ('rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean)',
   $old$DECLARE linked uuid;$old$,
   $new$DECLARE linked uuid; origin record;$new$),
  ('rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean)',
   $old$ IF selection='null'::jsonb AND revision THEN$old$,
   $new$ -- Both clearing and selecting change the stored association. Clearing needs the
 -- original listing but does not require its former equipment scope to remain live.
 SELECT * INTO origin FROM rmg_private.equipment_review_source_v1(rid,gid);
 IF NOT FOUND OR (submitted_source IS NOT NULL AND origin.source_id IS DISTINCT FROM split_part(submitted_source,'@',1))
  OR (revision AND submitted_source IS NULL AND NOT EXISTS(
  SELECT 1 FROM rmg_private.unique_equipment_review_source_v1(gid) u
  WHERE u.jurisdiction=origin.jurisdiction AND u.source_id=origin.source_id
 )) THEN
  RAISE EXCEPTION 'Selected trip changed or is unavailable' USING ERRCODE='P0001';
 END IF;
 IF selection='null'::jsonb AND revision THEN$new$),
  ('rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean)',
   $old$WHERE s.guide_id=gid AND (revision OR s.source_id=split_part(submitted_source,'@',1))$old$,
   $new$WHERE s.guide_id=gid AND s.source_id=origin.source_id
  AND origin.jurisdiction=(CASE WHEN s.source_id LIKE 'wa-%' THEN 'WA' ELSE 'OR' END)
  AND (submitted_source IS NULL OR s.source_id=split_part(submitted_source,'@',1))$new$),
  ('rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean)',
   $old$ INSERT INTO rmg_private.review_equipment_bindings_v1(review_id,scope_id) VALUES(rid,linked)$old$,
   $new$ IF revision THEN
  INSERT INTO rmg_private.review_equipment_origins_v1(review_id,guide_id,jurisdiction,source_id)
   VALUES(rid,gid,origin.jurisdiction,origin.source_id) ON CONFLICT(review_id) DO NOTHING;
 END IF;
 INSERT INTO rmg_private.review_equipment_bindings_v1(review_id,scope_id) VALUES(rid,linked)$new$),
  ('rmg_private.own_review_for_guide(text,text)',
   $old$WHERE b.review_id=r.id AND s.guide_id=gid AND s.source_id=split_part(p_source_id,'@',1)$old$,
   $new$WHERE b.review_id=r.id AND s.guide_id=gid AND s.source_id=split_part(p_source_id,'@',1)
     AND EXISTS(SELECT 1 FROM rmg_private.equipment_review_source_v1(r.id,gid) origin
      WHERE origin.jurisdiction=p_jurisdiction AND origin.source_id=s.source_id)$new$),
  ('rmg_private.current_review_equipment_v1(uuid,text,uuid,date,boolean,jsonb)',
   $old$ SELECT b.scope_id INTO bound FROM rmg_private.review_equipment_bindings_v1 b WHERE b.review_id=rid;$old$,
   $new$ IF NOT EXISTS(SELECT 1 FROM rmg_private.equipment_review_source_v1(rid,gid) origin
  WHERE origin.source_id=source AND origin.jurisdiction=(CASE WHEN source LIKE 'wa-%' THEN 'WA' ELSE 'OR' END)) THEN
  RETURN jsonb_set(trip-ARRAY['boat','boatLengthFt','electronicsIds'],'{gearIds}','[]');
 END IF;
 SELECT b.scope_id INTO bound FROM rmg_private.review_equipment_bindings_v1 b WHERE b.review_id=rid;$new$),
  ('rmg_private.visible_equipment_key_v1(text,text,uuid,boolean,jsonb[],date,boolean)',
   $old$     JOIN public.reviews r ON r.id=b.review_id
     WHERE b.scope_id=scope$old$,
   $new$     JOIN public.reviews r ON r.id=b.review_id
     JOIN rmg_private.equipment_trip_scopes_v1 s ON s.id=b.scope_id AND s.guide_id=r.guide_id
     JOIN LATERAL rmg_private.equipment_review_source_v1(r.id,r.guide_id) origin ON origin.source_id=s.source_id
      AND origin.jurisdiction=(CASE WHEN s.source_id LIKE 'wa-%' THEN 'WA' ELSE 'OR' END)
     WHERE b.scope_id=scope$new$)
 ) patches(signature,old_fragment,new_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  definition:=pg_get_functiondef(target);
  IF target IS NULL OR cardinality(string_to_array(definition,patch.old_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected review equipment source dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.old_fragment,patch.new_fragment);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
