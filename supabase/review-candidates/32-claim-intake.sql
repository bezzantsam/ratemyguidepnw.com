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
