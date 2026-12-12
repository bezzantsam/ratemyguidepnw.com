-- Apply after captain unavailable gear and the equipment freshness rule.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before validating captain gear capability overlap'; END IF;
 IF to_regprocedure('rmg_private.equipment_category_key_v1(text)') IS NULL THEN
  RAISE EXCEPTION 'Install equipment freshness before validating captain gear capability overlap';
 END IF;
END $$;

CREATE FUNCTION rmg_private.trip_gear_capability_overlaps_unavailable_v1(gear jsonb, unavailable jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH selected AS (
  SELECT id FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(gear)='array' THEN gear ELSE '[]'::jsonb END
  ) choice(id)
 ), positive_keys AS (
  SELECT rmg_private.equipment_category_key_v1(id) AS key FROM selected
  UNION ALL SELECT 'trolling-rod-holders' FROM selected
   WHERE id IN ('folbe-advantage','folbe-advantage-jr','scotty-striker','tempress-fish-on-original')
 )
 SELECT EXISTS (
  SELECT 1 FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(unavailable)='array' THEN unavailable ELSE '[]'::jsonb END
  ) negative(id)
  JOIN positive_keys positive ON positive.key=rmg_private.equipment_category_key_v1(negative.id)
 )
$$;
REVOKE ALL ON FUNCTION rmg_private.trip_gear_capability_overlaps_unavailable_v1(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Keep the raw catalog and payload unchanged. Check the submitted proposal
-- and the effective draft after the existing retention trigger merges omissions.
DO $$
DECLARE signature text; target regprocedure; definition text;
 prior constant text:=$old$rmg_private.trip_gear_overlaps_unavailable_v1(trip->'gearIds',trip#>'{tripFeatures,unavailableGearIds}')$old$;
 next constant text:=$new$rmg_private.trip_gear_capability_overlaps_unavailable_v1(trip->'gearIds',trip#>'{tripFeatures,unavailableGearIds}')$new$;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'rmg_private.valid_guide_offerings_v1(jsonb,boolean)',
  'rmg_private.preserve_offering_trip_features_v1()'
 ] LOOP
  target:=to_regprocedure(signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing installed captain gear overlap dependency %',signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,prior))<>2 THEN
   RAISE EXCEPTION 'Unexpected installed captain gear overlap dependency %',signature;
  END IF;
  EXECUTE replace(definition,prior,next);
 END LOOP;
END $$;
