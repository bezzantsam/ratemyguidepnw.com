-- Additive local candidate after structured-guide-offerings-v1.sql.
-- Older trip payloads without amenityIds round-trip as an empty selection.
-- Unknown amenity IDs are rejected by the replaced write validator.

CREATE OR REPLACE FUNCTION rmg_private.guide_offerings_with_amenities_v1(payload jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN jsonb_typeof(payload) IS DISTINCT FROM 'object'
  OR jsonb_typeof(payload->'offerings') IS DISTINCT FROM 'array' THEN payload
  ELSE jsonb_set(payload,'{offerings}',COALESCE((
   SELECT jsonb_agg(
    CASE WHEN jsonb_typeof(trip)='object' AND NOT (trip ? 'amenityIds')
     THEN trip||'{"amenityIds":[]}'::jsonb ELSE trip END
    ORDER BY ordinality)
   FROM jsonb_array_elements(payload->'offerings') WITH ORDINALITY AS item(trip,ordinality)
  ),'[]'::jsonb),true)
 END
$$;

UPDATE rmg_private.guide_offerings_drafts_v1
 SET payload=rmg_private.guide_offerings_with_amenities_v1(payload)
 WHERE payload->'offerings' IS NOT NULL
   AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(payload->'offerings') trip
    WHERE jsonb_typeof(trip)='object' AND NOT (trip ? 'amenityIds'));

UPDATE rmg_private.guide_offerings_proposals_v1
 SET payload=rmg_private.guide_offerings_with_amenities_v1(payload)
 WHERE payload->'offerings' IS NOT NULL
   AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(payload->'offerings') trip
    WHERE jsonb_typeof(trip)='object' AND NOT (trip ? 'amenityIds'));

CREATE OR REPLACE FUNCTION rmg_private.valid_guide_offerings_v1(payload jsonb, for_submission boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE vessel jsonb; trip jsonb; vessel_ids text[]:=ARRAY[]::text[]; trip_ids text[]:=ARRAY[]::text[];
 minimum integer:=CASE WHEN for_submission THEN 1 ELSE 0 END;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR (payload-ARRAY['vessels','offerings'])<>'{}'::jsonb
  OR jsonb_typeof(payload->'vessels') IS DISTINCT FROM 'array'
  OR jsonb_typeof(payload->'offerings') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(payload->'vessels')>4 OR jsonb_array_length(payload->'offerings')>8
  OR octet_length(payload::text)>24000 THEN RETURN false; END IF;

 FOR vessel IN SELECT value FROM jsonb_array_elements(payload->'vessels') LOOP
  IF jsonb_typeof(vessel)<>'object' OR NOT (vessel ?& ARRAY['id','label','type','covered','heated','maxAnglers','fishCare'])
   OR (vessel-ARRAY['id','label','type','covered','heated','maxAnglers','fishCare'])<>'{}'
   OR jsonb_typeof(vessel->'id')<>'string' OR (vessel->>'id') !~ '^v[1-9][0-9]{0,3}$'
   OR vessel->>'id'=ANY(vessel_ids) OR NOT rmg_private.offering_text_v1(vessel->'label',minimum)
   OR COALESCE(vessel->>'type','') NOT IN ('Sled / jet boat','Ocean charter boat','Drift boat','Raft','Surf-launched dory','Catamaran','Other / varies')
   OR jsonb_typeof(vessel->'covered')<>'boolean' OR jsonb_typeof(vessel->'heated')<>'boolean'
   OR NOT (vessel->'maxAnglers'='null' OR (jsonb_typeof(vessel->'maxAnglers')='number' AND vessel->>'maxAnglers' ~ '^([1-9]|[12][0-9]|30)$'))
   OR NOT rmg_private.offering_choices_v1(vessel->'fishCare',ARRAY['Bleeding','Icing','Filleting','Bagging'],0,4)
  THEN RETURN false; END IF;
  vessel_ids:=array_append(vessel_ids,vessel->>'id');
 END LOOP;

 FOR trip IN SELECT value FROM jsonb_array_elements(payload->'offerings') LOOP
  IF jsonb_typeof(trip)<>'object'
   OR NOT (trip ?& ARRAY['id','title','jurisdiction','waterway','launchArea','species','months','vesselId','bookingStyle','duration','methodIds','gearIds','amenityIds'])
   OR (trip-ARRAY['id','title','jurisdiction','waterway','launchArea','species','months','vesselId','bookingStyle','duration','methodIds','gearIds','amenityIds'])<>'{}'
   OR jsonb_typeof(trip->'id')<>'string' OR (trip->>'id') !~ '^p[1-9][0-9]{0,3}$' OR trip->>'id'=ANY(trip_ids)
   OR NOT rmg_private.offering_text_v1(trip->'title',minimum)
   OR NOT rmg_private.offering_text_v1(trip->'waterway',minimum)
   OR NOT rmg_private.offering_text_v1(trip->'launchArea',minimum)
   OR COALESCE(trip->>'jurisdiction','') NOT IN ('OR','WA')
   OR NOT (trip->'vesselId'='null' OR (jsonb_typeof(trip->'vesselId')='string' AND trip->>'vesselId'=ANY(vessel_ids)))
   OR COALESCE(trip->>'bookingStyle','') NOT IN ('call_to_confirm','per_seat','private_boat','both')
   OR COALESCE(trip->>'duration','') NOT IN ('unspecified','half_day','full_day','multi_day')
   OR NOT rmg_private.offering_choices_v1(trip->'species',ARRAY['Salmon','Chinook Salmon','Coho Salmon','Sockeye Salmon','Pink Salmon','Chum Salmon','Steelhead','Trout','Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout','Brook trout','Lake trout','Bull trout','Kokanee','Whitefish','Burbot','American shad','Sturgeon','White sturgeon','Walleye','Panfish','Perch','Yellow perch','Crappie','Bluegill','Catfish','Channel catfish','Carp','Bass','Smallmouth bass','Largemouth bass','Spotted bass','Striped bass','Hybrid striped bass','Tiger muskie','Tuna','Albacore tuna','Halibut','Sablefish (black cod)','Rockfish','Lingcod','Cabezon','Greenling','Kelp greenling','Pacific cod','Flatfish','Flounder','Starry flounder','Sole','Surfperch','Redtail surfperch','Squid','Crabbing','Dungeness crab','Spot shrimp'],0,8)
   OR (for_submission AND trip->'species'='[]' AND NOT (trip->'methodIds' ? 'bottom-fishing'))
   OR NOT rmg_private.offering_choices_v1(trip->'methodIds',ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging','deep-dropping','bottom-fishing','mooching','casting-lures','live-bait-fishing','float-fishing','drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing','swinging-flies','pot-fishing','crab-ring-fishing','clam-digging'],0,22)
   OR NOT rmg_private.offering_choices_v1(trip->'gearIds',ARRAY['electric-fishing-reels','downriggers','manual-downriggers','electric-downriggers','pot-pullers','electric-pot-pullers','manual-pot-pullers','crab-pots','shrimp-pots','crab-rings','clam-guns','clam-shovels','clam-rakes','fly-tackle','two-handed-fly-rods','spinning-tackle','baitcasting-tackle','squid-jigs','fishfinders','gps-anchor'],0,20)
   -- Amenity IDs are pinned to lib/guide-offerings/amenities.mjs.
   OR NOT rmg_private.offering_choices_v1(trip->'amenityIds',ARRAY['drinking-water','snacks','meals','hot-drinks','loaner-coats','seasickness-wristbands'],0,6)
   OR jsonb_typeof(trip->'months') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(trip->'months')>12 OR EXISTS (SELECT 1 FROM jsonb_array_elements(trip->'months') m
   WHERE jsonb_typeof(m)<>'number' OR (m#>>'{}') !~ '^([1-9]|1[012])$')
   OR (SELECT count(DISTINCT m) FROM jsonb_array_elements(trip->'months') m)<>jsonb_array_length(trip->'months')
   THEN RETURN false; END IF;
  trip_ids:=array_append(trip_ids,trip->>'id');
 END LOOP;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION rmg_private.guide_offerings_with_amenities_v1(jsonb),
 rmg_private.valid_guide_offerings_v1(jsonb,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
