-- Install transactionally after the boat, equipment catalog and decision-rule forwards.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before installing equipment freshness'; END IF;
 IF to_regprocedure('rmg_private.current_angler_gear_v1(boolean,date,date,integer)') IS NULL
  OR to_regprocedure('rmg_private.trip_electronics_category_v1(text)') IS NULL THEN
  RAISE EXCEPTION 'Install the current decision rule and equipment product catalog first';
 END IF;
END $$;

-- An incarnation survives simple renames and unrelated edits. Removing or reassigning
-- a trip, its vessel, the source or its claim ends that incarnation.
CREATE TABLE rmg_private.equipment_trip_scopes_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 guide_id uuid NOT NULL REFERENCES public.guides,
 source_id text NOT NULL,
 claim_id uuid NOT NULL REFERENCES public.guide_claims,
 offering_id text NOT NULL,
 vessel_id text NOT NULL,
 version integer NOT NULL,
 draft_revision integer NOT NULL,
 facts jsonb NOT NULL,
 removed_categories text[] NOT NULL DEFAULT ARRAY[]::text[],
 UNIQUE (guide_id,source_id,claim_id,offering_id,vessel_id)
);
-- Remember saved-draft removals too. A reopened editor can allocate its former highest
-- local ID to a new boat/trip even when the intermediate draft was never published.
CREATE TABLE rmg_private.equipment_draft_retirements_v1 (
 claim_id uuid NOT NULL REFERENCES public.guide_claims,
 offering_id text NOT NULL,
 vessel_id text NOT NULL,
 revision integer NOT NULL,
 PRIMARY KEY(claim_id,offering_id,vessel_id,revision)
);
CREATE FUNCTION rmg_private.record_draft_equipment_retirements_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 INSERT INTO rmg_private.equipment_draft_retirements_v1(claim_id,offering_id,vessel_id,revision)
 SELECT OLD.claim_id,trip->>'id',coalesce(trip->>'vesselId',''),NEW.revision
 FROM jsonb_array_elements(OLD.payload->'offerings') trip
 WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.payload->'offerings') kept
  WHERE kept->'id'=trip->'id' AND kept->'vesselId'=trip->'vesselId');
 RETURN NULL;
END $$;
CREATE TRIGGER equipment_draft_retirements_v1 AFTER UPDATE ON rmg_private.guide_offerings_drafts_v1
 FOR EACH ROW EXECUTE FUNCTION rmg_private.record_draft_equipment_retirements_v1();
CREATE TABLE rmg_private.review_equipment_bindings_v1 (
 review_id uuid PRIMARY KEY REFERENCES public.reviews ON DELETE CASCADE,
 -- Preserve the old scope ID even when the captain retires that trip/boat.
 scope_id uuid NOT NULL
);
CREATE INDEX review_equipment_binding_scope_v1 ON rmg_private.review_equipment_bindings_v1(scope_id);
ALTER TABLE rmg_private.equipment_trip_scopes_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.review_equipment_bindings_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.equipment_draft_retirements_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.equipment_trip_scopes_v1,rmg_private.review_equipment_bindings_v1,
 rmg_private.equipment_draft_retirements_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.equipment_category_key_v1(id text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE WHEN id IN ('manual-downriggers','electric-downriggers') THEN 'downriggers' ELSE id END
$$;

CREATE FUNCTION rmg_private.equipment_hull_keys_v1(boat jsonb,length_ft jsonb) RETURNS SETOF text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT 'brand:'||(boat->>'brand') WHERE boat ? 'brand'
 UNION ALL SELECT 'model:'||(boat->>'brand')||':'||(boat->>'model') WHERE boat ?& ARRAY['brand','model']
 UNION ALL SELECT 'length:'||trim_scale((length_ft#>>'{}')::numeric)::text WHERE jsonb_typeof(length_ft)='number'
$$;

CREATE FUNCTION rmg_private.approved_equipment_values_v1(trip jsonb,vessel jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH positives AS (
  SELECT rmg_private.equipment_category_key_v1(value) AS key FROM jsonb_array_elements_text(trip->'gearIds')
   WHERE value NOT IN ('heated-boat','covered-boat')
  UNION SELECT 'covered-boat' WHERE vessel->'covered'='true'
  UNION SELECT 'heated-boat' WHERE vessel->'heated'='true'
  UNION SELECT 'product:'||value FROM jsonb_array_elements_text(trip#>'{tripFeatures,electronicsIds}')
  UNION SELECT rmg_private.equipment_hull_keys_v1(rmg_private.trip_evidence_boat_v1(trip#>'{tripFeatures,boat}'),vessel->'lengthFt')
 ), negatives AS (
  SELECT rmg_private.equipment_category_key_v1(value) AS key FROM jsonb_array_elements_text(trip#>'{tripFeatures,unavailableGearIds}')
 )
 SELECT coalesce((SELECT jsonb_object_agg(key,false) FROM negatives),'{}'::jsonb)
     ||coalesce((SELECT jsonb_object_agg(key,true) FROM positives),'{}'::jsonb)
$$;

-- Per-scope decisions can include a current verified captain's equipment-only edits.
-- The correction forward replaces this private adapter; plain approval history is complete independently.
CREATE FUNCTION rmg_private.effective_scope_equipment_v1(s rmg_private.equipment_trip_scopes_v1) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT s.facts $$;

-- Reaffirming a generic category cannot revive old sightings of a particular model
-- after an explicit removal. Preserve that boundary through later ordinary approvals
-- and owner edits. This trigger sorts after the owner's approval-reconciliation trigger.
CREATE FUNCTION rmg_private.remember_equipment_removals_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE effective jsonb:=rmg_private.effective_scope_equipment_v1(NEW);
BEGIN
 SELECT ARRAY(SELECT category FROM (
  SELECT unnest(NEW.removed_categories) AS category
  UNION SELECT category_id FROM rmg_private.trip_electronics_catalog_v1()
   WHERE effective->category_id->'present'='false'::jsonb
 ) categories ORDER BY category) INTO NEW.removed_categories;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_remember_equipment_removals_v1 BEFORE INSERT OR UPDATE ON rmg_private.equipment_trip_scopes_v1
 FOR EACH ROW EXECUTE FUNCTION rmg_private.remember_equipment_removals_v1();

CREATE FUNCTION rmg_private.record_equipment_publication_v1(p rmg_private.guide_offerings_proposals_v1)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE entry jsonb; vessel jsonb; seen uuid[]:='{}'; identity uuid; changes jsonb; previous jsonb; declared jsonb;
BEGIN
 FOR entry IN SELECT value FROM jsonb_array_elements(p.payload->'offerings') LOOP
  SELECT v INTO vessel FROM jsonb_array_elements(p.payload->'vessels') v WHERE v->>'id'=entry->>'vesselId';
  declared:=rmg_private.approved_equipment_values_v1(entry,vessel);
  DELETE FROM rmg_private.equipment_trip_scopes_v1 s WHERE s.guide_id=p.guide_id AND s.source_id=p.source_id
   AND s.claim_id=p.claim_id AND s.offering_id=entry->>'id' AND s.vessel_id=coalesce(entry->>'vesselId','')
   AND (s.version<>p.published_version-1 OR EXISTS (
    SELECT 1 FROM rmg_private.equipment_draft_retirements_v1 retired
    WHERE retired.claim_id=s.claim_id AND retired.offering_id=s.offering_id AND retired.vessel_id=s.vessel_id
     AND retired.revision>s.draft_revision AND retired.revision<=p.revision));
  SELECT s.facts INTO previous FROM rmg_private.equipment_trip_scopes_v1 s WHERE s.guide_id=p.guide_id
   AND s.source_id=p.source_id AND s.claim_id=p.claim_id AND s.offering_id=entry->>'id'
   AND s.vessel_id=coalesce(entry->>'vesselId','') AND s.version=p.published_version-1;
  -- Optional selections describe the current positives only. An omitted positive
  -- becomes unknown. An explicit negative persists until a positive decision.
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO previous
   FROM jsonb_each(previous) prior WHERE declared ? key OR value->'present'='false'::jsonb;
  SELECT coalesce(jsonb_object_agg(key,jsonb_build_object('present',value,'day',rmg_private.equipment_business_date_v1(p.decided_at))),'{}')
   INTO changes FROM jsonb_each(declared)
   WHERE previous->key->'present' IS DISTINCT FROM value;
  INSERT INTO rmg_private.equipment_trip_scopes_v1(guide_id,source_id,claim_id,offering_id,vessel_id,version,draft_revision,facts)
   VALUES(p.guide_id,p.source_id,p.claim_id,entry->>'id',coalesce(entry->>'vesselId',''),p.published_version,p.revision,
    coalesce(previous,'{}'::jsonb)||changes)
   ON CONFLICT(guide_id,source_id,claim_id,offering_id,vessel_id) DO UPDATE
    SET version=excluded.version,draft_revision=excluded.draft_revision,facts=excluded.facts RETURNING id INTO identity;
  seen:=array_append(seen,identity);
 END LOOP;
 DELETE FROM rmg_private.equipment_trip_scopes_v1 s WHERE s.guide_id=p.guide_id AND NOT(s.id=ANY(seen));
END $$;

CREATE FUNCTION rmg_private.track_approved_equipment_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM rmg_private.record_equipment_publication_v1(NEW);
 RETURN NULL;
END $$;
-- Serialize the one-time replay with normal moderator publication transactions.
LOCK TABLE rmg_private.guide_offerings_proposals_v1 IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE p rmg_private.guide_offerings_proposals_v1;
BEGIN
 FOR p IN SELECT * FROM rmg_private.guide_offerings_proposals_v1 WHERE status='approved'
  ORDER BY guide_id,published_version LOOP
  PERFORM rmg_private.record_equipment_publication_v1(p);
 END LOOP;
END $$;
CREATE TRIGGER equipment_approved_v1 AFTER UPDATE OF status ON rmg_private.guide_offerings_proposals_v1
 FOR EACH ROW WHEN (NEW.status='approved' AND OLD.status IS DISTINCT FROM NEW.status)
 EXECUTE FUNCTION rmg_private.track_approved_equipment_v1();

-- Resolve the live verified listing, including the optional version-bound WA claim.
CREATE FUNCTION rmg_private.equipment_claim_v1(gid uuid,source text) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE cid uuid; matches boolean;
BEGIN
 SELECT p.claim_id INTO cid FROM rmg_private.guide_offerings_publications_v1 a
 JOIN rmg_private.guide_offerings_proposals_v1 p ON p.id=a.proposal_id AND p.source_id=a.source_id
  AND p.guide_id=a.guide_id AND p.published_version=a.version AND p.status='approved'
 JOIN public.guide_claims c ON c.id=p.claim_id AND c.guide_id=a.guide_id AND c.status='approved'
 JOIN public.guides g ON g.id=a.guide_id AND (source LIKE 'wa-%' OR g.listing_status='published')
 WHERE a.guide_id=gid AND a.source_id=source
  AND NOT EXISTS(SELECT 1 FROM public.guide_claims other WHERE other.guide_id=gid AND other.status='approved' AND other.id<>c.id);
 IF cid IS NULL THEN RETURN NULL; END IF;
 IF source LIKE 'wa-%' THEN
  IF to_regprocedure('rmg_private.wa_listed_claim_binding_v1(text,uuid)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(NULL,$1) WHERE source_id=$2 AND claim_id=$3)'
   INTO matches USING gid,source,cid;
 ELSE
  SELECT EXISTS(SELECT 1 FROM rmg_private.guide_identity_map m WHERE m.jurisdiction='OR' AND m.source_id=source AND m.guide_id=gid) INTO matches;
 END IF;
 RETURN CASE WHEN matches THEN cid END;
END $$;

CREATE FUNCTION rmg_private.bind_review_equipment_v1(rid uuid,gid uuid,submitted_source text,selection jsonb,revision boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE linked uuid;
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trip discovery paused' USING ERRCODE='P5032'; END IF;
 IF selection='null'::jsonb AND revision THEN
  DELETE FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=rid;
  RETURN;
 END IF;
 IF jsonb_typeof(selection) IS DISTINCT FROM 'object' OR NOT selection ?& ARRAY['offeringId','vesselId','publishedVersion']
  OR selection-ARRAY['offeringId','vesselId','publishedVersion']<>'{}'
  OR jsonb_typeof(selection->'offeringId')<>'string' OR selection->>'offeringId' !~ '^p[1-9][0-9]{0,3}$'
  OR jsonb_typeof(selection->'vesselId')<>'string' OR selection->>'vesselId' !~ '^v[1-9][0-9]{0,3}$'
  OR jsonb_typeof(selection->'publishedVersion')<>'number' OR selection->>'publishedVersion' !~ '^[1-9][0-9]{0,9}$' THEN
  RAISE EXCEPTION 'Invalid equipment trip selection' USING ERRCODE='22023';
 END IF;
 SELECT s.id INTO linked FROM rmg_private.equipment_trip_scopes_v1 s
 JOIN rmg_private.guide_offerings_publications_v1 a ON a.guide_id=s.guide_id AND a.source_id=s.source_id AND a.version=s.version
 WHERE s.guide_id=gid AND (revision OR s.source_id=split_part(submitted_source,'@',1))
  AND s.claim_id=rmg_private.equipment_claim_v1(gid,s.source_id)
  AND s.offering_id=selection->>'offeringId' AND s.vessel_id=selection->>'vesselId'
  AND s.version::text=selection->>'publishedVersion'
  AND EXISTS(SELECT 1 FROM rmg_private.guide_offerings_control_v1 WHERE singleton AND enabled);
 IF linked IS NULL THEN RAISE EXCEPTION 'Selected trip changed or is unavailable' USING ERRCODE='P0001'; END IF;
 INSERT INTO rmg_private.review_equipment_bindings_v1(review_id,scope_id) VALUES(rid,linked)
 ON CONFLICT(review_id) DO UPDATE SET scope_id=excluded.scope_id;
END $$;

-- Only values that the established projection could actually publish qualify as observations.
CREATE FUNCTION rmg_private.review_equipment_keys_v1(features jsonb,answers jsonb) RETURNS SETOF text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT rmg_private.equipment_category_key_v1(value) FROM jsonb_array_elements_text(features->'gearIds')
  WHERE value NOT IN ('covered-boat','heated-boat')
 UNION SELECT 'covered-boat' WHERE answers#>'{answers,boat_cover}'='{"state":"answered","value":true}'::jsonb
 UNION SELECT 'heated-boat' WHERE answers#>'{answers,boat_heat}'='{"state":"answered","value":true}'::jsonb
 UNION SELECT 'forward-facing-sonar' WHERE answers#>>'{answers,forward_sonar,state}'='answered'
  AND answers#>>'{answers,forward_sonar,value}' IN ('used','unused')
 UNION SELECT 'product:'||value FROM jsonb_array_elements_text(features->'electronicsIds')
 UNION SELECT rmg_private.equipment_hull_keys_v1(rmg_private.trip_evidence_boat_v1(features->'boat'),features->'boatLengthFt')
$$;

CREATE FUNCTION rmg_private.visible_equipment_key_v1(
 key text,category text,scope uuid,scoped boolean,all_facts jsonb[],trip_month date,firsthand boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE facts jsonb; decision jsonb; independent integer;
BEGIN
 IF firsthand IS DISTINCT FROM true OR (scoped AND scope IS NULL) THEN RETURN false; END IF;
 IF trip_month>rmg_private.equipment_business_date_v1(statement_timestamp()) THEN RETURN false; END IF;
 FOREACH facts IN ARRAY all_facts LOOP
  -- A removal of the category covers each model, even a model not named in the correction.
  -- A positive category declaration by itself says nothing about a particular model.
  FOR decision IN SELECT facts->key WHERE facts ? key
   -- A different declared make/model or length dates a conflicting historical report.
   -- Only a removal of this exact value raises its corroboration threshold.
   UNION ALL SELECT fact.datum FROM jsonb_each(facts) AS fact(feature_id,datum)
    WHERE split_part(key,':',1) IN ('brand','model','length') AND fact.feature_id<>key
     AND split_part(fact.feature_id,':',1)=split_part(key,':',1) AND fact.datum->'present'='true'
   UNION ALL SELECT facts->category WHERE category IS NOT NULL AND
    (facts->category->'present'='false' OR (facts->category->'present'='true' AND facts->'removedCategories' ? category)) LOOP
   IF NOT scoped THEN RETURN false; END IF;
   independent:=0;
   IF decision->'present'='false' AND trip_month>(decision->>'day')::date THEN
    SELECT count(*) INTO independent FROM (
     SELECT DISTINCT r.author_id FROM rmg_private.review_equipment_bindings_v1 b
     JOIN public.reviews r ON r.id=b.review_id
     WHERE b.scope_id=scope AND r.author_id IS NOT NULL AND r.firsthand_attested AND r.status='published'
      AND r.published_at IS NOT NULL AND r.trip_month>(decision->>'day')::date
      AND r.trip_month<=rmg_private.equipment_business_date_v1(statement_timestamp())
      AND key IN (SELECT rmg_private.review_equipment_keys_v1(r.trip_features,r.trip_responses))
     LIMIT 2
    ) later;
   END IF;
   IF NOT rmg_private.current_angler_gear_v1((decision->>'present')::boolean,(decision->>'day')::date,trip_month,independent) THEN
    RETURN false;
   END IF;
  END LOOP;
 END LOOP;
 RETURN true;
END $$;

CREATE FUNCTION rmg_private.current_review_equipment_v1(
 gid uuid,source text,rid uuid,trip_month date,firsthand boolean,trip jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE bound uuid; live uuid; cid uuid; all_facts jsonb[]; visible jsonb; hull_key text; result jsonb:=trip;
BEGIN
 IF trip->'gearIds'='[]' AND NOT trip ?| ARRAY['electronicsIds','boat','boatLengthFt'] THEN RETURN trip; END IF;
 SELECT b.scope_id INTO bound FROM rmg_private.review_equipment_bindings_v1 b WHERE b.review_id=rid;
 cid:=rmg_private.equipment_claim_v1(gid,source);
 SELECT coalesce(array_agg(rmg_private.effective_scope_equipment_v1(s)||jsonb_build_object('removedCategories',s.removed_categories)),ARRAY[]::jsonb[]),(array_agg(s.id))[1]
 INTO all_facts,live FROM rmg_private.equipment_trip_scopes_v1 s
 JOIN rmg_private.guide_offerings_publications_v1 p ON p.guide_id=s.guide_id AND p.source_id=s.source_id AND p.version=s.version
 WHERE s.guide_id=gid AND s.source_id=source AND s.claim_id=cid AND (bound IS NULL OR s.id=bound);
 SELECT coalesce(jsonb_agg(value ORDER BY pos),'[]') INTO visible
 FROM jsonb_array_elements_text(trip->'gearIds') WITH ORDINALITY ids(value,pos)
 WHERE rmg_private.visible_equipment_key_v1(rmg_private.equipment_category_key_v1(value),NULL,live,bound IS NOT NULL,all_facts,trip_month,firsthand);
 result:=jsonb_set(result,'{gearIds}',visible);
 IF trip ? 'electronicsIds' THEN
  SELECT jsonb_agg(value ORDER BY pos) INTO visible FROM jsonb_array_elements_text(trip->'electronicsIds') WITH ORDINALITY ids(value,pos)
  WHERE rmg_private.visible_equipment_key_v1('product:'||value,rmg_private.trip_electronics_category_v1(value),
   live,bound IS NOT NULL,all_facts,trip_month,firsthand);
  result:=result-'electronicsIds';
  IF visible IS NOT NULL THEN result:=result||jsonb_build_object('electronicsIds',visible); END IF;
 END IF;
 FOR hull_key IN SELECT rmg_private.equipment_hull_keys_v1(trip->'boat',trip->'boatLengthFt') LOOP
  IF NOT rmg_private.visible_equipment_key_v1(hull_key,NULL,live,bound IS NOT NULL,all_facts,trip_month,firsthand) THEN
   CASE split_part(hull_key,':',1) WHEN 'brand' THEN result:=result-'boat';
    WHEN 'model' THEN result:=result#-'{boat,model}'; WHEN 'length' THEN result:=result-'boatLengthFt';
   END CASE;
  END IF;
 END LOOP;
 RETURN result;
END $$;

-- Bind in the transaction that already locked the review, guide, author and idempotency
-- key. The optional input participates in the existing hash; retries never reset a binding.
-- Filter before DISTINCT, hashing and keyset pagination. Only public trip fields reach the cursor.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.own_review_for_guide(text,text)',
   $prior$SELECT jsonb_build_object('id',r.id,'status',r.status) INTO result$prior$,
   $next$SELECT jsonb_build_object('id',r.id,'status',r.status,'equipmentTrip',(
    SELECT jsonb_build_object('offeringId',s.offering_id,'vesselId',s.vessel_id,'publishedVersion',s.version)
    FROM rmg_private.review_equipment_bindings_v1 b JOIN rmg_private.equipment_trip_scopes_v1 s ON s.id=b.scope_id
    WHERE b.review_id=r.id AND s.guide_id=gid AND s.source_id=split_part(p_source_id,'@',1)
     AND s.claim_id=rmg_private.equipment_claim_v1(gid,s.source_id)
     AND EXISTS(SELECT 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled)
     AND EXISTS(SELECT 1 FROM rmg_private.guide_offerings_control_v1 WHERE singleton AND enabled)
   )) INTO result$next$),
  ('public.rmg_instant_review_v1(text,uuid,jsonb)',
   $prior$  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);$prior$,
   $next$  IF p_input ? 'p_equipment_trip' THEN
   IF p_operation='publish_pending_review' OR booking_only THEN
    RAISE EXCEPTION 'Equipment trip selection unavailable' USING ERRCODE='22023';
   END IF;
   PERFORM rmg_private.bind_review_equipment_v1(rid,gid,p_input->>'p_source_id',p_input->'p_equipment_trip',p_operation='submit_revision');
  END IF;
  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$SELECT DISTINCT s.source_id, jsonb_build_object('jurisdiction',coalesce(place.state,p_jurisdiction),$prior$,
   $next$SELECT DISTINCT s.source_id, rmg_private.current_review_equipment_v1(s.guide_id,s.source_id,r.id,r.trip_month,r.firsthand_attested,
   jsonb_build_object('jurisdiction',coalesce(place.state,p_jurisdiction),$next$)
 ) patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  definition:=pg_get_functiondef(target);
  IF target IS NULL OR cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected equipment freshness dependency %',patch.signature;
  END IF;
  definition:=replace(definition,patch.prior_fragment,patch.next_fragment);
  IF patch.signature LIKE 'public.rmg_public_trip_evidence%' THEN
   IF cardinality(string_to_array(definition,'END||equipment.items AS trip'))<>2 THEN
    RAISE EXCEPTION 'Missing typed equipment projection';
   END IF;
   definition:=replace(definition,'END||equipment.items AS trip','END||equipment.items) AS trip');
   IF cardinality(string_to_array(definition,'AS trip_key FROM observations'))<>2 THEN
    RAISE EXCEPTION 'Missing public equipment trip cursor';
   END IF;
   definition:=replace(definition,'AS trip_key FROM observations',$filter$AS trip_key FROM observations
    WHERE trip-'jurisdiction'<>'{"species":[],"waterwayId":null,"waters":[],"areas":[],"methodIds":[],"gearIds":[],"months":[],"ports":[]}'::jsonb$filter$);
  END IF;
  EXECUTE definition;
 END LOOP;
END $$;

REVOKE ALL ON FUNCTION
 rmg_private.equipment_category_key_v1(text),rmg_private.equipment_hull_keys_v1(jsonb,jsonb),rmg_private.approved_equipment_values_v1(jsonb,jsonb),
 rmg_private.record_equipment_publication_v1(rmg_private.guide_offerings_proposals_v1),
 rmg_private.track_approved_equipment_v1(),rmg_private.remember_equipment_removals_v1(),rmg_private.record_draft_equipment_retirements_v1(),rmg_private.equipment_claim_v1(uuid,text),
 rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean),rmg_private.review_equipment_keys_v1(jsonb,jsonb),
 rmg_private.effective_scope_equipment_v1(rmg_private.equipment_trip_scopes_v1),
 rmg_private.visible_equipment_key_v1(text,text,uuid,boolean,jsonb[],date,boolean),
 rmg_private.current_review_equipment_v1(uuid,text,uuid,date,boolean,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
