-- Migration 70: emails to the guide who made a claim (received, approved, not approved).
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires migration 31 (rmg_private.claim_alert_control_v1, rmg_private.require_claim_alert_worker_v1) and the claim
-- foundation (public.guide_claims, public.guides, rmg_private.guide_identity_map). Optional:
-- rmg_private.wa_current_claim_application_v1 (Washington listing details in the email).
--
-- Why: a guide who claimed a listing heard nothing. Only the site owner was emailed (migration 31).
-- A. rmg_private.claim_notices_v1: one row per claim and kind. 'received' is queued by a trigger when a pending claim
--    is inserted; 'approved' / 'denied' when a pending claim is decided. Both run in the claim's own transaction, so a
--    notice can never be lost. The table holds NO email address, name or message text: only the claim id, the kind and
--    the delivery state.
-- B. public.rmg_lease_claim_notice_v1(worker_key, claim): the app's worker leases one due notice and is handed the
--    claimant's own confirmed sign-in address for that one send. A notice is dropped ('suppressed') when it no longer
--    matches the claim ('received' after the claim was decided, a decision that was later changed) or when the account
--    has no confirmed address. public.rmg_finish_claim_notice_v1(...) records the outcome.
--    Same rules as the owner alert: each email is sent with the Resend Idempotency-Key 'guide-claim-notice/<notice id>',
--    one lease at a time, back-off between attempts, 'uncertain' after 23 unresolved hours.
-- Same worker key and the same pause switch as the owner alert:
--    UPDATE rmg_private.claim_alert_control_v1 SET enabled=false;   -- pauses both
-- Nothing is backfilled: claims that already exist get no email.
-- Receipts: SELECT kind, state, count(*) FROM rmg_private.claim_notices_v1 GROUP BY 1, 2;
-- Reason for a notice that did not send: SELECT claim_id, kind, state, attempts, last_status, last_error FROM rmg_private.claim_notices_v1;

DO $pre$
BEGIN
  IF to_regclass('rmg_private.claim_alert_control_v1') IS NULL
    OR to_regprocedure('rmg_private.require_claim_alert_worker_v1(text)') IS NULL
    OR to_regclass('public.guide_claims') IS NULL OR to_regclass('public.guides') IS NULL
    OR to_regclass('rmg_private.guide_identity_map') IS NULL THEN
    RAISE EXCEPTION '70: apply migration 31 (claim alerts) first' USING ERRCODE = 'P5070';
  END IF;
END $pre$;

CREATE TABLE rmg_private.claim_notices_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.guide_claims(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('received','approved','denied')),
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','sent','suppressed','uncertain')),
  lease uuid,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  first_attempt timestamptz,
  fresh_attempt boolean NOT NULL DEFAULT true,
  attempts integer NOT NULL DEFAULT 0,
  provider_id uuid,
  last_status integer CONSTRAINT claim_notices_v1_last_status CHECK (last_status IS NULL OR last_status BETWEEN 100 AND 599),
  last_error text CONSTRAINT claim_notices_v1_last_error CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_:]{1,120}$'),
  queued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (claim_id, kind),
  CHECK ((state = 'sent') = (provider_id IS NOT NULL))
);
CREATE INDEX claim_notices_v1_due ON rmg_private.claim_notices_v1(next_attempt, queued_at, id) WHERE state = 'ready';
ALTER TABLE rmg_private.claim_notices_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.claim_notices_v1 FROM PUBLIC, anon, authenticated, service_role;

-- Queue the notice in the claim's own transaction. Paused together with the owner alert.
CREATE FUNCTION rmg_private.enqueue_claim_notice_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM rmg_private.claim_alert_control_v1 WHERE singleton AND enabled) THEN
    INSERT INTO rmg_private.claim_notices_v1(claim_id, kind)
      VALUES (NEW.id, CASE WHEN TG_OP = 'INSERT' THEN 'received' ELSE NEW.status END)
      ON CONFLICT (claim_id, kind) DO NOTHING;
  END IF;
  RETURN NULL;
END $f$;
CREATE TRIGGER enqueue_claim_notice_received_v1 AFTER INSERT ON public.guide_claims
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION rmg_private.enqueue_claim_notice_v1();
CREATE TRIGGER enqueue_claim_notice_decided_v1 AFTER UPDATE OF status ON public.guide_claims
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status IN ('approved','denied'))
  EXECUTE FUNCTION rmg_private.enqueue_claim_notice_v1();

-- Lease one due notice (p_claim: only that claim's; NULL: the oldest due one; of two due at the same instant the
-- 'received' one first, so a stale one is dropped before the decision goes out). Returns NULL when nothing is due,
-- {"outcome":"suppressed"} when the notice no longer applies, {"outcome":"uncertain"} when an attempt has been
-- unresolved for 23 hours (before Resend's 24-hour idempotency window ends), else the facts for one email.
CREATE FUNCTION public.rmg_lease_claim_notice_v1(p_worker_key text, p_claim uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE job rmg_private.claim_notices_v1%ROWTYPE; c public.guide_claims%ROWTYPE;
  mail text; listing jsonb; guide text; token uuid := gen_random_uuid();
BEGIN
  PERFORM rmg_private.require_claim_alert_worker_v1(p_worker_key);
  IF NOT EXISTS (SELECT 1 FROM rmg_private.claim_alert_control_v1 WHERE singleton AND enabled) THEN RETURN NULL; END IF;
  SELECT n.* INTO job FROM rmg_private.claim_notices_v1 n
    WHERE n.state = 'ready' AND n.next_attempt <= clock_timestamp() AND (p_claim IS NULL OR n.claim_id = p_claim)
    ORDER BY n.next_attempt, (n.kind <> 'received'), n.queued_at, n.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF job.first_attempt <= clock_timestamp() - interval '23 hours' THEN
    UPDATE rmg_private.claim_notices_v1 SET state = 'uncertain', lease = NULL WHERE id = job.id;
    RETURN '{"outcome":"uncertain"}'::jsonb;
  END IF;
  SELECT * INTO c FROM public.guide_claims WHERE id = job.claim_id;
  IF c.id IS NOT NULL THEN
    SELECT u.email INTO mail FROM auth.users u WHERE u.id = c.claimant_id AND u.email_confirmed_at IS NOT NULL
      AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL;
  END IF;
  IF c.id IS NULL OR mail IS NULL OR btrim(mail) = ''
    OR (job.kind = 'received' AND c.status <> 'pending') OR (job.kind <> 'received' AND c.status <> job.kind) THEN
    UPDATE rmg_private.claim_notices_v1 SET state = 'suppressed', lease = NULL WHERE id = job.id;
    RETURN '{"outcome":"suppressed"}'::jsonb;
  END IF;
  SELECT g.full_name INTO guide FROM public.guides g WHERE g.id = c.guide_id;
  SELECT jsonb_build_object('jurisdiction', m.jurisdiction, 'source', m.source_id) INTO listing
    FROM rmg_private.guide_identity_map m WHERE m.guide_id = c.guide_id AND m.jurisdiction IN ('OR','US')
    ORDER BY m.jurisdiction, m.source_id LIMIT 1;
  IF listing IS NULL AND to_regprocedure('rmg_private.wa_current_claim_application_v1(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT jsonb_build_object(''jurisdiction'',''WA'',''source'',b.source_id,''version'',b.listing_sha256)
      FROM rmg_private.wa_current_claim_application_v1($1) b LIMIT 1' INTO listing USING c.id;
  END IF;
  UPDATE rmg_private.claim_notices_v1 SET attempts = attempts + 1, lease = token,
    fresh_attempt = first_attempt IS NULL, first_attempt = coalesce(first_attempt, clock_timestamp()),
    next_attempt = clock_timestamp() + interval '2 minutes'
    WHERE id = job.id;
  RETURN jsonb_build_object('notice', job.id, 'claim', c.id, 'lease', token, 'kind', job.kind, 'to', mail,
    'guide', guide, 'listing', listing);
END $f$;

-- Record a leased attempt. Same rules as the owner alert (migrations 31 and 40): retry/rejected back off and try
-- again; a documented rejection restarts the 23-hour clock only when it was the first attempt; an unrecognised status
-- or reason is stored as NULL, never rejected, so recording the outcome cannot fail because of a diagnostic.
CREATE FUNCTION public.rmg_finish_claim_notice_v1(p_worker_key text, p_notice uuid, p_lease uuid, p_outcome text, p_provider uuid,
  p_status integer DEFAULT NULL, p_error text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE st integer := CASE WHEN p_status BETWEEN 100 AND 599 THEN p_status END;
  er text := CASE WHEN p_error ~ '^[a-z0-9_:]{1,120}$' THEN p_error END;
BEGIN
  PERFORM rmg_private.require_claim_alert_worker_v1(p_worker_key);
  IF p_notice IS NULL OR p_lease IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('sent','retry','rejected')
    OR (p_outcome = 'sent') <> (p_provider IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE rmg_private.claim_notices_v1 SET state = CASE WHEN p_outcome = 'sent' THEN 'sent' ELSE 'ready' END,
    lease = NULL, provider_id = p_provider,
    first_attempt = CASE WHEN p_outcome = 'rejected' AND fresh_attempt THEN NULL ELSE first_attempt END,
    next_attempt = clock_timestamp() + make_interval(mins => least(60, 2 ^ least(attempts, 5))::int),
    last_status = st,
    last_error = CASE WHEN p_outcome = 'sent' THEN NULL ELSE er END
  WHERE id = p_notice AND lease = p_lease AND state = 'ready';
  RETURN FOUND;
END $f$;

REVOKE ALL ON FUNCTION rmg_private.enqueue_claim_notice_v1(), public.rmg_lease_claim_notice_v1(text, uuid),
  public.rmg_finish_claim_notice_v1(text, uuid, uuid, text, uuid, integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
-- The worker uses the publishable key; only a caller holding the worker key passes require_claim_alert_worker_v1.
GRANT EXECUTE ON FUNCTION public.rmg_lease_claim_notice_v1(text, uuid),
  public.rmg_finish_claim_notice_v1(text, uuid, uuid, text, uuid, integer, text) TO anon;

NOTIFY pgrst, 'reload schema';
