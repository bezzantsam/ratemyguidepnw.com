-- Apply transactionally after captain-draft-equipment-omission-v1.sql.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close discovery before upgrading captain beginner answer retention'; END IF;
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_guide_offerings_v1(jsonb,boolean)',
   $prior$CASE WHEN NOT for_submission AND trip#>'{tripFeatures,electronicsIds}'='[]'::jsonb
         THEN (trip->'tripFeatures')-'electronicsIds' ELSE trip->'tripFeatures' END$prior$,
   $next$CASE WHEN for_submission OR jsonb_typeof(trip->'tripFeatures') IS DISTINCT FROM 'object'
         THEN trip->'tripFeatures' ELSE
         (trip->'tripFeatures') - array_remove(ARRAY[
          CASE WHEN trip#>'{tripFeatures,electronicsIds}'='[]'::jsonb THEN 'electronicsIds' END,
          CASE WHEN trip#>'{tripFeatures,beginnerFriendly}'='null'::jsonb THEN 'beginnerFriendly' END
         ],NULL) END$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$feature:=feature-ARRAY['boat','electronicsIds','unavailableGearIds'];$prior$,
   $next$feature:=feature-ARRAY['boat','electronicsIds','unavailableGearIds','beginnerFriendly'];$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'electronicsIds'$prior$,
   $next$  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'beginnerFriendly'
   AND feature ? 'beginnerFriendly' THEN
   trip:=jsonb_set(trip,'{tripFeatures,beginnerFriendly}',feature->'beginnerFriendly');
  END IF;
  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'electronicsIds'$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  saved:=saved||jsonb_build_array(trip);$prior$,
   $next$  -- An upsert can fire both triggers. Keep an explicit Skip through to the UPDATE half.
  IF (TG_OP='UPDATE' OR prior IS NULL) AND trip#>'{tripFeatures,beginnerFriendly}'='null'::jsonb THEN
   trip:=trip#-'{tripFeatures,beginnerFriendly}';
  END IF;
  saved:=saved||jsonb_build_array(trip);$next$)
 ) patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  definition:=pg_get_functiondef(target);
  IF target IS NULL OR cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected captain beginner retention dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
