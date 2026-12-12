-- Independent successor after typed equipment, unavailable gear, freshness and owner projection.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before adding exact rod holder models'; END IF;
END $$;

-- A child is always stored as its own fact. A parent negative covers its
-- children; a generic parent assertion never supplies a particular model.
CREATE FUNCTION rmg_private.equipment_gear_family_v1(id text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE WHEN id IN ('folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original')
  THEN 'trolling-rod-holders' END
$$;
REVOKE ALL ON FUNCTION rmg_private.equipment_gear_family_v1(text)
 FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'],1,26)$prior$,
   $next$'trolling-rod-holders','offshore-outboard-bracket','marine-autopilot',
   'folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original'],1,30)$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$'trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'],0,26)$prior$,
   $next$'trolling-rod-holders','offshore-outboard-bracket','marine-autopilot',
   'folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original'],0,30)$next$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$  'marine-radar','thermal-camera','trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'
 ]::text[],0,26)$prior$,
   $next$  'marine-radar','thermal-camera','trolling-rod-holders','offshore-outboard-bracket','marine-autopilot',
  'folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original'
 ]::text[],0,30)$next$),
  ('rmg_private.trip_gear_overlaps_unavailable_v1(jsonb,jsonb)',
   $prior$  ) choice(id) WHERE gear ? choice.id
 )$prior$,
   $next$  ) choice(id) WHERE gear ? choice.id
 )
 OR EXISTS (
  SELECT 1 FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(gear)='array' THEN gear ELSE '[]'::jsonb END
  ) choice(id) WHERE unavailable ? rmg_private.equipment_gear_family_v1(choice.id)
 )$next$),
  ('rmg_private.review_equipment_keys_v1(jsonb,jsonb)',
   $prior$ UNION SELECT 'covered-boat' WHERE$prior$,
   $next$ UNION SELECT rmg_private.equipment_gear_family_v1(value) FROM jsonb_array_elements_text(features->'gearIds')
  WHERE rmg_private.equipment_gear_family_v1(value) IS NOT NULL
 UNION SELECT 'covered-boat' WHERE$next$),
  ('rmg_private.current_review_equipment_v1(uuid,text,uuid,date,boolean,jsonb)',
   $prior$visible_equipment_key_v1(rmg_private.equipment_category_key_v1(value),NULL,live,bound IS NOT NULL,all_facts,trip_month,firsthand)$prior$,
   $next$visible_equipment_key_v1(rmg_private.equipment_category_key_v1(value),rmg_private.equipment_gear_family_v1(value),
  live,bound IS NOT NULL,all_facts,trip_month,firsthand)$next$),
  ('rmg_private.remember_equipment_removals_v1()',
   $prior$   WHERE effective->category_id->'present'='false'::jsonb
 ) categories$prior$,
   $next$   WHERE effective->category_id->'present'='false'::jsonb
  UNION SELECT 'trolling-rod-holders' WHERE effective->'trolling-rod-holders'->'present'='false'::jsonb
 ) categories$next$),
  ('rmg_private.overlay_trip_equipment_v1(jsonb,jsonb)',
   $prior$  WHERE facts->rmg_private.equipment_category_key_v1(id)->'present' IS DISTINCT FROM 'false'::jsonb$prior$,
   $next$  WHERE facts->rmg_private.equipment_category_key_v1(id)->'present' IS DISTINCT FROM 'false'::jsonb
   AND facts->rmg_private.equipment_gear_family_v1(id)->'present' IS DISTINCT FROM 'false'::jsonb$next$),
  ('rmg_private.overlay_trip_equipment_v1(jsonb,jsonb)',
   $prior$  SELECT key,NULL::bigint FROM jsonb_each(facts) f WHERE f.value->'present'='true'$prior$,
   $next$  SELECT key,NULL::bigint FROM jsonb_each(facts) f WHERE f.value->'present'='true'
   AND facts->rmg_private.equipment_gear_family_v1(key)->'present' IS DISTINCT FROM 'false'::jsonb$next$),
  ('rmg_private.owner_equipment_gear_ids_v1()',
   $prior$'trolling-rod-holders','offshore-outboard-bracket']::text[]$prior$,
   $next$'trolling-rod-holders','offshore-outboard-bracket',
  'folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original']::text[]$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing installed rod holder dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected installed rod holder dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
