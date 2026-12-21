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
