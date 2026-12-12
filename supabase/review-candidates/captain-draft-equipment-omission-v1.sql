-- Apply transactionally after the captain product/category and capability-overlap forwards.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close discovery before upgrading captain draft retention'; END IF;
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_guide_offerings_v1(jsonb,boolean)',
   $prior$AND NOT rmg_private.valid_booking_trip_features_v1(trip->'tripFeatures','guide')$prior$,
   $next$AND NOT rmg_private.valid_booking_trip_features_v1(
        CASE WHEN NOT for_submission AND trip#>'{tripFeatures,electronicsIds}'='[]'::jsonb
         THEN (trip->'tripFeatures')-'electronicsIds' ELSE trip->'tripFeatures' END,'guide')$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$DECLARE prior jsonb; feature jsonb;$prior$,
   $next$DECLARE prior jsonb; prior_trip jsonb; feature jsonb;$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  SELECT item->'tripFeatures' INTO feature FROM jsonb_array_elements(prior->'offerings') AS t(item)
  WHERE item->>'id'=trip->>'id';$prior$,
   $next$  SELECT item INTO prior_trip FROM jsonb_array_elements(prior->'offerings') AS t(item)
  WHERE item->>'id'=trip->>'id';
  feature:=prior_trip->'tripFeatures';
  IF jsonb_typeof(feature)='object' AND prior_trip->'vesselId' IS DISTINCT FROM trip->'vesselId' THEN
   -- Other booking and tackle details remain attached to the offering.
   -- Never import the former vessel's hull, products or explicit negatives.
   feature:=feature-ARRAY['boat','electronicsIds','unavailableGearIds'];
  END IF;
  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'electronicsIds'
   AND feature ? 'electronicsIds' THEN
   trip:=jsonb_set(trip,'{tripFeatures,electronicsIds}',feature->'electronicsIds');
  END IF;$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  saved:=saved||jsonb_build_array(trip);$prior$,
   $next$  -- Keep the draft clear marker until the UPDATE half of INSERT ... ON CONFLICT.
  IF (TG_OP='UPDATE' OR prior IS NULL) AND trip#>'{tripFeatures,electronicsIds}'='[]'::jsonb THEN
   trip:=trip#-'{tripFeatures,electronicsIds}';
  END IF;
  saved:=saved||jsonb_build_array(trip);$next$)
 ) patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  definition:=pg_get_functiondef(target);
  IF target IS NULL OR cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected captain draft retention dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
