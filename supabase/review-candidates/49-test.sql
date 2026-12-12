-- Dry run for migration 49 (admin Pulse: site visits + new since your last visit). Run as ONE batch on the hosted
-- database. It opens a transaction, installs 49-admin-pulse.sql, runs the assertions, and always ends with ERROR XX999.
-- Success is exactly: "DRY RUN OK: migration 49 assertions passed (rolled back)". Nothing persists (tables, functions,
-- throwaway users, admin row and claim are all rolled back).
-- Generated: this header + BEGIN + 49-admin-pulse.sql + assertions.
BEGIN;
-- Migration 49: admin Pulse bar (site visits + "new since your last visit"). Apply in ONE transaction.
-- A. rmg_private.site_visits_daily(day, visits, pageviews): first-party daily counters. No IP, no user agent, no path,
--    no user id, no cookie value is ever stored: one row per Pacific calendar day holding two integers.
--    rmg_private.site_visits_meta_v1: the day counting started (shown on /admin as "counting since").
-- B. public.rmg_site_visit_add_v1(p_visits, p_pageviews): SECURITY DEFINER, search_path ''. Callable by service_role
--    ONLY (the server's /api/visit route, same pattern as guide_finder_add). Caps every call at 1 visit and 50 page
--    views, and a day at 5,000,000 of each, so a single request can never move the counts by more than that.
-- C. rmg_private.admin_last_seen_v1(user_id, seen_at, previous_seen_at): one row per site admin, so "new since your
--    last visit" works across devices. A visit opens a new "session" only when the last one is 30+ minutes old;
--    reloads inside 30 minutes keep showing the same "new" items.
-- D. public.rmg_admin_pulse_v1(p_mark_seen boolean): site-admin-only (public.is_site_admin(), else 42501), granted to
--    authenticated only. Returns pending counts per queue with how many arrived since the previous visit, published
--    reviews (total + last 7 days) and the daily visit series for the last 60 days.
-- Requires: public.is_site_admin(), the claim/review/flag/revision tables, migrations for suggestions (listing
-- suggestions), trip proposals, photo reports and website requests (all live since release 31).

DO $pre$
BEGIN
  IF to_regprocedure('public.is_site_admin()') IS NULL
    OR to_regclass('public.guide_claims') IS NULL OR to_regclass('public.reviews') IS NULL
    OR to_regclass('public.review_flags') IS NULL OR to_regclass('rmg_private.review_revisions') IS NULL
    OR to_regclass('rmg_private.listing_suggestions_v1') IS NULL OR to_regclass('rmg_private.guide_offerings_proposals_v1') IS NULL
    OR to_regclass('rmg_private.guide_photo_reports_v1') IS NULL OR to_regclass('rmg_private.website_requests_v1') IS NULL THEN
    RAISE EXCEPTION '49: a required table or public.is_site_admin() is missing' USING ERRCODE = 'P5049';
  END IF;
END $pre$;

-- A. Counters.
CREATE TABLE rmg_private.site_visits_daily (
  day date PRIMARY KEY,
  visits integer NOT NULL DEFAULT 0 CHECK (visits >= 0),
  pageviews integer NOT NULL DEFAULT 0 CHECK (pageviews >= 0)
);
COMMENT ON TABLE rmg_private.site_visits_daily IS
  'First-party daily visit counters (Pacific day). Never store IP, user agent, path, cookie or user id here.';
ALTER TABLE rmg_private.site_visits_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.site_visits_daily FROM PUBLIC, anon, authenticated;

CREATE TABLE rmg_private.site_visits_meta_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  counting_since date NOT NULL
);
ALTER TABLE rmg_private.site_visits_meta_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.site_visits_meta_v1 FROM PUBLIC, anon, authenticated;
INSERT INTO rmg_private.site_visits_meta_v1(singleton, counting_since)
  VALUES (true, (now() AT TIME ZONE 'America/Los_Angeles')::date);

-- B. Increment (server only).
CREATE FUNCTION public.rmg_site_visit_add_v1(p_visits integer, p_pageviews integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE v integer := least(greatest(coalesce(p_visits, 0), 0), 1);
  pv integer := least(greatest(coalesce(p_pageviews, 0), 0), 50);
  d date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
BEGIN
  IF v = 0 AND pv = 0 THEN RETURN; END IF;
  INSERT INTO rmg_private.site_visits_daily AS s (day, visits, pageviews) VALUES (d, v, pv)
  ON CONFLICT (day) DO UPDATE SET
    visits = least(s.visits + EXCLUDED.visits, 5000000),
    pageviews = least(s.pageviews + EXCLUDED.pageviews, 5000000);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_site_visit_add_v1(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_site_visit_add_v1(integer, integer) TO service_role;

-- C. Last seen, per admin.
CREATE TABLE rmg_private.admin_last_seen_v1 (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  seen_at timestamptz NOT NULL,
  previous_seen_at timestamptz
);
ALTER TABLE rmg_private.admin_last_seen_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.admin_last_seen_v1 FROM PUBLIC, anon, authenticated;

-- D. The Pulse read (site admins only).
CREATE FUNCTION public.rmg_admin_pulse_v1(p_mark_seen boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE me uuid := auth.uid();
  now_ts timestamptz := clock_timestamp();
  today date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  row_seen rmg_private.admin_last_seen_v1%ROWTYPE;
  since timestamptz;
  queues jsonb; series jsonb; rev jsonb; started date;
BEGIN
  IF me IS NULL OR NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row_seen FROM rmg_private.admin_last_seen_v1 WHERE user_id = me;
  IF NOT FOUND THEN
    since := NULL;
    IF coalesce(p_mark_seen, true) THEN
      INSERT INTO rmg_private.admin_last_seen_v1(user_id, seen_at, previous_seen_at) VALUES (me, now_ts, NULL);
    END IF;
  ELSIF row_seen.seen_at <= now_ts - interval '30 minutes' THEN
    -- A new visit: everything after the last visit's start is "new".
    since := row_seen.seen_at;
    IF coalesce(p_mark_seen, true) THEN
      UPDATE rmg_private.admin_last_seen_v1 SET previous_seen_at = seen_at, seen_at = now_ts WHERE user_id = me;
    END IF;
  ELSE
    -- Same visit (a reload within 30 minutes): keep the same baseline.
    since := row_seen.previous_seen_at;
  END IF;

  SELECT jsonb_object_agg(q, jsonb_build_object('pending', pending, 'new', fresh)) INTO queues FROM (
    SELECT 'claim' q, count(*) pending, count(*) FILTER (WHERE since IS NOT NULL AND created_at > since) fresh
      FROM public.guide_claims WHERE status = 'pending'
    UNION ALL SELECT 'review', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM public.reviews WHERE status = 'pending'
    UNION ALL SELECT 'revision', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM rmg_private.review_revisions WHERE status = 'pending'
    UNION ALL SELECT 'report', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM public.review_flags WHERE status = 'pending'
    UNION ALL SELECT 'suggestions', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM rmg_private.listing_suggestions_v1 WHERE status = 'pending'
    UNION ALL SELECT 'trips', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM rmg_private.guide_offerings_proposals_v1 WHERE status = 'pending'
    UNION ALL SELECT 'photos', count(*), count(*) FILTER (WHERE since IS NOT NULL AND reported_at > since)
      FROM rmg_private.guide_photo_reports_v1 WHERE dismissed_at IS NULL
    UNION ALL SELECT 'websites', count(*), count(*) FILTER (WHERE since IS NOT NULL AND created_at > since)
      FROM rmg_private.website_requests_v1 WHERE status = 'new'
  ) t;

  SELECT jsonb_build_object('published', count(*),
      'week', count(*) FILTER (WHERE published_at > now_ts - interval '7 days'),
      'new', count(*) FILTER (WHERE since IS NOT NULL AND published_at > since))
    INTO rev FROM public.reviews WHERE status = 'published';

  SELECT coalesce(jsonb_agg(jsonb_build_array(to_char(day, 'YYYY-MM-DD'), visits, pageviews) ORDER BY day), '[]'::jsonb)
    INTO series FROM rmg_private.site_visits_daily WHERE day > today - 60 AND day <= today;
  SELECT counting_since INTO started FROM rmg_private.site_visits_meta_v1 WHERE singleton;

  RETURN jsonb_build_object(
    'today', to_char(today, 'YYYY-MM-DD'),
    'since', since,
    'queues', coalesce(queues, '{}'::jsonb),
    'reviews', rev,
    'visits', series,
    'countingSince', to_char(started, 'YYYY-MM-DD'));
END $f$;
REVOKE ALL ON FUNCTION public.rmg_admin_pulse_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_admin_pulse_v1(boolean) TO authenticated;
DO $t$
DECLARE u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid(); gid uuid; claim uuid;
  p jsonb; v jsonb; base_claims int; today date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  addf CONSTANT text := 'public.rmg_site_visit_add_v1(integer,integer)';
  pulse CONSTANT text := 'public.rmg_admin_pulse_v1(boolean)';
  seen rmg_private.admin_last_seen_v1%ROWTYPE; vd rmg_private.site_visits_daily%ROWTYPE;
BEGIN
  -- 0. Shape, grants, search_path. anon/authenticated can never increment; only authenticated (admins, checked inside) can read.
  IF to_regprocedure(addf) IS NULL OR to_regprocedure(pulse) IS NULL THEN RAISE EXCEPTION 'functions missing' USING ERRCODE = 'XX999'; END IF;
  IF has_function_privilege('anon', addf, 'EXECUTE') OR has_function_privilege('authenticated', addf, 'EXECUTE')
    OR NOT has_function_privilege('service_role', addf, 'EXECUTE')
    OR has_function_privilege('anon', pulse, 'EXECUTE') OR NOT has_function_privilege('authenticated', pulse, 'EXECUTE') THEN
    RAISE EXCEPTION 'function grants wrong' USING ERRCODE = 'XX999'; END IF;
  IF has_table_privilege('anon', 'rmg_private.site_visits_daily', 'SELECT') OR has_table_privilege('authenticated', 'rmg_private.site_visits_daily', 'SELECT')
    OR has_table_privilege('anon', 'rmg_private.site_visits_daily', 'INSERT') OR has_table_privilege('anon', 'rmg_private.admin_last_seen_v1', 'SELECT')
    OR has_table_privilege('authenticated', 'rmg_private.admin_last_seen_v1', 'SELECT') THEN
    RAISE EXCEPTION 'table grants wrong (anon/authenticated must not read visits or last-seen)' USING ERRCODE = 'XX999'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN (to_regprocedure(addf), to_regprocedure(pulse))
    AND NOT (p.prosecdef AND coalesce(p.proconfig, '{}') && ARRAY['search_path=""', 'search_path='])) THEN
    RAISE EXCEPTION 'functions must be SECURITY DEFINER with an empty search_path' USING ERRCODE = 'XX999'; END IF;
  IF (SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns
      WHERE table_schema = 'rmg_private' AND table_name = 'site_visits_daily') <> ARRAY['day', 'pageviews', 'visits'] THEN
    RAISE EXCEPTION 'site_visits_daily must hold only day, visits, pageviews (no IP/UA/user columns)' USING ERRCODE = 'XX999'; END IF;
  IF (SELECT counting_since FROM rmg_private.site_visits_meta_v1) <> today THEN RAISE EXCEPTION 'counting_since wrong' USING ERRCODE = 'XX999'; END IF;

  -- 1. anon cannot increment or read.
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.rmg_site_visit_add_v1(1, 1); RAISE EXCEPTION 'anon incremented visits' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_admin_pulse_v1(false); RAISE EXCEPTION 'anon read the pulse' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM rmg_private.site_visits_daily; RAISE EXCEPTION 'anon read site_visits_daily' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 2. service_role increments, capped per call (1 visit, 50 page views); zero/negative calls change nothing.
  SET LOCAL ROLE service_role;
  PERFORM public.rmg_site_visit_add_v1(1, 1);
  PERFORM public.rmg_site_visit_add_v1(9, 900);
  PERFORM public.rmg_site_visit_add_v1(0, 0);
  PERFORM public.rmg_site_visit_add_v1(-5, -5);
  PERFORM public.rmg_site_visit_add_v1(NULL, NULL);
  PERFORM public.rmg_site_visit_add_v1(0, 3);
  RESET ROLE;
  SELECT * INTO vd FROM rmg_private.site_visits_daily WHERE day = today;
  IF vd.visits <> 2 OR vd.pageviews <> 54 OR (SELECT count(*) FROM rmg_private.site_visits_daily) <> 1 THEN
    RAISE EXCEPTION 'increments wrong: % %', vd.visits, vd.pageviews USING ERRCODE = 'XX999'; END IF;

  -- Setup: claimant u1, admin u2, ordinary signed-in user u3.
  SELECT g.id INTO gid FROM public.guides g WHERE g.listing_status = 'published'
    AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = g.id) ORDER BY g.id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun49-claimant@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun49-admin@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun49-user@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.site_admins(user_id) VALUES (u2);
  SELECT count(*) INTO base_claims FROM public.guide_claims WHERE status = 'pending';

  -- 3. A signed-in non-admin is refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_admin_pulse_v1(true); RAISE EXCEPTION 'non-admin read the pulse' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_site_visit_add_v1(1, 1); RAISE EXCEPTION 'authenticated incremented visits' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 4. First admin visit: no baseline, nothing "new", a last-seen row is created.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  p := public.rmg_admin_pulse_v1(true);
  RESET ROLE;
  IF p->'since' <> 'null'::jsonb OR (SELECT count(*) FROM jsonb_object_keys(p->'queues')) <> 8
    OR (p->'queues'->'claim'->>'pending')::int <> base_claims OR (p->'queues'->'claim'->>'new')::int <> 0
    OR (p->'reviews'->>'published')::int <> (SELECT count(*) FROM public.reviews WHERE status = 'published')
    OR p->>'countingSince' <> to_char(today, 'YYYY-MM-DD') OR p->>'today' <> to_char(today, 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'first pulse wrong: %', p USING ERRCODE = 'XX999'; END IF;
  v := p->'visits';
  IF jsonb_array_length(v) <> 1 OR v->0->>0 <> to_char(today, 'YYYY-MM-DD') OR (v->0->>1)::int <> 2 OR (v->0->>2)::int <> 54 THEN
    RAISE EXCEPTION 'visit series wrong: %', v USING ERRCODE = 'XX999'; END IF;
  SELECT * INTO seen FROM rmg_private.admin_last_seen_v1 WHERE user_id = u2;
  IF seen.seen_at IS NULL OR seen.previous_seen_at IS NOT NULL THEN RAISE EXCEPTION 'last-seen row not created' USING ERRCODE = 'XX999'; END IF;

  -- 5. Two hours later a claim arrives; the next visit shows it as new and moves the baseline.
  UPDATE rmg_private.admin_last_seen_v1 SET seen_at = now() - interval '2 hours' WHERE user_id = u2;
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'pending') RETURNING id INTO claim;
  INSERT INTO public.claim_evidence(claim_id, claimant_name, public_evidence) VALUES (claim, 'Dry Run', 'Dry run evidence.');
  SET LOCAL ROLE authenticated;
  p := public.rmg_admin_pulse_v1(true);
  RESET ROLE;
  IF (p->'queues'->'claim'->>'pending')::int <> base_claims + 1 OR (p->'queues'->'claim'->>'new')::int <> 1 OR p->'since' = 'null'::jsonb THEN
    RAISE EXCEPTION 'new-since wrong after a new visit: %', p->'queues'->'claim' USING ERRCODE = 'XX999'; END IF;
  SELECT * INTO seen FROM rmg_private.admin_last_seen_v1 WHERE user_id = u2;
  IF seen.previous_seen_at <> now() - interval '2 hours' OR seen.seen_at <= now() - interval '1 minute' THEN
    RAISE EXCEPTION 'baseline not moved' USING ERRCODE = 'XX999'; END IF;

  -- 6. A reload within 30 minutes keeps the same baseline (the claim is still "new"); p_mark_seen=false changes nothing.
  SET LOCAL ROLE authenticated;
  p := public.rmg_admin_pulse_v1(true);
  RESET ROLE;
  IF (p->'queues'->'claim'->>'new')::int <> 1 THEN RAISE EXCEPTION 'reload lost the new items: %', p USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.admin_last_seen_v1 SET seen_at = clock_timestamp() + interval '1 hour', previous_seen_at = now() - interval '3 hours' WHERE user_id = u2;
  SELECT * INTO seen FROM rmg_private.admin_last_seen_v1 WHERE user_id = u2;
  SET LOCAL ROLE authenticated;
  p := public.rmg_admin_pulse_v1(false);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM rmg_private.admin_last_seen_v1 WHERE user_id = u2 AND seen_at = seen.seen_at AND previous_seen_at = seen.previous_seen_at) THEN
    RAISE EXCEPTION 'p_mark_seen=false changed the row' USING ERRCODE = 'XX999'; END IF;

  -- 7. A later visit after the claim has been seen: nothing new.
  UPDATE rmg_private.admin_last_seen_v1 SET seen_at = clock_timestamp() - interval '31 minutes', previous_seen_at = NULL WHERE user_id = u2;
  UPDATE public.guide_claims SET created_at = clock_timestamp() - interval '40 minutes' WHERE id = claim;
  SET LOCAL ROLE authenticated;
  p := public.rmg_admin_pulse_v1(true);
  RESET ROLE;
  IF (p->'queues'->'claim'->>'new')::int <> 0 OR (p->'queues'->'claim'->>'pending')::int <> base_claims + 1 THEN
    RAISE EXCEPTION 'seen claim still counted as new: %', p->'queues'->'claim' USING ERRCODE = 'XX999'; END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 49 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
