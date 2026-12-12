-- Dry run for migration 40 (claim alert diagnostics). Run as ONE batch on the hosted database (SQL editor or psql -f),
-- where migration 31 is already installed. It opens a transaction, installs 40-claim-alert-diagnostics.sql, runs the
-- assertions, and always ends with ERROR XX999. Success is exactly: "DRY RUN OK: migration 40 assertions passed (rolled back)".
-- Any other XX999 message names the failed check; any other error code is an install problem. Nothing persists either
-- way (the throwaway worker key, claim, users and admin row are all rolled back; no email is sent).
-- Generated: this header + BEGIN + 40-claim-alert-diagnostics.sql + assertions.
BEGIN;
-- Migration 40: claim alert diagnostics (extends migration 31). Apply in ONE transaction.
-- Why: the first real claim alert was left 'ready' after one attempt and nothing recorded why.
-- A. rmg_private.claim_alerts_v1 gains last_status (HTTP status of the latest attempt, when there was a response)
--    and last_error (<= 120 chars, /^[a-z0-9_:]+$/: Resend's error `name`, or 'timeout' / 'network' / 'bad_receipt' /
--    'unreadable_error' / 'not_attempted:<step>'). The CHECK makes it impossible to store a message body, a key or an
--    email address there.
-- B. rmg_finish_claim_alert_v1 gains two optional trailing parameters p_status, p_error (DEFAULT NULL). A 5-argument
--    call (the release 31 app) keeps working unchanged; an unrecognised status or reason is stored as NULL, never
--    rejected, so recording the outcome can never fail because of a diagnostic.
-- C. public.rmg_claim_alert_status_v1(uuid[]): site-admin-only read of the alert state for the admin claim cards.
-- Read the reason: SELECT claim_id, state, attempts, last_status, last_error, next_attempt FROM rmg_private.claim_alerts_v1;
-- Requires: migration 31.

DO $pre$
BEGIN
  IF to_regclass('rmg_private.claim_alerts_v1') IS NULL
    OR to_regprocedure('public.rmg_finish_claim_alert_v1(text,uuid,uuid,text,uuid)') IS NULL
    OR to_regprocedure('rmg_private.require_claim_alert_worker_v1(text)') IS NULL
    OR to_regprocedure('rmg_private.require_claim_actor_v1()') IS NULL
    OR to_regprocedure('public.is_site_admin()') IS NULL THEN
    RAISE EXCEPTION '40: apply migration 31 (claim alerts) first' USING ERRCODE = 'P5040';
  END IF;
END $pre$;

-- A. Diagnostics columns.
ALTER TABLE rmg_private.claim_alerts_v1
  ADD COLUMN last_status integer CONSTRAINT claim_alerts_v1_last_status CHECK (last_status IS NULL OR last_status BETWEEN 100 AND 599),
  ADD COLUMN last_error text CONSTRAINT claim_alerts_v1_last_error CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_:]{1,120}$');

-- B. Finish with an optional reason. Same rules as migration 31 for state, lease, backoff and the 23-hour clock.
DROP FUNCTION public.rmg_finish_claim_alert_v1(text, uuid, uuid, text, uuid);
CREATE FUNCTION public.rmg_finish_claim_alert_v1(p_worker_key text, p_claim uuid, p_lease uuid, p_outcome text, p_provider uuid,
  p_status integer DEFAULT NULL, p_error text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE st integer := CASE WHEN p_status BETWEEN 100 AND 599 THEN p_status END;
  er text := CASE WHEN p_error ~ '^[a-z0-9_:]{1,120}$' THEN p_error END;
BEGIN
  PERFORM rmg_private.require_claim_alert_worker_v1(p_worker_key);
  IF p_claim IS NULL OR p_lease IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('sent','retry','rejected')
    OR (p_outcome = 'sent') <> (p_provider IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE rmg_private.claim_alerts_v1 SET state = CASE WHEN p_outcome = 'sent' THEN 'sent' ELSE 'ready' END,
    lease = NULL, provider_id = p_provider,
    first_attempt = CASE WHEN p_outcome = 'rejected' AND fresh_attempt THEN NULL ELSE first_attempt END,
    next_attempt = clock_timestamp() + make_interval(mins => least(60, 2 ^ least(attempts, 5))::int),
    last_status = st,
    last_error = CASE WHEN p_outcome = 'sent' THEN NULL ELSE er END
  WHERE claim_id = p_claim AND lease = p_lease AND state = 'ready';
  RETURN FOUND;
END $f$;
REVOKE ALL ON FUNCTION public.rmg_finish_claim_alert_v1(text, uuid, uuid, text, uuid, integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
-- The worker uses the publishable key; only a caller holding the worker key passes require_claim_alert_worker_v1.
GRANT EXECUTE ON FUNCTION public.rmg_finish_claim_alert_v1(text, uuid, uuid, text, uuid, integer, text) TO anon;

-- C. Admin read for the claim cards (at most 100 claims per call). Claims with no alert row are absent.
CREATE FUNCTION public.rmg_claim_alert_status_v1(p_claims uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  PERFORM rmg_private.require_claim_actor_v1();
  IF public.is_site_admin() IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  IF p_claims IS NULL OR cardinality(p_claims) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid claims' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('claim', a.claim_id, 'state', a.state, 'attempts', a.attempts,
      'lastStatus', a.last_status, 'lastError', a.last_error, 'nextAttempt', a.next_attempt) ORDER BY a.claim_id)
    FROM rmg_private.claim_alerts_v1 a WHERE a.claim_id = ANY(p_claims)), '[]'::jsonb);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_claim_alert_status_v1(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_claim_alert_status_v1(uuid[]) TO authenticated;


-- ---- Assertions (all inside the transaction; nothing persists) ----
DO $t$
DECLARE wk text := repeat('e', 64); u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); gid uuid; claim uuid;
  j jsonb; s jsonb; ok boolean; r rmg_private.claim_alerts_v1%ROWTYPE;
  fin CONSTANT text := 'public.rmg_finish_claim_alert_v1(text,uuid,uuid,text,uuid,integer,text)';
  sta CONSTANT text := 'public.rmg_claim_alert_status_v1(uuid[])';
BEGIN
  -- 0. Shape, grants, search_path.
  IF to_regprocedure('public.rmg_finish_claim_alert_v1(text,uuid,uuid,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '5-argument finish still installed (ambiguous overload)' USING ERRCODE = 'XX999'; END IF;
  IF to_regprocedure(fin) IS NULL OR to_regprocedure(sta) IS NULL THEN RAISE EXCEPTION 'functions missing' USING ERRCODE = 'XX999'; END IF;
  IF NOT has_function_privilege('anon', fin, 'EXECUTE') OR has_function_privilege('authenticated', fin, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', sta, 'EXECUTE') OR has_function_privilege('anon', sta, 'EXECUTE') THEN
    RAISE EXCEPTION 'grants wrong' USING ERRCODE = 'XX999'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN (to_regprocedure(fin), to_regprocedure(sta))
    AND NOT (p.prosecdef AND coalesce(p.proconfig, '{}') && ARRAY['search_path=""', 'search_path='])) THEN
    RAISE EXCEPTION 'functions must be SECURITY DEFINER with an empty search_path' USING ERRCODE = 'XX999'; END IF;
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'rmg_private' AND table_name = 'claim_alerts_v1'
    AND column_name IN ('last_status', 'last_error') AND is_nullable = 'YES') <> 2 THEN
    RAISE EXCEPTION 'diagnostic columns missing' USING ERRCODE = 'XX999'; END IF;

  -- Setup: a throwaway worker key, a fresh pending claim (queued by migration 31's trigger), a site admin.
  INSERT INTO rmg_private.claim_alert_worker_v1(singleton, key_digest) VALUES (true, sha256(convert_to(wk, 'UTF8')))
    ON CONFLICT (singleton) DO UPDATE SET key_digest = EXCLUDED.key_digest;
  UPDATE rmg_private.claim_alert_control_v1 SET enabled = true;
  SELECT g.id INTO gid FROM public.guides g WHERE g.listing_status = 'published'
    AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = g.id) ORDER BY g.id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun40-claimant@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun40-admin@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'pending') RETURNING id INTO claim;
  INSERT INTO public.claim_evidence(claim_id, claimant_name, public_evidence) VALUES (claim, 'Dry Run', 'Dry run evidence.');
  IF NOT EXISTS (SELECT 1 FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim AND state = 'ready' AND last_status IS NULL AND last_error IS NULL) THEN
    RAISE EXCEPTION 'new claim not queued' USING ERRCODE = 'XX999'; END IF;

  -- 1. The release 31 app's 5-argument call still works and records no reason.
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  IF j->>'claim' IS DISTINCT FROM claim::text THEN RAISE EXCEPTION 'lease failed: %', j USING ERRCODE = 'XX999'; END IF;
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'retry', NULL);
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.state <> 'ready' OR r.lease IS NOT NULL OR r.attempts <> 1 OR r.last_status IS NOT NULL OR r.last_error IS NOT NULL
    OR r.first_attempt IS NULL THEN RAISE EXCEPTION '5-argument finish wrong' USING ERRCODE = 'XX999'; END IF;

  -- 2. A documented rejection: HTTP status + Resend name.
  UPDATE rmg_private.claim_alerts_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE claim_id = claim;
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'rejected', NULL, 401, 'validation_error');
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.state <> 'ready' OR r.last_status IS DISTINCT FROM 401 OR r.last_error IS DISTINCT FROM 'validation_error' OR r.attempts <> 2 THEN
    RAISE EXCEPTION 'rejection reason not recorded' USING ERRCODE = 'XX999'; END IF;

  -- 3. A timeout: no status, the reason word only (and the previous status is cleared).
  UPDATE rmg_private.claim_alerts_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE claim_id = claim;
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'retry', NULL, NULL, 'timeout');
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.last_status IS NOT NULL OR r.last_error IS DISTINCT FROM 'timeout' THEN
    RAISE EXCEPTION 'timeout reason not recorded' USING ERRCODE = 'XX999'; END IF;

  -- 4. An unsafe or malformed diagnostic is dropped, never stored and never blocks the outcome.
  UPDATE rmg_private.claim_alerts_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE claim_id = claim;
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'retry', NULL, 999, 'API key re_abc is invalid for owner@example.com');
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.last_status IS NOT NULL OR r.last_error IS NOT NULL OR r.state <> 'ready' THEN
    RAISE EXCEPTION 'unsafe diagnostic stored' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.claim_alerts_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE claim_id = claim;
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'retry', NULL, 200, 'bad_receipt');
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.last_status IS DISTINCT FROM 200 OR r.last_error IS DISTINCT FROM 'bad_receipt' THEN
    RAISE EXCEPTION 'bad_receipt not recorded' USING ERRCODE = 'XX999'; END IF;
  BEGIN
    UPDATE rmg_private.claim_alerts_v1 SET last_error = 'Invalid key for owner@example.com' WHERE claim_id = claim;
    RAISE EXCEPTION 'last_error CHECK missing' USING ERRCODE = 'XX999';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE rmg_private.claim_alerts_v1 SET last_error = repeat('a', 121) WHERE claim_id = claim;
    RAISE EXCEPTION 'last_error length CHECK missing' USING ERRCODE = 'XX999';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- 5. Worker key and lease rules are unchanged.
  BEGIN
    PERFORM public.rmg_finish_claim_alert_v1(repeat('f', 64), claim, gen_random_uuid(), 'retry', NULL, NULL, 'network');
    RAISE EXCEPTION 'wrong worker key accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rmg_finish_claim_alert_v1(wk, claim, gen_random_uuid(), 'sent', NULL, 200, NULL);
    RAISE EXCEPTION 'sent without provider accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF public.rmg_finish_claim_alert_v1(wk, claim, gen_random_uuid(), 'retry', NULL, 500, 'application_error') THEN
    RAISE EXCEPTION 'stale lease accepted' USING ERRCODE = 'XX999'; END IF;

  -- 6. Sent: provider id kept, status kept, reason cleared.
  UPDATE rmg_private.claim_alerts_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE claim_id = claim;
  j := public.rmg_lease_claim_alert_v1(wk, claim);
  ok := public.rmg_finish_claim_alert_v1(wk, claim, (j->>'lease')::uuid, 'sent', '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794', 200, 'timeout');
  SELECT * INTO r FROM rmg_private.claim_alerts_v1 WHERE claim_id = claim;
  IF NOT ok OR r.state <> 'sent' OR r.provider_id <> '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' OR r.last_status IS DISTINCT FROM 200
    OR r.last_error IS NOT NULL THEN RAISE EXCEPTION 'sent not recorded' USING ERRCODE = 'XX999'; END IF;

  -- 7. Status read: a signed-in non-admin is refused; anon cannot call it; a site admin sees the row.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    s := public.rmg_claim_alert_status_v1(ARRAY[claim]);
    RAISE EXCEPTION 'non-admin read alert status' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  BEGIN
    s := public.rmg_claim_alert_status_v1(ARRAY[claim]);
    RAISE EXCEPTION 'anon read alert status' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.site_admins(user_id) VALUES (u2);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_claim_alert_status_v1(ARRAY[claim, gen_random_uuid()]);
  BEGIN
    PERFORM public.rmg_claim_alert_status_v1('{}'::uuid[]);
    RAISE EXCEPTION 'empty claim list accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RESET ROLE;
  IF jsonb_array_length(s) <> 1 OR s->0->>'claim' <> claim::text OR s->0->>'state' <> 'sent' OR (s->0->>'lastStatus')::int <> 200
    OR s->0->'lastError' <> 'null'::jsonb OR (s->0->>'attempts')::int <> 6 THEN
    RAISE EXCEPTION 'admin status wrong: %', s USING ERRCODE = 'XX999'; END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 40 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
