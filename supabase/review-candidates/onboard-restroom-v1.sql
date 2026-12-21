-- Apply transactionally with discovery paused. Existing trip and review data is unchanged.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close discovery before installing onboard restroom answers'; END IF;
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $old$'beginnerFriendly','electronicsIds','unavailableGearIds']$old$,
   $new$'beginnerFriendly','onboardRestroom','electronicsIds','unavailableGearIds']$new$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $old$ IF doc ? 'beginnerFriendly' AND$old$,
   $new$ IF doc ? 'onboardRestroom' AND jsonb_typeof(doc->'onboardRestroom') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
 IF doc ? 'beginnerFriendly' AND$new$),
  ('rmg_private.trip_evidence_equipment_v1(jsonb,jsonb)',
   $old$'beginnerFriendly',CASE WHEN$old$,
   $new$'onboardRestroom',CASE WHEN jsonb_typeof(doc->'onboardRestroom')='boolean' THEN doc->'onboardRestroom' END,
  'beginnerFriendly',CASE WHEN$new$),
  ('rmg_private.review_observations_v1(jsonb)',
   $old$'beginnerFriendly',doc->'beginnerFriendly'$old$,
   $new$'onboardRestroom',doc->'onboardRestroom','beginnerFriendly',doc->'beginnerFriendly'$new$),
  ('rmg_private.valid_guide_offerings_v1(jsonb,boolean)',
   $old$CASE WHEN trip#>'{tripFeatures,beginnerFriendly}'='null'::jsonb THEN 'beginnerFriendly' END$old$,
   $new$CASE WHEN trip#>'{tripFeatures,beginnerFriendly}'='null'::jsonb THEN 'beginnerFriendly' END,
          CASE WHEN trip#>'{tripFeatures,onboardRestroom}'='null'::jsonb THEN 'onboardRestroom' END$new$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $old$feature:=feature-ARRAY['boat','electronicsIds','unavailableGearIds','beginnerFriendly'];$old$,
   $new$feature:=feature-ARRAY['boat','electronicsIds','unavailableGearIds','beginnerFriendly','onboardRestroom'];$new$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $old$  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'beginnerFriendly'$old$,
   $new$  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'onboardRestroom'
   AND feature ? 'onboardRestroom' THEN
   trip:=jsonb_set(trip,'{tripFeatures,onboardRestroom}',feature->'onboardRestroom');
  END IF;
  IF jsonb_typeof(trip->'tripFeatures')='object' AND NOT (trip->'tripFeatures') ? 'beginnerFriendly'$new$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $old$  saved:=saved||jsonb_build_array(trip);$old$,
   $new$  IF (TG_OP='UPDATE' OR prior IS NULL) AND trip#>'{tripFeatures,onboardRestroom}'='null'::jsonb THEN
   trip:=trip#-'{tripFeatures,onboardRestroom}';
  END IF;
  saved:=saved||jsonb_build_array(trip);$new$),
  ('public.rmg_instant_review_v1(text,uuid,jsonb)',
   $old$ IF previous.request_id IS NULL AND features_specified THEN$old$,
   $new$ IF previous.request_id IS NULL AND features_specified THEN
  -- The marker is accepted only for revisions and is never stored or published.
  IF p_operation='submit_revision' AND features->'onboardRestroom'='null'::jsonb THEN
   features:=features-'onboardRestroom';
  END IF;$new$),
  ('public.rmg_instant_review_v1(text,uuid,jsonb)',
   $old$  IF features_specified AND NOT discovery_enabled THEN$old$,
   $new$  IF p_operation='submit_revision' AND features IS NOT NULL AND original.trip_features ? 'onboardRestroom' THEN
   IF NOT (p_input->'p_trip_features') ? 'onboardRestroom' THEN
    -- Older clients can replace booking details without knowing this question.
    features:=features||jsonb_build_object('onboardRestroom',original.trip_features->'onboardRestroom');
    IF NOT rmg_private.valid_booking_trip_features_v1(features,'angler') THEN
     RAISE EXCEPTION 'Invalid combined review trip features' USING ERRCODE='22023';
    END IF;
   ELSIF p_input#>'{p_trip_features,onboardRestroom}'='null'::jsonb AND NOT discovery_enabled THEN
    RAISE EXCEPTION 'Trip discovery paused' USING ERRCODE='P5032';
   END IF;
  END IF;
  IF features_specified AND NOT discovery_enabled THEN$new$)
 ) AS patches(signature,old_fragment,new_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  definition:=pg_get_functiondef(target);
  IF target IS NULL OR cardinality(string_to_array(definition,patch.old_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected onboard restroom dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.old_fragment,patch.new_fragment);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
