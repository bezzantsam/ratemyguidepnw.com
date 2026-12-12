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

NOTIFY pgrst, 'reload schema';
