-- Rollback for structured-guide-offerings-amenities-v1.sql. Review candidate: not applied anywhere.
--
-- What it does, in one transaction:
--  1. Refuses to run unless the structured offerings base objects exist and the installed
--     rmg_private.valid_guide_offerings_v1 body is one of the two bodies in this repository
--     (amenities candidate or base candidate). Any other body means the database has drifted
--     from the repository and "the previous validator" is not known: the script aborts.
--  2. Takes the offerings control row FOR UPDATE. Owner and moderator operations hold that row
--     FOR SHARE (lock_guide_offerings_v1), so admitted writes finish first and new ones wait
--     for COMMIT. The enabled flag is not changed.
--  3. Removes the amenityIds key from every trip in guide_offerings_drafts_v1 and in
--     guide_offerings_proposals_v1 rows whose status is not 'approved' (the schema's statuses
--     are pending, approved, rejected; so: pending and rejected). Approved proposals are left
--     untouched by default. No other key, row, revision or version changes.
--  4. Restores rmg_private.valid_guide_offerings_v1 to the text of
--     structured-guide-offerings-v1.sql (byte-identical body, pinned by
--     tests/backend-launch/structured-guide-offerings.test.mjs), drops the backfill helper
--     rmg_private.guide_offerings_with_amenities_v1(jsonb) and re-asserts the base revokes.
--  5. Verifies the result before COMMIT and aborts on any mismatch.
-- Idempotent: a second run updates no rows and leaves the same definitions.
--
-- Why approved proposals are left alone, and why that is safe with the unmodified validator:
--  * Approved proposals back live publications (guide_offerings_projection_v1 emits their
--    payload). Changing them changes public cards without a moderation decision.
--  * The restored base validator rejects amenityIds as an unknown trip key, but it is never
--    evaluated against an approved row. Its only callers in structured-guide-offerings-v1.sql
--    are owner_save on the submitted draft (line 174), owner_submit on the stored draft
--    (line 180) and moderator_decide on a proposal that is still pending (line 236, reached
--    only after the status check at line 227). Nothing updates the payload of a decided
--    proposal. So approved rows that keep amenityIds cannot make any later write fail, and
--    the validator text does not need to be changed to tolerate them.
--  * Readers tolerate the extra key: the SQL projection passes the payload through, and the
--    pre-amenities public parser (lib/public-captain-trips.ts parseTrip on main) reads named
--    keys only and ignores amenityIds. With the pre-amenities frontend the public cards simply
--    do not show amenities; the approved data stays as moderated.
--  * Drafts, pending and rejected proposals are not public. Drafts and pending proposals must
--    be stripped or the base validator rejects them at the next submit or approval.
--
-- Opt-in to also strip approved proposals (changes live published payloads; needs an explicit
-- decision). In the same session, before running this file:
--     SET rmg.amenities_rollback_strip_approved = 'on';
-- Accepted values are 'on' and 'off' (or unset). Any other value aborts. Without the opt-in the
-- script reports how many approved proposals still carry amenityIds in a NOTICE and commits.
-- RESET rmg.amenities_rollback_strip_approved afterwards.
--
-- Known limits, stated plainly:
--  * The restored validator is exact with respect to this repository. Which candidates are
--    applied to the hosted database cannot be determined from GitHub; step 1 is the guard.
--    A body pasted with different line endings or whitespace will fail the guard by design.
--  * Step 3 is destructive and cannot be undone by re-running the forward candidate (which
--    backfills empty selections only). Export the selections first (query A2) if they may be
--    wanted later. With the opt-in it also removes amenities from approved proposals, so
--    public cards lose the amenities line without a new moderation decision.
--  * The base validator rejects amenityIds as an unknown trip key. A frontend that still sends
--    amenityIds gets invalid_input on owner save after this runs. Revert the frontend in the
--    same window. See docs/trip-amenities-rollout.md.
--  * Do not wrap in an outer transaction that continues afterwards: this file issues its own
--    BEGIN and COMMIT. Run with psql -X -v ON_ERROR_STOP=1 -f <this file>.
--
-- Pre-check (read-only; run and keep the output):
--  A1. SELECT md5(p.prosrc) AS validator_md5,
--        to_regprocedure('rmg_private.guide_offerings_with_amenities_v1(jsonb)') IS NOT NULL AS helper_present,
--        (SELECT enabled FROM rmg_private.guide_offerings_control_v1 WHERE singleton) AS offerings_enabled
--      FROM pg_catalog.pg_proc p
--      WHERE p.oid=to_regprocedure('rmg_private.valid_guide_offerings_v1(jsonb,boolean)');
--      -- c9ecdefb95f38c3521e98fe76a7b867f = amenities candidate installed (rollback applies)
--      -- e14fc3fc9a13fdc5c5e76e51280821ad = base validator already in place (rollback only strips data)
--      -- anything else: stop, the script will abort
--  A2. SELECT s.kind,s.status,count(*) AS trips_with_key,
--        count(*) FILTER (WHERE s.trip->'amenityIds' NOT IN ('[]'::jsonb,'null'::jsonb)) AS trips_with_selection
--      FROM (SELECT 'draft' AS kind,NULL::text AS status,item.trip
--            FROM rmg_private.guide_offerings_drafts_v1 d,
--             jsonb_array_elements(CASE WHEN jsonb_typeof(d.payload->'offerings')='array' THEN d.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
--            UNION ALL
--            SELECT 'proposal',p.status,item.trip
--            FROM rmg_private.guide_offerings_proposals_v1 p,
--             jsonb_array_elements(CASE WHEN jsonb_typeof(p.payload->'offerings')='array' THEN p.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)) s
--      WHERE jsonb_typeof(s.trip)='object' AND s.trip ? 'amenityIds'
--      GROUP BY s.kind,s.status ORDER BY s.kind,s.status;
--      -- To keep the selections, export the same subquery with claim_id / proposal id,
--      -- trip->>'id' and trip->'amenityIds' before running the rollback.
--
-- Post-check (read-only):
--  B1. Query A1 again: validator_md5 = e14fc3fc9a13fdc5c5e76e51280821ad, helper_present = false, offerings_enabled unchanged.
--  B2. Query A2 again: only rows with kind 'proposal' and status 'approved' may remain
--      (zero rows if the opt-in was used).
--  B3. SELECT has_function_privilege(r,'rmg_private.valid_guide_offerings_v1(jsonb,boolean)','EXECUTE')
--      FROM unnest(ARRAY['anon','authenticated','service_role']) r;  -- all false

BEGIN;

DO $$
DECLARE installed text;
BEGIN
 IF COALESCE(current_setting('rmg.amenities_rollback_strip_approved',true),'') NOT IN ('','on','off')
 THEN RAISE EXCEPTION 'rmg.amenities_rollback_strip_approved must be on or off' USING ERRCODE='22023'; END IF;
 IF to_regclass('rmg_private.guide_offerings_control_v1') IS NULL
  OR to_regclass('rmg_private.guide_offerings_drafts_v1') IS NULL
  OR to_regclass('rmg_private.guide_offerings_proposals_v1') IS NULL
  OR to_regprocedure('rmg_private.offering_text_v1(jsonb,integer)') IS NULL
  OR to_regprocedure('rmg_private.offering_choices_v1(jsonb,text[],integer,integer)') IS NULL
  OR to_regprocedure('rmg_private.valid_guide_offerings_v1(jsonb,boolean)') IS NULL
 THEN RAISE EXCEPTION 'Structured offerings base candidate required' USING ERRCODE='P5030'; END IF;
 SELECT md5(p.prosrc) INTO installed FROM pg_catalog.pg_proc p
  WHERE p.oid=to_regprocedure('rmg_private.valid_guide_offerings_v1(jsonb,boolean)');
 IF installed IS NULL OR installed NOT IN ('c9ecdefb95f38c3521e98fe76a7b867f','e14fc3fc9a13fdc5c5e76e51280821ad')
 THEN RAISE EXCEPTION 'Installed offerings validator % matches neither repository candidate; previous definition unknown',installed
  USING ERRCODE='P5030'; END IF;
 PERFORM 1 FROM rmg_private.guide_offerings_control_v1 WHERE singleton FOR UPDATE;
END $$;

UPDATE rmg_private.guide_offerings_drafts_v1 AS d
 SET payload=jsonb_set(d.payload,'{offerings}',(
  SELECT jsonb_agg(CASE WHEN jsonb_typeof(item.trip)='object'
    THEN item.trip - 'amenityIds'::text ELSE item.trip END ORDER BY item.ordinality)
  FROM jsonb_array_elements(d.payload->'offerings') WITH ORDINALITY AS item(trip,ordinality)),false)
 WHERE EXISTS (
   SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.payload->'offerings')='array'
    THEN d.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
   WHERE jsonb_typeof(item.trip)='object' AND item.trip ? 'amenityIds');

UPDATE rmg_private.guide_offerings_proposals_v1 AS p
 SET payload=jsonb_set(p.payload,'{offerings}',(
  SELECT jsonb_agg(CASE WHEN jsonb_typeof(item.trip)='object'
    THEN item.trip - 'amenityIds'::text ELSE item.trip END ORDER BY item.ordinality)
  FROM jsonb_array_elements(p.payload->'offerings') WITH ORDINALITY AS item(trip,ordinality)),false)
 WHERE EXISTS (
   SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.payload->'offerings')='array'
    THEN p.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
   WHERE jsonb_typeof(item.trip)='object' AND item.trip ? 'amenityIds')
  AND (p.status<>'approved' OR COALESCE(current_setting('rmg.amenities_rollback_strip_approved',true),'')='on');

-- Verbatim from structured-guide-offerings-v1.sql, with CREATE changed to CREATE OR REPLACE.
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
   OR NOT (trip ?& ARRAY['id','title','jurisdiction','waterway','launchArea','species','months','vesselId','bookingStyle','duration','methodIds','gearIds'])
   OR (trip-ARRAY['id','title','jurisdiction','waterway','launchArea','species','months','vesselId','bookingStyle','duration','methodIds','gearIds'])<>'{}'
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
   OR jsonb_typeof(trip->'months') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(trip->'months')>12 OR EXISTS (SELECT 1 FROM jsonb_array_elements(trip->'months') m
   WHERE jsonb_typeof(m)<>'number' OR (m#>>'{}') !~ '^([1-9]|1[012])$')
   OR (SELECT count(DISTINCT m) FROM jsonb_array_elements(trip->'months') m)<>jsonb_array_length(trip->'months')
   THEN RETURN false; END IF;
  trip_ids:=array_append(trip_ids,trip->>'id');
 END LOOP;
 RETURN true;
END $$;

DROP FUNCTION IF EXISTS rmg_private.guide_offerings_with_amenities_v1(jsonb);

REVOKE ALL ON FUNCTION rmg_private.valid_guide_offerings_v1(jsonb,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE approved_kept bigint;
BEGIN
 IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
   WHERE p.oid=to_regprocedure('rmg_private.valid_guide_offerings_v1(jsonb,boolean)'))
   IS DISTINCT FROM 'e14fc3fc9a13fdc5c5e76e51280821ad'
  OR to_regprocedure('rmg_private.guide_offerings_with_amenities_v1(jsonb)') IS NOT NULL
  OR EXISTS (SELECT 1 FROM rmg_private.guide_offerings_drafts_v1 d WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.payload->'offerings')='array'
     THEN d.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
    WHERE jsonb_typeof(item.trip)='object' AND item.trip ? 'amenityIds'))
  OR EXISTS (SELECT 1 FROM rmg_private.guide_offerings_proposals_v1 p WHERE (p.status<>'approved'
   OR COALESCE(current_setting('rmg.amenities_rollback_strip_approved',true),'')='on')
   AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.payload->'offerings')='array'
     THEN p.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
    WHERE jsonb_typeof(item.trip)='object' AND item.trip ? 'amenityIds'))
 THEN RAISE EXCEPTION 'Amenities rollback verification failed; nothing was changed' USING ERRCODE='P5030'; END IF;
 SELECT count(*) INTO approved_kept FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.status='approved' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.payload->'offerings')='array'
     THEN p.payload->'offerings' ELSE '[]'::jsonb END) AS item(trip)
    WHERE jsonb_typeof(item.trip)='object' AND item.trip ? 'amenityIds');
 RAISE NOTICE 'Amenities rollback: % approved proposal(s) still carry amenityIds and were left unchanged',approved_kept;
END $$;

COMMIT;
