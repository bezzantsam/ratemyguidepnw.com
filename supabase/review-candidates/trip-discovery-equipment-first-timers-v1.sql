-- Apply transactionally after the existing boat electronics and discovery isolation installers.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before installing equipment evidence'; END IF;
END $$;

CREATE FUNCTION rmg_private.valid_trip_boat_length_v1(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN jsonb_typeof(value)='number' THEN
  (value::numeric BETWEEN 4 AND 200 AND value::numeric=round(value::numeric,1))
 ELSE false END
$$;

-- Keep product IDs and category IDs aligned with lib/trip-features/marine-electronics.mjs.
CREATE FUNCTION rmg_private.trip_electronics_catalog_v1()
RETURNS TABLE(product_id text,category_id text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT unnest(ids),category FROM (VALUES
  ('fishfinders',ARRAY[
   'furuno-fcv-628','garmin-echomap-uhd2-93sv','garmin-striker-vivid-7sv',
   'humminbird-helix-7-mega-di-g4','lowrance-eagle-7-tripleshot-hd','lowrance-hds-9-live-active-imaging']),
  ('forward-facing-sonar',ARRAY[
   'garmin-livescope-2','garmin-livescope-2-hd','garmin-livescope-plus',
   'garmin-livescope-xr','humminbird-mega-live-2','lowrance-activetarget-2',
   'lowrance-activetarget-2-xl']),
  ('gps-anchor',ARRAY[
   'garmin-force-kraken','mercury-skyhook','minn-kota-riptide-terrova-quest',
   'minn-kota-ultrex-quest']),
  ('marine-autopilot',ARRAY[
   'furuno-navpilot-300','garmin-reactor-40-hydraulic','garmin-reactor-40-kicker',
   'lowrance-outboard-pilot-hydraulic','raymarine-ev-150','simrad-drivepilot-hydraulic']),
  ('marine-radar',ARRAY[
   'raymarine-quantum-2','simrad-halo20','simrad-halo20-plus',
   'simrad-halo24']),
  ('thermal-camera',ARRAY[
   'flir-m232','flir-m364c'])
 ) catalog(category,ids)
$$;

CREATE FUNCTION rmg_private.trip_electronics_category_v1(id text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT category_id FROM rmg_private.trip_electronics_catalog_v1() WHERE product_id=id
$$;

CREATE FUNCTION rmg_private.valid_trip_electronics_v1(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT rmg_private.offering_choices_v1(value,
  ARRAY(SELECT product_id FROM rmg_private.trip_electronics_catalog_v1()),1,16)
$$;

CREATE FUNCTION rmg_private.trip_evidence_equipment_v1(doc jsonb, length_value jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object(
  'boatLengthFt',CASE WHEN rmg_private.valid_trip_boat_length_v1(length_value) THEN length_value END,
  'beginnerFriendly',CASE WHEN jsonb_typeof(doc->'beginnerFriendly')='boolean' THEN doc->'beginnerFriendly' END,
  'electronicsIds',CASE WHEN rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN doc->'electronicsIds' END
 ))
$$;

REVOKE ALL ON FUNCTION rmg_private.trip_electronics_catalog_v1(),rmg_private.trip_electronics_category_v1(text),
 rmg_private.valid_trip_boat_length_v1(jsonb),rmg_private.valid_trip_electronics_v1(jsonb),
 rmg_private.trip_evidence_equipment_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Change only the installed allowlists, observation keys and narrow per-trip projection.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'limitReached','methodIds','gearIds','fishedMonth'])$prior$,
   $next$'limitReached','methodIds','gearIds','fishedMonth','boatLengthFt','beginnerFriendly','electronicsIds'])$next$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$ IF doc ? 'limitReached' AND$prior$,
   $next$ IF doc ? 'boatLengthFt' AND (feature_role<>'angler' OR NOT rmg_private.valid_trip_boat_length_v1(doc->'boatLengthFt'))
  THEN RETURN false; END IF;
 IF doc ? 'beginnerFriendly' AND jsonb_typeof(doc->'beginnerFriendly') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
 IF doc ? 'electronicsIds' AND NOT rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN RETURN false; END IF;
 IF doc ? 'limitReached' AND$next$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera'],1,23)$prior$,
   $next$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera','trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'],1,26)$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$   OR (vessel-ARRAY['id','label','type','covered','heated','maxAnglers','fishCare'])<>'{}'$prior$,
   $next$   OR (vessel-ARRAY['id','label','type','covered','heated','maxAnglers','fishCare','lengthFt'])<>'{}'
   OR (vessel ? 'lengthFt' AND NOT rmg_private.valid_trip_boat_length_v1(vessel->'lengthFt')
    AND NOT (NOT for_submission AND vessel->'lengthFt'='null'::jsonb))$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera'],0,23)$prior$,
   $next$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera','trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'],0,26)$next$),
  ('rmg_private.review_observations_v1(jsonb)',
   $prior$  'gearIds',doc->'gearIds','fishedMonth',doc->'fishedMonth'))$prior$,
   $next$  'gearIds',doc->'gearIds','fishedMonth',doc->'fishedMonth','boatLengthFt',doc->'boatLengthFt',
  'beginnerFriendly',doc->'beginnerFriendly','electronicsIds',doc->'electronicsIds'))$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$DECLARE prior jsonb; feature jsonb; trip jsonb; saved jsonb:='[]'::jsonb;$prior$,
   $next$DECLARE prior jsonb; feature jsonb; trip jsonb; saved jsonb:='[]'::jsonb;
 vessel jsonb; previous_vessel jsonb; vessels jsonb:='[]'::jsonb;$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$ NEW.payload:=jsonb_set(NEW.payload,'{offerings}',saved);$prior$,
   $next$ -- The owner upsert fires INSERT then UPDATE on a conflict. Preserve a
 -- null clear marker until the UPDATE trigger can compare with the old vessel.
 IF TG_OP='UPDATE' OR prior IS NULL THEN
  FOR vessel IN SELECT value FROM jsonb_array_elements(NEW.payload->'vessels') LOOP
   IF vessel->'lengthFt'='null'::jsonb THEN
    vessel:=vessel-'lengthFt';
   ELSIF NOT vessel ? 'lengthFt' THEN
    SELECT item INTO previous_vessel FROM jsonb_array_elements(prior->'vessels') AS t(item)
    WHERE item->>'id'=vessel->>'id' AND item->'label'=vessel->'label' AND item->'type'=vessel->'type';
    IF previous_vessel ? 'lengthFt' THEN
     vessel:=jsonb_set(vessel,'{lengthFt}',previous_vessel->'lengthFt');
    END IF;
   END IF;
   vessels:=vessels||jsonb_build_array(vessel);
  END LOOP;
  NEW.payload:=jsonb_set(NEW.payload,'{vessels}',vessels);
 END IF;
 NEW.payload:=jsonb_set(NEW.payload,'{offerings}',saved);$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$    ELSE jsonb_build_object('boat',boat.item) END AS trip$prior$,
   $next$    ELSE jsonb_build_object('boat',boat.item) END||equipment.items AS trip$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$  WHERE boat.item IS NOT NULL OR place.id IS NOT NULL$prior$,
   $next$  CROSS JOIN LATERAL (SELECT rmg_private.trip_evidence_equipment_v1(r.trip_features,r.trip_features->'boatLengthFt') AS items) equipment
  WHERE equipment.items<>'{}'::jsonb OR boat.item IS NOT NULL OR place.id IS NOT NULL$next$),
  ('public.rmg_public_captain_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$    ||CASE WHEN boat.item IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('boat',boat.item) END AS evidence$prior$,
   $next$    ||CASE WHEN boat.item IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('boat',boat.item) END
    ||rmg_private.trip_evidence_equipment_v1(trip->'tripFeatures',vessel.v->'lengthFt') AS evidence$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing installed equipment evidence dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected installed equipment evidence dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
