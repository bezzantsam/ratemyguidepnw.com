-- Backfill (patch 32, NOT applied): firsthand claim-intake facts for Chris Nordling's claim on Oregon listing OG.0000410
-- (public.guides slug og-0000410), stored as his claim's rmg_private.guide_amenities_v1 payload, as if he had answered the
-- intake himself. Sources: his claim evidence (website https://www.catchsomefish.net) and his own published words on that website
-- (home town Milwaukie, OR; waters; Chinook salmon and summer/winter steelhead; an 18 ft Clackamax drift boat and a sled/jet boat;
-- parties up to 6; guiding since 2002 = 24 years; half- and full-day trips). Captain-supplied, so acceptable as firsthand.
-- Waters in the catalog: Columbia River, Buoy 10, Willamette, Clackamas, North Santiam, Sandy, Tillamook Bay, Nehalem Bay;
-- South Santiam is not in the catalog and goes in watersOther. One boatType is stored (Drift boat); the sled is in tripStyles.
-- Rules: requires migrations 28 and 32; aborts (P0002) unless exactly one pending/approved claim by Chris Nordling exists on the
-- listing; MERGES with any payload he already saved (his own answers win; list answers are unioned, his order first);
-- idempotent (a second run changes nothing and does not bump the revision); updated_by = the claimant. Run once, as one batch.
BEGIN;
DO $b$
DECLARE gid uuid; cid uuid; actor uuid; n int; current_payload jsonb; merged jsonb; k text; v jsonb;
  facts CONSTANT jsonb := '{"website":"https://www.catchsomefish.net","homePort":"Milwaukie, OR","waters":["or-columbia-river","or-buoy-10","or-clackamas-river","or-nehalem-bay","or-north-santiam-river","or-sandy-river","or-willamette-river","or-tillamook-bay"],"watersOther":"South Santiam River","species":["Chinook Salmon","Steelhead"],"speciesOther":"Summer and winter steelhead","tripStyles":["drift-boat","sled"],"boatType":"Drift boat","boatLengthFt":18,"maxParty":6,"yearsGuiding":24,"tripLengths":["half-day","full-day"]}';
BEGIN
  IF to_regclass('rmg_private.guide_amenities_v1') IS NULL
    OR NOT rmg_private.valid_guide_amenities_v1('{"waters":["or-siletz-river"],"yearsGuiding":1}') THEN
    RAISE EXCEPTION 'backfill: apply migrations 28 and 32 first' USING ERRCODE = 'P5030';
  END IF;
  SELECT g.id INTO gid FROM public.guides g WHERE g.slug = 'og-0000410';
  IF gid IS NULL OR rmg_private.claim_listing_guide_v1('OR', 'OG.0000410') IS DISTINCT FROM gid THEN
    RAISE EXCEPTION 'backfill: listing OG.0000410 (og-0000410) not found or not claimable' USING ERRCODE = 'P0002';
  END IF;
  SELECT count(*), min(c.id::text)::uuid, min(c.claimant_id::text)::uuid INTO n, cid, actor
    FROM public.guide_claims c JOIN public.claim_evidence e ON e.claim_id = c.id
    WHERE c.guide_id = gid AND c.status IN ('pending','approved') AND e.claimant_name ILIKE '%Nordling%';
  IF n <> 1 THEN
    RAISE EXCEPTION 'backfill: expected exactly one pending/approved claim by Chris Nordling on OG.0000410, found %', n USING ERRCODE = 'P0002';
  END IF;
  SELECT a.payload INTO current_payload FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = cid FOR UPDATE;
  merged := COALESCE(current_payload, '{}'::jsonb);
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(facts) e LOOP
    IF NOT merged ? k THEN
      merged := merged || jsonb_build_object(k, v);
    ELSIF jsonb_typeof(v) = 'array' AND jsonb_typeof(merged -> k) = 'array' THEN
      merged := jsonb_set(merged, ARRAY[k], (merged -> k) || COALESCE((SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(v) WITH ORDINALITY t(x, o)
        WHERE NOT (merged -> k) @> jsonb_build_array(x)), '[]'::jsonb));
    END IF;  -- an existing scalar answer is his own and stays
  END LOOP;
  IF NOT rmg_private.valid_guide_amenities_v1(merged) THEN
    RAISE EXCEPTION 'backfill: merged payload invalid: %', merged USING ERRCODE = '22023';
  END IF;
  IF current_payload IS NULL THEN
    INSERT INTO rmg_private.guide_amenities_v1(claim_id, guide_id, jurisdiction, source_id, payload, revision, updated_by)
      VALUES (cid, gid, 'OR', 'OG.0000410', merged, 1, actor);
    RAISE NOTICE 'backfill: Chris Nordling payload inserted (revision 1)';
  ELSIF merged <> current_payload THEN
    UPDATE rmg_private.guide_amenities_v1 SET payload = merged, revision = revision + 1, updated_at = now(), updated_by = actor,
      guide_id = gid, jurisdiction = 'OR', source_id = 'OG.0000410'
      WHERE claim_id = cid;
    RAISE NOTICE 'backfill: Chris Nordling payload merged into the existing answers';
  ELSE
    RAISE NOTICE 'backfill: Chris Nordling payload already present; nothing changed';
  END IF;
END $b$;
COMMIT;
