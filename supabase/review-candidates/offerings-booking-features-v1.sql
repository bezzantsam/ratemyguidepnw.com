-- Preserve the actual installed gear vocabulary and all base draft constraints.
-- If the independent launch-gear migration follows this migration, apply its
-- validator body to valid_guide_offerings_base_for_features_v1 instead.
ALTER FUNCTION rmg_private.valid_guide_offerings_v1(jsonb,boolean)
 RENAME TO valid_guide_offerings_base_for_features_v1;

CREATE FUNCTION rmg_private.valid_guide_offerings_v1(payload jsonb, for_submission boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE base_trips jsonb;
BEGIN
 IF jsonb_typeof(payload->'offerings') IS DISTINCT FROM 'array' OR octet_length(payload::text)>24000
  THEN RETURN false; END IF;
 IF jsonb_array_length(payload->'offerings')>8 THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(payload->'offerings') AS t(trip)
  WHERE jsonb_typeof(trip) IS DISTINCT FROM 'object'
   OR (trip ? 'tripFeatures' AND trip->'tripFeatures'<>'null'::jsonb
       AND NOT rmg_private.valid_booking_trip_features_v1(trip->'tripFeatures','guide')))
  THEN RETURN false; END IF;
 SELECT coalesce(jsonb_agg(trip-'tripFeatures' ORDER BY position),'[]'::jsonb) INTO base_trips
 FROM jsonb_array_elements(payload->'offerings') WITH ORDINALITY AS t(trip,position);
 RETURN rmg_private.valid_guide_offerings_base_for_features_v1(
  jsonb_set(payload,'{offerings}',base_trips),for_submission);
END $$;

-- Save is already serialized against the exact approved claim and checks the
-- expected revision. Existing trip IDs retain features omitted by legacy editors.
-- A different ID starts without features. JSON null is the explicit-clear marker.
CREATE FUNCTION rmg_private.preserve_offering_trip_features_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE prior jsonb; feature jsonb; trip jsonb; saved jsonb:='[]'::jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN prior:=OLD.payload; ELSE
  SELECT payload INTO prior FROM rmg_private.guide_offerings_drafts_v1 WHERE claim_id=NEW.claim_id;
 END IF;
 FOR trip IN SELECT value FROM jsonb_array_elements(NEW.payload->'offerings') LOOP
  SELECT item->'tripFeatures' INTO feature FROM jsonb_array_elements(prior->'offerings') AS t(item)
  WHERE item->>'id'=trip->>'id';
  IF trip ? 'tripFeatures' THEN
   IF nullif(trip->'tripFeatures','null'::jsonb) IS DISTINCT FROM nullif(feature,'null'::jsonb) THEN
    PERFORM rmg_private.lock_booking_trip_features_v1();
   END IF;
  ELSIF feature IS NOT NULL THEN
   trip:=jsonb_set(trip,'{tripFeatures}',feature);
  END IF;
  saved:=saved||jsonb_build_array(trip);
 END LOOP;
 NEW.payload:=jsonb_set(NEW.payload,'{offerings}',saved);
 IF octet_length(NEW.payload::text)>24000 THEN
  RAISE EXCEPTION 'Offerings draft too large' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION rmg_private.valid_guide_offerings_v1(jsonb,boolean),
 rmg_private.preserve_offering_trip_features_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER preserve_offering_trip_features_v1 BEFORE INSERT OR UPDATE
 ON rmg_private.guide_offerings_drafts_v1 FOR EACH ROW EXECUTE FUNCTION rmg_private.preserve_offering_trip_features_v1();
