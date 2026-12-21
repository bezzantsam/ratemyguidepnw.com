-- Apply transactionally after trip-equipment-freshness-v1; the owner writer may install later.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before installing corrected captain equipment'; END IF;
END $$;

-- Apply only fixed equipment fields from the resolved scope. Preserve the order and raw
-- IDs of unchanged selections, including old catalog IDs that project to one category.
CREATE FUNCTION rmg_private.overlay_trip_equipment_v1(trip jsonb,facts jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE features jsonb:=trip->'tripFeatures'; gear jsonb; products jsonb; result jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(id ORDER BY pos,id COLLATE pg_catalog."C"),'[]') INTO gear FROM (
  SELECT id,pos FROM jsonb_array_elements_text(trip->'gearIds') WITH ORDINALITY raw(id,pos)
  WHERE facts->rmg_private.equipment_category_key_v1(id)->'present' IS DISTINCT FROM 'false'::jsonb
  UNION ALL
  SELECT key,NULL::bigint FROM jsonb_each(facts) f WHERE f.value->'present'='true'
   AND position(':' IN key)=0 AND key NOT IN ('covered-boat','heated-boat')
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(trip->'gearIds') raw(id)
    WHERE rmg_private.equipment_category_key_v1(id)=key)
 ) visible;
 result:=jsonb_set(trip,'{gearIds}',gear);
 WITH candidates AS (
  SELECT id,pos FROM jsonb_array_elements_text(features->'electronicsIds') WITH ORDINALITY raw(id,pos)
  UNION ALL
  SELECT substr(key,9),NULL::bigint FROM jsonb_each(facts) f
  WHERE key LIKE 'product:%' AND value->'present'='true' AND NOT coalesce((features->'electronicsIds') ? substr(key,9),false)
 )
 SELECT jsonb_agg(id ORDER BY pos,id COLLATE pg_catalog."C") INTO products FROM candidates
 WHERE rmg_private.trip_electronics_category_v1(id) IS NOT NULL
  AND facts->('product:'||id)->'present' IS DISTINCT FROM 'false'::jsonb
  AND facts->rmg_private.trip_electronics_category_v1(id)->'present' IS DISTINCT FROM 'false'::jsonb;
 IF jsonb_typeof(features)='object' THEN
  features:=features-ARRAY['electronicsIds','unavailableGearIds','unavailableElectronicsIds'];
 END IF;
 IF products IS NOT NULL THEN
  features:=coalesce(nullif(features,'null'::jsonb),'{}'::jsonb)||jsonb_build_object('electronicsIds',products);
 END IF;
 IF features IS NOT NULL THEN result:=jsonb_set(result,'{tripFeatures}',features); END IF;
 RETURN result;
END $$;

CREATE FUNCTION rmg_private.current_captain_equipment_trip_v1(source text,p_version integer,trip jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT rmg_private.overlay_trip_equipment_v1(trip,coalesce((
  SELECT rmg_private.effective_scope_equipment_v1(s) FROM rmg_private.equipment_trip_scopes_v1 s
  JOIN rmg_private.guide_offerings_publications_v1 p ON p.source_id=s.source_id AND p.guide_id=s.guide_id AND p.version=s.version
  WHERE s.source_id=source AND s.version=p_version AND s.offering_id=trip->>'id' AND s.vessel_id=coalesce(trip->>'vesselId','')
   AND s.claim_id=rmg_private.equipment_claim_v1(s.guide_id,s.source_id)
 ),'{}'::jsonb))
$$;

REVOKE ALL ON FUNCTION rmg_private.overlay_trip_equipment_v1(jsonb,jsonb),
 rmg_private.current_captain_equipment_trip_v1(text,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Both OR and WA still enter through their existing verified, gated offering reader.
DO $$
DECLARE target regprocedure:='public.rmg_public_captain_trip_evidence_v1(text,text,integer,jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 prior text:=$prior$  CROSS JOIN LATERAL jsonb_array_elements(profile->'offerings') WITH ORDINALITY AS trips(trip,trip_seq)$prior$;
 new_fragment text:=$next$  CROSS JOIN LATERAL jsonb_array_elements(profile->'offerings') WITH ORDINALITY AS originals(original_trip,trip_seq)
  CROSS JOIN LATERAL (SELECT rmg_private.current_captain_equipment_trip_v1(
   profile->>'sourceId',(profile->>'publishedVersion')::integer,original_trip) AS trip) corrected$next$;
BEGIN
 IF cardinality(string_to_array(definition,prior))<>2 THEN RAISE EXCEPTION 'Missing approved captain trip projection'; END IF;
 EXECUTE replace(definition,prior,new_fragment);
END $$;
NOTIFY pgrst,'reload schema';
