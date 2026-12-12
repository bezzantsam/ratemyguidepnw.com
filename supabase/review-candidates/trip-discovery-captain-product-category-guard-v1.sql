-- Apply transactionally after the explicit captain unavailable-gear installer.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before adding the captain product category guard'; END IF;
END $$;

CREATE FUNCTION rmg_private.trip_electronics_overlap_unavailable_v1(doc jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(doc->'electronicsIds')='array' THEN doc->'electronicsIds' ELSE '[]'::jsonb END
  ) product(id)
  WHERE (doc->'unavailableGearIds') ? rmg_private.trip_electronics_category_v1(product.id)
 )
$$;
REVOKE ALL ON FUNCTION rmg_private.trip_electronics_overlap_unavailable_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$ IF doc ? 'electronicsIds' AND NOT rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN RETURN false; END IF;$prior$,
   $next$ IF doc ? 'electronicsIds' AND NOT rmg_private.valid_trip_electronics_v1(doc->'electronicsIds') THEN RETURN false; END IF;
 IF feature_role='guide' AND rmg_private.trip_electronics_overlap_unavailable_v1(doc) THEN RETURN false; END IF;$next$),
  ('rmg_private.preserve_offering_trip_features_v1()',
   $prior$  -- Keep a clear marker through the INSERT half of an owner upsert.$prior$,
   $next$  IF rmg_private.trip_electronics_overlap_unavailable_v1(trip->'tripFeatures') THEN
   RAISE EXCEPTION 'Selected product conflicts with unavailable trip gear' USING ERRCODE='22023';
  END IF;
  -- Keep a clear marker through the INSERT half of an owner upsert.$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing installed captain product guard dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected installed captain product guard dependency %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
