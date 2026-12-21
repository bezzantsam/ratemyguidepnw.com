-- Dry run for migration 32 (claim intake). Run as ONE batch on the hosted database (SQL editor or psql -f), where
-- migration 28 is already installed. It opens a transaction, installs 32-claim-intake.sql, runs the assertions, and always
-- ends with ERROR XX999. Success is exactly: "DRY RUN OK: migration 32 assertions passed (rolled back)". Any other XX999
-- message names the failed check; any other error code is an install problem. Nothing persists either way.
-- Generated (scratch generator, values from lib/guide-amenities/schema.mjs): this header + BEGIN + 32-claim-intake.sql + assertions.
BEGIN;
-- Migration 32: claim intake, "Your business & where you fish" (extends migration 28; no new table or RPC).
-- Captains volunteer firsthand facts when they claim a listing; they are stored in the same per-claim payload
-- (rmg_private.guide_amenities_v1.payload), private until the claim is approved, then published as "From the captain"
-- through 28's publish-on-approval view. This replaces only the payload validator, accepting these new optional keys
-- and keeping every rule of 28 unchanged:
--   businessName, legalName (text <= 120), homePort (text <= 80), watersOther (text <= 200), speciesOther (text <= 120):
--     28's free-text rule (single line, trimmed, no markup, no emails / web addresses / phone numbers).
--   website: https URL only, <= 200 characters, plain host name; the dedicated place for a link.
--   waters: 1..40 distinct named-water ids. The catalog (lib/trip-features/waters.mjs, ~200 ids) is pinned in
--     lib/guide-amenities/schema.mjs; here the id format and length are checked (tests check every catalog id passes).
--   species, methods, tripStyles, months, tripLengths: pinned lists, value for value as in schema.mjs.
--   yearsGuiding: integer 1..70.
-- The payload size ceiling rises from 8000 to 12000 bytes (the site caps a save at 10000 bytes of JSON).
-- Widening only: every payload valid under 28 stays valid, so the table CHECK and stored rows are unaffected.
-- Requires: migration 28 (guide amenities).

DO $pre$
BEGIN
  IF to_regprocedure('rmg_private.valid_guide_amenities_v1(jsonb)') IS NULL
    OR to_regprocedure('rmg_private.amenity_text_v1(jsonb,integer)') IS NULL
    OR to_regprocedure('rmg_private.amenity_list_v1(jsonb,text[])') IS NULL
    OR to_regclass('rmg_private.guide_amenities_v1') IS NULL THEN
    RAISE EXCEPTION '32: apply migration 28 (guide amenities) first' USING ERRCODE = 'P5030';
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION rmg_private.valid_guide_amenities_v1(p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $f$
DECLARE k text; v jsonb;
  bools CONSTANT text[] := ARRAY['heated','covered','restroom','shade','seating',
    'lifeJackets','kidsLifeJackets','firstAidKit','captainFirstAid','uscgLicensed','vhfRadio','epirb',
    'baitTackle','kidFriendly','beginnerFriendly','accessible','petsAllowed',
    'vacuumSealing','photos','foodDrinks','hotelPickup'];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 12000 THEN RETURN false; END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(p) e LOOP
    IF k = ANY(bools) THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RETURN false; END IF;
    ELSIF k = 'boatType' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('Sled / jet boat','Ocean charter boat','Drift boat','Raft',
        'Surf-launched dory','Catamaran','Other / varies') THEN RETURN false; END IF;
    ELSIF k = 'rodsProvided' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('provided','bring-own','either') THEN RETURN false; END IF;
    ELSIF k = 'licenses' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('sold-on-board','buy-before') THEN RETURN false; END IF;
    ELSIF k = 'lifeJacketTypes' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['auto-inflating','manual-inflating','foam']) THEN RETURN false; END IF;
    ELSIF k = 'rodTypes' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['spinning','baitcasting','conventional','fly','centerpin','spey']) THEN RETURN false; END IF;
    ELSIF k = 'electronics' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['forward-facing-sonar','fishfinders','gps-anchor','marine-radar',
        'thermal-camera','marine-autopilot']) THEN RETURN false; END IF;
    ELSIF k = 'languages' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['english','spanish','french','german','portuguese','italian','japanese',
        'korean','mandarin','cantonese','vietnamese','tagalog','russian','asl']) THEN RETURN false; END IF;
    ELSIF k = 'fishCare' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['Bleeding','Icing','Filleting','Bagging']) THEN RETURN false; END IF;
    ELSIF k = 'maxParty' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[1-9][0-9]?$' OR (v #>> '{}')::integer > 60 THEN RETURN false; END IF;
    ELSIF k = 'minAge' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[1-9][0-9]?$' OR (v #>> '{}')::integer > 17 THEN RETURN false; END IF;
    ELSIF k = 'boatLengthFt' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[0-9]{1,3}([.][0-9])?$'
        OR (v #>> '{}')::numeric NOT BETWEEN 4 AND 200 THEN RETURN false; END IF;
    ELSIF k = 'gearBrands' OR k = 'licenseWhere' THEN
      IF NOT rmg_private.amenity_text_v1(v, 120) THEN RETURN false; END IF;
    ELSIF k = 'languagesOther' THEN
      IF NOT rmg_private.amenity_text_v1(v, 60) THEN RETURN false; END IF;
    ELSIF k = 'note' THEN
      IF NOT rmg_private.amenity_text_v1(v, 280) THEN RETURN false; END IF;
    -- ---- 32: "Your business & where you fish" ----
    ELSIF k = 'businessName' OR k = 'legalName' THEN
      IF NOT rmg_private.amenity_text_v1(v, 120) THEN RETURN false; END IF;
    ELSIF k = 'homePort' THEN
      IF NOT rmg_private.amenity_text_v1(v, 80) THEN RETURN false; END IF;
    ELSIF k = 'watersOther' THEN
      IF NOT rmg_private.amenity_text_v1(v, 200) THEN RETURN false; END IF;
    ELSIF k = 'speciesOther' THEN
      IF NOT rmg_private.amenity_text_v1(v, 120) THEN RETURN false; END IF;
    ELSIF k = 'website' THEN
      IF jsonb_typeof(v) <> 'string' OR char_length(v #>> '{}') > 200
        OR (v #>> '{}') !~ '^https://([A-Za-z0-9](-*[A-Za-z0-9])*[.])+[A-Za-z]{2,63}(:[0-9]{1,5})?([/?#][A-Za-z0-9._~%!$&''()*+,;=:@/?#-]*)?$'
        THEN RETURN false; END IF;
    ELSIF k = 'waters' THEN
      IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) NOT BETWEEN 1 AND 40
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e) <> 'string'
          OR char_length(e #>> '{}') > 60 OR (e #>> '{}') !~ '^(or|wa)-[a-z0-9]+(-[a-z0-9]+)*$')
        OR (SELECT count(DISTINCT e) FROM jsonb_array_elements(v) e) <> jsonb_array_length(v) THEN RETURN false; END IF;
    ELSIF k = 'species' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['Salmon','Chinook Salmon','Coho Salmon','Sockeye Salmon','Pink Salmon',
        'Chum Salmon','Steelhead','Trout','Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout',
        'Brook trout','Lake trout','Bull trout','Kokanee','Whitefish','Burbot','American shad','Sturgeon','White sturgeon',
        'Walleye','Panfish','Perch','Yellow perch','Crappie','Bluegill','Catfish','Channel catfish','Carp','Bass',
        'Smallmouth bass','Largemouth bass','Spotted bass','Striped bass','Hybrid striped bass','Tiger muskie','Tuna',
        'Halibut','Sablefish (black cod)','Rockfish','Lingcod','Cabezon','Greenling','Kelp greenling','Pacific cod',
        'Flounder','Starry flounder','Sole','Surfperch','Redtail surfperch','Squid','Crabbing','Dungeness crab',
        'Shrimping','Spot shrimp','Clamming']) THEN RETURN false; END IF;
    ELSIF k = 'methods' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging',
        'deep-dropping','bottom-fishing','dory-fishing','mooching','casting-lures','live-bait-fishing','float-fishing',
        'drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing',
        'swinging-flies']) THEN RETURN false; END IF;
    ELSIF k = 'tripStyles' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['drift-boat','sled','power-boat','ocean-charter','surf-dory','raft',
        'bank','walk-wade']) THEN RETURN false; END IF;
    ELSIF k = 'months' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'])
        THEN RETURN false; END IF;
    ELSIF k = 'tripLengths' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['half-day','full-day','multi-day']) THEN RETURN false; END IF;
    ELSIF k = 'yearsGuiding' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[1-9][0-9]?$' OR (v #>> '{}')::integer > 70 THEN RETURN false; END IF;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  -- A minimum age belongs to a kid-friendly answer; life jacket details contradict "no life jackets".
  IF p ? 'minAge' AND p -> 'kidFriendly' IS DISTINCT FROM 'true'::jsonb THEN RETURN false; END IF;
  IF p -> 'lifeJackets' = 'false'::jsonb AND (p ? 'lifeJacketTypes' OR p -> 'kidsLifeJackets' = 'true'::jsonb) THEN RETURN false; END IF;
  RETURN true;
END $f$;

-- CREATE OR REPLACE keeps 28's privileges, but restate them: nobody calls the validator directly.
REVOKE ALL ON FUNCTION rmg_private.valid_guide_amenities_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Widening only: every stored payload must still pass.
DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM rmg_private.guide_amenities_v1 a WHERE NOT rmg_private.valid_guide_amenities_v1(a.payload)) THEN
    RAISE EXCEPTION '32: a stored payload no longer validates' USING ERRCODE = 'P5030';
  END IF;
END $post$;
NOTIFY pgrst, 'reload schema';

-- ===== Assertions (migration 32) =====
DO $t$
DECLARE u1 uuid := '00000000-0000-4000-8000-000000000321'; gid uuid; src text; claim uuid; s jsonb; p jsonb; bad jsonb; w text;
  r1 uuid := '00000000-0000-4000-8000-0000000032a1'; r2 uuid := '00000000-0000-4000-8000-0000000032a2';
  intake jsonb := '{"businessName":"Rova''s Guide Service","legalName":"Riverman Guide Service LLC","website":"https://www.catchsomefish.net/trips?x=1#top","homePort":"Lincoln City","waters":["or-siletz-river","or-alsea-river"],"watersOther":"South Santiam River","species":["Steelhead","Chinook Salmon"],"speciesOther":"Sea-run cutthroat in fall","tripStyles":["drift-boat","sled"],"methods":["side-drifting","plunking"],"months":["jan","feb","nov","dec"],"tripLengths":["half-day","full-day"],"yearsGuiding":24,"boatType":"Drift boat","maxParty":6,"heated":false,"note":"Bring layers."}';
  water_ids CONSTANT text[] := ARRAY[
    'wa-columbia-river','wa-lower-columbia-river','wa-columbia-river-estuary','wa-buoy-10',
    'or-columbia-river','or-lower-columbia-river','or-columbia-river-estuary','or-buoy-10',
    'wa-quinault-river','wa-queets-river','wa-hoh-river','wa-sol-duc-river',
    'wa-bogachiel-river','wa-elwha-river','wa-quillayute-river','wa-dungeness-river',
    'wa-dosewallips-river','wa-duckabush-river','wa-calawah-river','wa-lake-crescent',
    'wa-lake-ozette','wa-lake-cushman','wa-wynoochee-lake','wa-lake-quinault',
    'wa-cook-creek-quinault','wa-quinault-river-quinault-reservation','wa-queets-river-quinault-reservation','wa-kalama-river',
    'wa-cowlitz-river','wa-toutle-river','wa-lewis-river','wa-east-fork-lewis-river',
    'wa-washougal-river','wa-skokomish-river','wa-humptulips-river','wa-satsop-river',
    'wa-wynoochee-river','wa-nooksack-river','wa-skagit-river','wa-sauk-river',
    'wa-suiattle-river','wa-cascade-river','wa-stillaguamish-river','wa-snohomish-river',
    'wa-skykomish-river','wa-snoqualmie-river','wa-cedar-river-lake-washington','wa-duwamish-river',
    'wa-green-river-duwamish-basin','wa-puyallup-river','wa-nisqually-river','wa-chehalis-river',
    'wa-willapa-river','wa-naselle-river','wa-skookumchuck-river','wa-wind-river',
    'wa-klickitat-river','wa-white-salmon-river','wa-yakima-river','wa-naches-river',
    'wa-wenatchee-river','wa-entiat-river','wa-chelan-river','wa-methow-river',
    'wa-okanogan-river','wa-spokane-river','wa-pend-oreille-river','wa-snake-river',
    'wa-grande-ronde-river','wa-tucannon-river','wa-walla-walla-river','wa-palouse-river',
    'wa-deschutes-river','wa-sammamish-river','wa-sanpoil-river','wa-kettle-river',
    'wa-icicle-creek','wa-klickitat-river-mouth','wa-hanford-reach','wa-brewster-pool',
    'wa-alder-lake','wa-american-lake','wa-baker-lake','wa-banks-lake',
    'wa-billy-clapp-lake','wa-boundary-reservoir','wa-box-canyon-reservoir','wa-bumping-lake',
    'wa-cle-elum-lake','wa-curlew-lake','wa-deer-lake-stevens-county','wa-dry-falls-lake',
    'wa-dusty-lake-grant-county','wa-grimes-lake','wa-kachess-lake','wa-keechelus-lake',
    'wa-lake-cavanaugh','wa-lake-chelan','wa-lake-entiat','wa-lake-lenore',
    'wa-lake-merwin','wa-lake-pateros','wa-lake-sammamish','wa-lake-shannon',
    'wa-lake-spokane','wa-lake-stevens','wa-lake-tapps','wa-lake-umatilla',
    'wa-lake-union','wa-lake-wallula','wa-lake-washington','wa-lake-whatcom',
    'wa-loon-lake-stevens-county','wa-mason-lake-mason-county','wa-mayfield-lake','wa-medical-lake',
    'wa-moses-lake','wa-newman-lake','wa-osoyoos-lake','wa-palmer-lake-okanogan-county',
    'wa-potholes-reservoir','wa-riffe-lake','wa-rimrock-lake','wa-rock-lake-whitman-county',
    'wa-ross-lake','wa-rufus-woods-lake','wa-silver-lake-cowlitz-county','wa-spada-lake',
    'wa-sprague-lake','wa-sullivan-lake','wa-swift-reservoir','wa-vancouver-lake',
    'wa-lake-wenatchee','wa-yale-reservoir','wa-lake-roosevelt','wa-evergreen-reservoir',
    'wa-drano-lake','wa-puget-sound','wa-strait-of-juan-de-fuca','wa-pacific-ocean',
    'wa-grays-harbor','or-wilson-river','or-alsea-river','or-chetco-river',
    'or-clackamas-river','or-coos-river','or-coquille-river','or-crooked-river',
    'or-deschutes-river','or-elk-river','or-fall-river','or-grande-ronde-river',
    'or-john-day-river','or-kilchis-river','or-klamath-river','or-mckenzie-river',
    'or-middle-fork-willamette-river','or-nehalem-river','or-nestucca-river','or-north-santiam-river',
    'or-north-umpqua-river','or-owyhee-river','or-rogue-river','or-sandy-river',
    'or-santiam-river','or-siletz-river','or-siuslaw-river','or-sixes-river',
    'or-snake-river','or-south-fork-coquille-river','or-south-umpqua-river','or-trask-river',
    'or-umpqua-river','or-wallowa-river','or-willamette-river','or-williamson-river',
    'or-yaquina-river','or-lower-deschutes-river','or-multnomah-channel','or-cook-creek-nehalem',
    'or-lake-creek-siuslaw-river','or-smith-river-umpqua-basin','or-east-lake','or-upper-klamath-lake',
    'or-three-creeks-lake','or-crane-prairie-reservoir','or-lake-billy-chinook','or-tillamook-bay',
    'or-nehalem-bay','or-nestucca-bay','or-alsea-bay','or-coos-bay',
    'or-winchester-bay','or-umpqua-river-estuary','or-siuslaw-river-estuary','or-pacific-ocean'];
BEGIN
  -- 1. Validator: every named-water id in the site catalog (196) is accepted, as are all 40-at-once.
  FOREACH w IN ARRAY water_ids LOOP
    IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('waters', jsonb_build_array(w))) THEN
      RAISE EXCEPTION 'catalog water rejected: %', w USING ERRCODE = 'XX999'; END IF;
  END LOOP;
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('waters', to_jsonb(water_ids[1:40]))) THEN
    RAISE EXCEPTION '40 waters rejected' USING ERRCODE = 'XX999'; END IF;
  IF rmg_private.valid_guide_amenities_v1(jsonb_build_object('waters', to_jsonb(water_ids[1:41]))) THEN
    RAISE EXCEPTION '41 waters accepted' USING ERRCODE = 'XX999'; END IF;
  -- Every pinned list, whole.
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object(
      'species', to_jsonb(ARRAY['Salmon','Chinook Salmon','Coho Salmon','Sockeye Salmon','Pink Salmon','Chum Salmon','Steelhead','Trout','Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout','Brook trout','Lake trout','Bull trout','Kokanee','Whitefish','Burbot','American shad','Sturgeon','White sturgeon','Walleye','Panfish','Perch','Yellow perch','Crappie','Bluegill','Catfish','Channel catfish','Carp','Bass','Smallmouth bass','Largemouth bass','Spotted bass','Striped bass','Hybrid striped bass','Tiger muskie','Tuna','Halibut','Sablefish (black cod)','Rockfish','Lingcod','Cabezon','Greenling','Kelp greenling','Pacific cod','Flounder','Starry flounder','Sole','Surfperch','Redtail surfperch','Squid','Crabbing','Dungeness crab','Shrimping','Spot shrimp','Clamming']),
      'methods', to_jsonb(ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging','deep-dropping','bottom-fishing','dory-fishing','mooching','casting-lures','live-bait-fishing','float-fishing','drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing','swinging-flies']),
      'tripStyles', to_jsonb(ARRAY['drift-boat','sled','power-boat','ocean-charter','surf-dory','raft','bank','walk-wade']),
      'months', to_jsonb(ARRAY['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']),
      'tripLengths', to_jsonb(ARRAY['half-day','full-day','multi-day']),
      'yearsGuiding', 70)) THEN
    RAISE EXCEPTION 'full pinned lists rejected' USING ERRCODE = 'XX999'; END IF;
  IF NOT rmg_private.valid_guide_amenities_v1(intake) THEN RAISE EXCEPTION 'sample intake rejected' USING ERRCODE = 'XX999'; END IF;
  -- 28's rules still hold.
  IF NOT rmg_private.valid_guide_amenities_v1('{"heated":true,"kidFriendly":true,"minAge":6,"maxParty":6,"boatType":"Surf-launched dory","lifeJackets":true,"lifeJacketTypes":["auto-inflating"],"note":"Bring layers."}')
    OR NOT rmg_private.valid_guide_amenities_v1('{}') THEN RAISE EXCEPTION '28 payload rejected' USING ERRCODE = 'XX999'; END IF;
  FOREACH bad IN ARRAY ARRAY['{"wifi":true}', '{"maxParty":61}', '{"minAge":6}', '{"lifeJackets":false,"lifeJacketTypes":["foam"]}',
    '{"boatType":"Yacht"}', '[]', '{"waters":[]}', '{"waters":["or-siletz-river","or-siletz-river"]}', '{"waters":["ca-klamath-river"]}',
    '{"waters":["OR-Siletz-River"]}', '{"waters":[1]}', '{"waters":"or-siletz-river"}', '{"species":["Steelhead","Marlin"]}', '{"species":[]}',
    '{"methods":["dynamite"]}', '{"tripStyles":["yacht"]}', '{"months":["january"]}', '{"tripLengths":["week"]}',
    '{"yearsGuiding":0}', '{"yearsGuiding":71}', '{"yearsGuiding":2.5}', '{"yearsGuiding":"20"}',
    '{"website":"http://example.com"}', '{"website":"example.com"}', '{"website":"https://user:pw@example.com"}',
    '{"website":"https://exa mple.com"}', '{"website":"https://example"}', '{"website":"javascript:alert(1)"}',
    '{"website":"https://example.com/<script>"}', '{"website":""}',
    '{"businessName":"see https://x.example"}', '{"businessName":"call 503-555-0100"}', '{"homePort":" Newport"}',
    '{"watersOther":"www.example.com"}', '{"speciesOther":"<b>"}']::jsonb[]
    || ARRAY[jsonb_build_object('website', 'https://example.com/' || repeat('a', 181)), jsonb_build_object('businessName', repeat('x', 121)),
      jsonb_build_object('homePort', repeat('x', 81)), jsonb_build_object('watersOther', repeat('x', 201)),
      jsonb_build_object('speciesOther', repeat('x', 121)), jsonb_build_object('legalName', 'two' || chr(10) || 'lines')] LOOP
    IF rmg_private.valid_guide_amenities_v1(bad) THEN RAISE EXCEPTION 'invalid payload accepted: %', left(bad::text, 200) USING ERRCODE = 'XX999'; END IF;
  END LOOP;
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('website', 'https://example.com/' || repeat('a', 180),
      'businessName', repeat('x', 120), 'homePort', repeat('x', 80), 'watersOther', repeat('x', 200), 'speciesOther', repeat('x', 120),
      'yearsGuiding', 1)) THEN RAISE EXCEPTION 'valid limits rejected' USING ERRCODE = 'XX999'; END IF;
  -- The largest possible intake (every list full, every text at its limit) fits the size ceiling.
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('note', repeat('x', 280), 'watersOther', repeat('y', 200), 'waters', to_jsonb(water_ids[157:196]),
        'speciesOther', repeat('z', 120), 'businessName', repeat('b', 120), 'legalName', repeat('l', 120), 'gearBrands', repeat('g', 120),
        'licenseWhere', repeat('w', 120), 'homePort', repeat('h', 80), 'languagesOther', repeat('o', 60),
        'website', 'https://example.com/' || repeat('a', 180)) || jsonb_build_object('species', to_jsonb(ARRAY['Salmon','Chinook Salmon','Coho Salmon','Sockeye Salmon','Pink Salmon','Chum Salmon','Steelhead','Trout','Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout','Brook trout','Lake trout','Bull trout','Kokanee','Whitefish','Burbot','American shad','Sturgeon','White sturgeon','Walleye','Panfish','Perch','Yellow perch','Crappie','Bluegill','Catfish','Channel catfish','Carp','Bass','Smallmouth bass','Largemouth bass','Spotted bass','Striped bass','Hybrid striped bass','Tiger muskie','Tuna','Halibut','Sablefish (black cod)','Rockfish','Lingcod','Cabezon','Greenling','Kelp greenling','Pacific cod','Flounder','Starry flounder','Sole','Surfperch','Redtail surfperch','Squid','Crabbing','Dungeness crab','Shrimping','Spot shrimp','Clamming']),
        'methods', to_jsonb(ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging','deep-dropping','bottom-fishing','dory-fishing','mooching','casting-lures','live-bait-fishing','float-fishing','drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing','swinging-flies']))) THEN
    RAISE EXCEPTION 'largest intake rejected' USING ERRCODE = 'XX999'; END IF;
  -- Every stored row still validates.
  IF EXISTS (SELECT 1 FROM rmg_private.guide_amenities_v1 a WHERE NOT rmg_private.valid_guide_amenities_v1(a.payload)) THEN
    RAISE EXCEPTION 'stored payload no longer valid' USING ERRCODE = 'XX999'; END IF;

  -- 2. End to end through 28's RPCs: a pending claimant saves the intake; private until approved; then public.
  SELECT mm.guide_id, mm.source_id INTO gid, src FROM rmg_private.guide_identity_map mm JOIN public.guides g ON g.id = mm.guide_id
    WHERE mm.jurisdiction = 'OR' AND g.listing_status = 'published'
      AND rmg_private.claim_listing_guide_v1('OR', mm.source_id) = mm.guide_id
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = mm.guide_id)
    ORDER BY mm.source_id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published Oregon listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun32-owner@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'pending') RETURNING id INTO claim;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, intake);
  IF (s->>'revision')::int <> 1 OR s->'amenities' <> intake OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'intake save wrong: %', s USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r2, 1, '{"website":"http://insecure.example"}');
    RAISE EXCEPTION 'http website accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p <> '{"amenities":null}'::jsonb THEN RAISE EXCEPTION 'pending intake published: %', p USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  UPDATE public.guide_claims SET status = 'approved' WHERE id = claim;
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p->'amenities' <> intake THEN RAISE EXCEPTION 'approved intake not published: %', p USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  IF has_function_privilege('authenticated', 'rmg_private.valid_guide_amenities_v1(jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'rmg_private.valid_guide_amenities_v1(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'validator grants wrong' USING ERRCODE = 'XX999'; END IF;
  IF NOT ('search_path=""' = ANY(coalesce((SELECT proconfig FROM pg_proc WHERE oid = 'rmg_private.valid_guide_amenities_v1(jsonb)'::regprocedure), '{}'))
    OR 'search_path=' = ANY(coalesce((SELECT proconfig FROM pg_proc WHERE oid = 'rmg_private.valid_guide_amenities_v1(jsonb)'::regprocedure), '{}'))) THEN
    RAISE EXCEPTION 'validator search_path not empty' USING ERRCODE = 'XX999'; END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 32 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
