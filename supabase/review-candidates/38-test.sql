-- Dry run for migration 38 (claim evidence optional). Run as ONE batch on the hosted database (SQL editor or
-- psql -f). It opens a transaction, installs 38-claim-evidence-optional.sql, runs the assertions, and always ends
-- with ERROR XX999. Success is exactly:
--   "DRY RUN OK: migration 38 assertions passed (rolled back)"
-- Any other XX999 message names the failed check; any other error code is an install problem.
-- Nothing persists either way (synthetic users, claims and the patched functions are all rolled back).
-- Generated: this header + BEGIN + prerequisite check + 38-claim-evidence-optional.sql + assertions + ROLLBACK.
BEGIN;
DO $pre$
BEGIN
  IF to_regclass('public.guide_claims') IS NULL OR to_regclass('public.claim_evidence') IS NULL
    OR to_regclass('rmg_private.guide_identity_map') IS NULL OR to_regclass('public.site_admins') IS NULL
    OR to_regprocedure('public.rmg_submit_claim_v1(text,text,text,text,text)') IS NULL
    OR to_regprocedure('public.rmg_decide_claim_v1(uuid,boolean,text)') IS NULL THEN
    RAISE EXCEPTION '38: claim foundation (claim_evidence, rmg_submit_claim_v1, rmg_decide_claim_v1) required' USING ERRCODE = 'XX999';
  END IF;
  IF position('NOT BETWEEN 20 AND 1200' IN pg_get_functiondef('public.rmg_submit_claim_v1(text,text,text,text,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '38: migration 38 is already installed' USING ERRCODE = 'XX999';
  END IF;
END $pre$;
-- Migration 38: claim evidence is optional (claim website upsell, patch 38).
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires the live claim foundation: public.claim_evidence, public.rmg_submit_claim_v1 (Oregon / national /
-- Washington, wa-listed-claims-v1) and public.rmg_decide_claim_v1 (with migration 31's one-click approval).
--
-- Sam approves every claim by hand in one click, so a minimum evidence length only adds friction: guides typed
-- filler ("yo its me I am fishug here") to pass it. The claim form now asks "Do you have a website?" and an optional
-- "Anything else that shows it's you"; the app stores both in the existing public_evidence text (first line
-- "Website: <url>" / "Website: none — wants one built" / "Website: none", then the note), which may now be empty.
--
-- Changed (exact text replacement of the LIVE function bodies; each old text must match exactly once or nothing
-- is applied):
--   rmg_submit_claim_v1  evidence 20..1200 characters  ->  0..1200 (empty allowed; NULL stored as '').
--   rmg_decide_claim_v1  approval no longer needs 20 characters of evidence; the claim_evidence row must still exist.
--   claim_evidence       CHECK length 8..1200          ->  length <= 1200.
-- Unchanged: name 2..120, business <= 160, evidence <= 1200, sign-in and confirmed-email actor check, the
-- 3-claims-per-24-hours limit, one claim per account per listing, no claim once a listing has an approved owner,
-- admin-only decisions, the 500-character note limit, the claimant-review conflict check, and the Washington rules:
-- the application must bind the current verified listing version, and approval still requires independent applicant
-- verification (wa_current_claim_application_v1.verified_at). Those Washington checks are not evidence-length rules
-- and are kept byte-for-byte.

ALTER TABLE public.claim_evidence DROP CONSTRAINT claim_evidence_public_evidence_check;
ALTER TABLE public.claim_evidence ADD CONSTRAINT claim_evidence_public_evidence_check CHECK (length(public_evidence) <= 1200);

DO $optional$
DECLARE def text; hits int; e record; fn regprocedure;
BEGIN
  FOR fn IN SELECT unnest(ARRAY['public.rmg_submit_claim_v1(text,text,text,text,text)'::regprocedure,
                                'public.rmg_decide_claim_v1(uuid,boolean,text)'::regprocedure]) LOOP
    def := pg_catalog.pg_get_functiondef(fn);
    FOR e IN SELECT * FROM (VALUES
      ('public.rmg_submit_claim_v1(text,text,text,text,text)',
       $old$OR length(btrim(coalesce(p_evidence,''))) NOT BETWEEN 20 AND 1200 THEN$old$,
       $new$OR length(btrim(coalesce(p_evidence,''))) > 1200 THEN$new$),
      ('public.rmg_submit_claim_v1(text,text,text,text,text)',
       $old$VALUES (cid,btrim(p_name),btrim(coalesce(p_business,'')),btrim(p_evidence));$old$,
       $new$VALUES (cid,btrim(p_name),btrim(coalesce(p_business,'')),btrim(coalesce(p_evidence,'')));$new$),
      ('public.rmg_decide_claim_v1(uuid,boolean,text)',
       $old$SELECT 1 FROM public.claim_evidence e WHERE e.claim_id=p_id AND length(btrim(e.public_evidence))>=20) THEN$old$,
       $new$SELECT 1 FROM public.claim_evidence e WHERE e.claim_id=p_id) THEN$new$)
    ) AS t(target, old_text, new_text) WHERE t.target::regprocedure = fn LOOP
      hits := (length(def) - length(replace(def, e.old_text, ''))) / length(e.old_text);
      IF hits <> 1 THEN
        RAISE EXCEPTION 'migration 38: expected 1 match in % for %, found %', fn, e.old_text, hits USING ERRCODE = 'P0001';
      END IF;
      def := replace(def, e.old_text, e.new_text);
    END LOOP;
    EXECUTE def;
  END LOOP;
END $optional$;

NOTIFY pgrst, 'reload schema';

DO $t$
DECLARE
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid(); admin uuid := gen_random_uuid();
  gid uuid; gid2 uuid; gid3 uuid; src text; src2 text; src3 text; v jsonb; c1 uuid; c2 uuid; sdef text; ddef text; ev text;
BEGIN
  sdef := pg_get_functiondef('public.rmg_submit_claim_v1(text,text,text,text,text)'::regprocedure);
  ddef := pg_get_functiondef('public.rmg_decide_claim_v1(uuid,boolean,text)'::regprocedure);
  IF position('BETWEEN 20 AND 1200' IN sdef) > 0 OR position('> 1200 THEN' IN sdef) = 0 OR position('>=20' IN ddef) > 0
    OR position('SECURITY DEFINER' IN sdef) = 0 OR position('SECURITY DEFINER' IN ddef) = 0
    OR position('Independent applicant verification required' IN ddef) = 0 OR position('Claim limit reached' IN sdef) = 0
    OR position('Approved by site admin' IN ddef) = 0 THEN
    RAISE EXCEPTION 'function patch not applied as expected' USING ERRCODE = 'XX999';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'claim_evidence_public_evidence_check'
      AND conrelid = 'public.claim_evidence'::regclass) <> 'CHECK ((length(public_evidence) <= 1200))' THEN
    RAISE EXCEPTION 'evidence constraint not relaxed' USING ERRCODE = 'XX999';
  END IF;

  -- Three unclaimed published Oregon listings and synthetic confirmed users (all rolled back).
  SELECT m.guide_id, m.source_id INTO gid, src FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND g.listing_status = 'published'
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 1;
  SELECT m.guide_id, m.source_id INTO gid2, src2 FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND g.listing_status = 'published' AND m.guide_id <> gid
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 1;
  SELECT m.guide_id, m.source_id INTO gid3, src3 FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND g.listing_status = 'published' AND m.guide_id NOT IN (gid, gid2)
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 1;
  IF gid IS NULL OR gid2 IS NULL OR gid3 IS NULL THEN RAISE EXCEPTION 'setup: need three unclaimed published Oregon listings' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun38-a@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun38-b@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun38-c@example.invalid', now(), 'authenticated', 'authenticated'),
    (admin, 'dryrun38-admin@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.site_admins(user_id) VALUES (admin);

  -- 1. An Oregon claim with empty evidence is accepted through the real RPC and stored as ''.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.rmg_submit_claim_v1('OR', src, 'Dry Run Guide', '', '');
  RESET ROLE;
  c1 := (v->>'id')::uuid;
  SELECT public_evidence INTO ev FROM public.claim_evidence WHERE claim_id = c1;
  IF v->>'status' <> 'pending' OR (v->>'existing')::boolean OR ev IS DISTINCT FROM '' THEN
    RAISE EXCEPTION 'empty-evidence claim not stored: % / %', v, ev USING ERRCODE = 'XX999';
  END IF;
  -- NULL evidence is also accepted (stored as ''); a website line and note are stored as written.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.rmg_submit_claim_v1('OR', src2, 'Dry Run Two', 'Dry Run Charters', NULL);
  RESET ROLE;
  IF (SELECT public_evidence FROM public.claim_evidence WHERE claim_id = (v->>'id')::uuid) IS DISTINCT FROM '' THEN
    RAISE EXCEPTION 'NULL evidence not stored as empty' USING ERRCODE = 'XX999';
  END IF;

  -- 2. Over-max evidence, a short name and an over-long business are still refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rmg_submit_claim_v1('OR', src3, 'Dry Run Three', '', repeat('x', 1201));
    RAISE EXCEPTION 'over-max evidence accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.rmg_submit_claim_v1('OR', src3, 'D', '', '');
    RAISE EXCEPTION 'one-character name accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.rmg_submit_claim_v1('OR', src3, 'Dry Run Three', repeat('b', 161), '');
    RAISE EXCEPTION 'over-long business accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  v := public.rmg_submit_claim_v1('OR', src3, 'Dry Run Three', '', E'Website: https://dryrun38.example.com\n\nFacebook: Dry Run Guide');
  RESET ROLE;
  c2 := (v->>'id')::uuid;
  IF (SELECT public_evidence FROM public.claim_evidence WHERE claim_id = c2) <> E'Website: https://dryrun38.example.com\n\nFacebook: Dry Run Guide' THEN
    RAISE EXCEPTION 'website evidence not stored as written' USING ERRCODE = 'XX999';
  END IF;
  -- The table itself still refuses over-max evidence.
  BEGIN
    UPDATE public.claim_evidence SET public_evidence = repeat('x', 1201) WHERE claim_id = c2;
    RAISE EXCEPTION 'table accepted over-max evidence' USING ERRCODE = 'XX999';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- 3. Unchanged: the same account re-submitting gets its pending claim back.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.rmg_submit_claim_v1('OR', src, 'Dry Run Guide', '', '');
  RESET ROLE;
  IF (v->>'id')::uuid <> c1 OR NOT (v->>'existing')::boolean THEN RAISE EXCEPTION 'pending claim not returned: %', v USING ERRCODE = 'XX999'; END IF;

  -- 4. One-click approval works for a claim with empty evidence.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.rmg_decide_claim_v1(c1, true, '');
  RESET ROLE;
  IF v->>'status' <> 'approved' OR (SELECT status FROM public.guide_claims WHERE id = c1) <> 'approved' THEN
    RAISE EXCEPTION 'empty-evidence approval failed: %', v USING ERRCODE = 'XX999';
  END IF;
  -- An approved listing still takes no new claim.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rmg_submit_claim_v1('OR', src, 'Dry Run Three', '', '');
    RAISE EXCEPTION 'claim accepted on an approved listing' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
  RESET ROLE;

  RAISE EXCEPTION 'DRY RUN OK: migration 38 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
