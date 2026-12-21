-- Shared limits for independently attributed angler and guide trip fields.
CREATE TABLE rmg_private.booking_trip_features_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.booking_trip_features_control_v1 DEFAULT VALUES;
ALTER TABLE rmg_private.booking_trip_features_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.booking_trip_features_control_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.lock_booking_trip_features_v1() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM rmg_private.booking_trip_features_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trip feature changes paused' USING ERRCODE='P5031'; END IF;
END $$;

CREATE FUNCTION rmg_private.valid_booking_feature_name_v1(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 -- Reuse the public offering-label contact and markup safeguards. Use the
 -- same edge whitespace and control code points as the shared JS model.
 SELECT rmg_private.offering_text_v1($1,1)
  AND ($1#>>'{}') COLLATE pg_catalog."C"=btrim($1#>>'{}',
   U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  AND ($1#>>'{}') COLLATE pg_catalog."C" !~ U&'[\0001-\001F\007F-\009F]'
$$;

CREATE FUNCTION rmg_private.valid_booking_equipment_v1(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_typeof($1)='object' AND ($1-ARRAY['brand','model'])='{}'::jsonb
  AND rmg_private.valid_booking_feature_name_v1($1->'brand')
  AND (NOT ($1 ? 'model') OR rmg_private.valid_booking_feature_name_v1($1->'model')),false)
$$;

CREATE FUNCTION rmg_private.valid_booking_money_v1(value jsonb, allow_fish boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR (value-ARRAY['cents','basis'])<>'{}'::jsonb
  OR jsonb_typeof(value->'cents') IS DISTINCT FROM 'number'
  OR value->>'cents' !~ '^(0|[1-9][0-9]{0,15})$'
  OR NOT coalesce((value->>'basis') IN ('per_person','per_boat')
   OR (allow_fish AND value->>'basis' IN ('per_fish','per_pound')),false) THEN RETURN false; END IF;
 RETURN (value->>'cents')::bigint<=9007199254740991;
END $$;

CREATE FUNCTION rmg_private.valid_booking_trip_features_v1(doc jsonb, feature_role text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE field text; entries jsonb; item jsonb;
BEGIN
 IF jsonb_typeof(doc) IS DISTINCT FROM 'object'
  OR (doc-ARRAY['boat','rods','reels','ports','filleting','bagging','price','limitReached'])<>'{}'::jsonb
  OR octet_length(doc::text)>14000
  OR feature_role IS NULL OR feature_role NOT IN ('angler','guide') THEN RETURN false; END IF;
 IF doc ? 'limitReached' AND (feature_role<>'angler'
  OR NOT coalesce(doc->>'limitReached' IN ('yes','no','unsure','not_applicable'),false)) THEN RETURN false; END IF;
 IF doc ? 'boat' AND NOT rmg_private.valid_booking_equipment_v1(doc->'boat') THEN RETURN false; END IF;
 IF doc ? 'price' AND NOT rmg_private.valid_booking_money_v1(doc->'price',false) THEN RETURN false; END IF;
 FOREACH field IN ARRAY ARRAY['filleting','bagging'] LOOP
  IF NOT doc ? field THEN CONTINUE; END IF;
  item:=doc->field;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR (item-ARRAY['status','fee'])<>'{}'::jsonb
   OR NOT coalesce(item->>'status' IN ('included','extra','unavailable','unsure'),false)
   OR (item ? 'fee' AND (item->>'status'<>'extra'
       OR NOT rmg_private.valid_booking_money_v1(item->'fee',true))) THEN RETURN false; END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['rods','reels','ports'] LOOP
  IF NOT doc ? field THEN CONTINUE; END IF;
  entries:=doc->field;
  IF jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND (CASE WHEN field='ports' THEN 16 ELSE 8 END)
   THEN RETURN false; END IF;
  IF field='ports' THEN
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(entries) AS e(port)
     WHERE jsonb_typeof(port) IS DISTINCT FROM 'object' OR (port-ARRAY['state','name'])<>'{}'::jsonb
      OR NOT coalesce(port->>'state' IN ('OR','WA'),false)
      OR NOT rmg_private.valid_booking_feature_name_v1(port->'name'))
    OR (SELECT count(DISTINCT (port->>'state', lower(port->>'name'))) FROM jsonb_array_elements(entries) AS e(port))
      <>jsonb_array_length(entries) THEN RETURN false; END IF;
  ELSE
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(entries) AS e(gear)
    WHERE NOT rmg_private.valid_booking_equipment_v1(gear))
    OR (SELECT count(DISTINCT (lower(gear->>'brand'),lower(gear->>'model'))) FROM jsonb_array_elements(entries) AS e(gear))
      <>jsonb_array_length(entries) THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION rmg_private.lock_booking_trip_features_v1(),
 rmg_private.valid_booking_feature_name_v1(jsonb),rmg_private.valid_booking_equipment_v1(jsonb),
 rmg_private.valid_booking_money_v1(jsonb,boolean),rmg_private.valid_booking_trip_features_v1(jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
