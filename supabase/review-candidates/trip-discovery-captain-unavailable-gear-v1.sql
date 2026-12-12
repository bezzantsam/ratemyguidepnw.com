-- Apply transactionally after trip-discovery-equipment-first-timers-v1.sql.
-- This records explicit captain statements. Scope and chronology live elsewhere.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before installing captain unavailable gear'; END IF;
END $$;

CREATE FUNCTION rmg_private.trip_gear_overlaps_unavailable_v1(gear jsonb, unavailable jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(unavailable)='array' THEN unavailable ELSE '[]'::jsonb END
  ) choice(id) WHERE gear ? choice.id
 )
$$;
REVOKE ALL ON FUNCTION rmg_private.trip_gear_overlaps_unavailable_v1(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'boatLengthFt','beginnerFriendly','electronicsIds'])$prior$,
   $next$'boatLengthFt','beginnerFriendly','electronicsIds','unavailableGearIds'])$next$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$ IF doc ? 'electronicsIds' AND NOT rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN RETURN false; END IF;$prior$,
   $next$ IF doc ? 'electronicsIds' AND NOT rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN RETURN false; END IF;
 IF doc ? 'unavailableGearIds' AND (feature_role<>'guide' OR NOT rmg_private.offering_choices_v1(doc->'unavailableGearIds',ARRAY[
  'electric-fishing-reels','downriggers','manual-downriggers','electric-downriggers','pot-pullers','electric-pot-pullers',
  'manual-pot-pullers','crab-pots','shrimp-pots','crab-rings','clam-guns','clam-shovels','clam-rakes','fly-tackle',
  'two-handed-fly-rods','spinning-tackle','baitcasting-tackle','squid-jigs','fishfinders','gps-anchor','forward-facing-sonar',
  'marine-radar','thermal-camera','trolling-rod-holders','offshore-outboard-bracket','marine-autopilot'
 ]::text[],0,26)) THEN RETURN false; END IF;$next$),
  ('rmg_private.valid_guide_offerings_v1(jsonb,boolean)',
   $prior$       AND NOT rmg_private.valid_booking_trip_features_v1(trip->'tripFeatures','guide')))$prior$,
   $next$       AND NOT rmg_private.valid_booking_trip_features_v1(trip->'tripFeatures','guide'))
   OR rmg_private.trip_gear_overlaps_unavailable_v1(trip->'gearIds',trip#>'{tripFeatures,unavailableGearIds}')
   OR (for_submission AND trip#>'{tripFeatures,unavailableGearIds}'='[]'::jsonb))$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  IF trip ? 'tripFeatures' THEN$prior$,
   $next$  -- An older editor can send other booking fields without knowing this key.
  IF jsonb_typeof(trip->'tripFeatures')='object'
   AND NOT (trip->'tripFeatures') ? 'unavailableGearIds' AND feature ? 'unavailableGearIds' THEN
   trip:=jsonb_set(trip,'{tripFeatures,unavailableGearIds}',feature->'unavailableGearIds');
  END IF;
  IF trip ? 'tripFeatures' THEN$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  saved:=saved||jsonb_build_array(trip);$prior$,
   $next$  IF rmg_private.trip_gear_overlaps_unavailable_v1(trip->'gearIds',trip#>'{tripFeatures,unavailableGearIds}') THEN
   RAISE EXCEPTION 'Selected and unavailable trip gear overlap' USING ERRCODE='22023';
  END IF;
  -- Keep a clear marker through the INSERT half of an owner upsert.
  IF (TG_OP='UPDATE' OR prior IS NULL) AND trip#>'{tripFeatures,unavailableGearIds}'='[]'::jsonb THEN
   trip:=trip#-'{tripFeatures,unavailableGearIds}';
  END IF;
  saved:=saved||jsonb_build_array(trip);$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing installed captain unavailable gear dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected installed captain unavailable gear dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
