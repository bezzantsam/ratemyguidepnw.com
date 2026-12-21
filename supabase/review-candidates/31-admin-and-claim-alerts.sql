-- Migration 31: claim alert email queue + one-click claim approval.
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires the claim foundation (public.guide_claims, public.claim_evidence, rmg_private.guide_identity_map,
-- public.rmg_decide_claim_v1). Optional: rmg_private.review_alert_worker_v1 (its worker key digest is reused)
-- and rmg_private.wa_current_claim_application_v1 (Washington listing details in the email).
--
-- A. Claim alerts. Every new pending row in public.guide_claims is queued by a trigger in the same transaction
--    as the claim itself, so an alert can never be lost. The app emails Sam right after the submit request
--    commits (same server request); a scheduled worker retries anything not yet sent. Each email is sent with
--    the Resend Idempotency-Key 'guide-claim/<claim id>', and an exact lease/receipt per claim stops a second send.
--    Nothing is backfilled: claims that already exist are not queued.
--    Activation (production app env; the same values the captain-review alerts use):
--      RMG_REVIEW_ALERT_OWNER_EMAIL, RMG_REVIEW_ALERT_FROM (verified Resend sender), RMG_REVIEW_ALERT_RESEND_API_KEY,
--      RMG_REVIEW_ALERT_DB_KEY (64 lowercase hex). Its SHA-256 digest must be in rmg_private.claim_alert_worker_v1:
--      copied automatically below from rmg_private.review_alert_worker_v1 when that exists, otherwise run once
--      INSERT INTO rmg_private.claim_alert_worker_v1(key_digest) VALUES (sha256(convert_to('<key>','UTF8')));
--      Backup schedule: RMG_REVIEW_ALERT_JOB_SECRET (app env + GitHub Actions secret) and the GitHub Actions
--      variable RMG_CLAIM_ALERT_SCHEDULE_ENABLED=true. Pause: UPDATE rmg_private.claim_alert_control_v1 SET enabled=false.
--      Receipts: SELECT state,count(*) FROM rmg_private.claim_alerts_v1 GROUP BY state.
-- B. One-click approval. rmg_decide_claim_v1 no longer needs a 20-character note to approve. A blank approval
--    note is audited as 'Approved by site admin'. Everything else in the live function is kept byte-for-byte.

-- Control switch. enabled=false pauses alerts: no new claim is queued and the worker leases nothing.
CREATE TABLE rmg_private.claim_alert_control_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.claim_alert_control_v1(singleton, enabled) VALUES (true, true);

-- One row per claim. 'ready' rows are due at next_attempt; 'sent' carries the provider acceptance id.
CREATE TABLE rmg_private.claim_alerts_v1 (
  claim_id uuid PRIMARY KEY REFERENCES public.guide_claims(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','sent','suppressed','uncertain')),
  lease uuid,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  first_attempt timestamptz,
  fresh_attempt boolean NOT NULL DEFAULT true,
  attempts integer NOT NULL DEFAULT 0,
  provider_id uuid,
  queued_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'sent') = (provider_id IS NOT NULL))
);
CREATE INDEX claim_alerts_v1_due ON rmg_private.claim_alerts_v1(next_attempt, claim_id) WHERE state = 'ready';

-- The worker's database credential: SHA-256 of a random 64-character key held only by the app.
CREATE TABLE rmg_private.claim_alert_worker_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key_digest bytea NOT NULL CHECK (octet_length(key_digest) = 32)
);
ALTER TABLE rmg_private.claim_alert_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.claim_alerts_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.claim_alert_worker_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.claim_alert_control_v1, rmg_private.claim_alerts_v1, rmg_private.claim_alert_worker_v1
  FROM PUBLIC, anon, authenticated, service_role;

-- Reuse the captain-review-alert worker key when it is installed, so the app needs one DB key for both workers.
DO $reuse$
BEGIN
  IF to_regclass('rmg_private.review_alert_worker_v1') IS NOT NULL THEN
    EXECUTE 'INSERT INTO rmg_private.claim_alert_worker_v1(singleton, key_digest)
      SELECT true, key_digest FROM rmg_private.review_alert_worker_v1 WHERE singleton';
  END IF;
END $reuse$;

CREATE FUNCTION rmg_private.require_claim_alert_worker_v1(worker_key text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF worker_key IS NULL OR octet_length(worker_key) <> 64 OR NOT EXISTS (
    SELECT 1 FROM rmg_private.claim_alert_worker_v1 WHERE key_digest = sha256(convert_to(worker_key, 'UTF8'))
  ) THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
END $f$;

-- Queue a new pending claim in the claim's own transaction.
CREATE FUNCTION rmg_private.enqueue_claim_alert_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM rmg_private.claim_alert_control_v1 WHERE singleton AND enabled) THEN
    INSERT INTO rmg_private.claim_alerts_v1(claim_id) VALUES (NEW.id) ON CONFLICT (claim_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $f$;
CREATE TRIGGER enqueue_claim_alert_v1 AFTER INSERT ON public.guide_claims
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION rmg_private.enqueue_claim_alert_v1();

-- Lease one due alert (p_claim: only that claim; NULL: the oldest due one). Returns NULL when nothing is due,
-- {"outcome":"suppressed"} when the claim was already decided, {"outcome":"uncertain"} when an attempt has
-- been unresolved for 23 hours (before Resend's 24-hour idempotency window ends), else the email facts.
CREATE FUNCTION public.rmg_lease_claim_alert_v1(p_worker_key text, p_claim uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE job rmg_private.claim_alerts_v1%ROWTYPE; c public.guide_claims%ROWTYPE;
  e record; listing jsonb; guide text; token uuid := gen_random_uuid();
BEGIN
  PERFORM rmg_private.require_claim_alert_worker_v1(p_worker_key);
  IF NOT EXISTS (SELECT 1 FROM rmg_private.claim_alert_control_v1 WHERE singleton AND enabled) THEN RETURN NULL; END IF;
  SELECT a.* INTO job FROM rmg_private.claim_alerts_v1 a
    WHERE a.state = 'ready' AND a.next_attempt <= clock_timestamp() AND (p_claim IS NULL OR a.claim_id = p_claim)
    ORDER BY a.next_attempt, a.claim_id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF job.first_attempt <= clock_timestamp() - interval '23 hours' THEN
    UPDATE rmg_private.claim_alerts_v1 SET state = 'uncertain', lease = NULL WHERE claim_id = job.claim_id;
    RETURN '{"outcome":"uncertain"}'::jsonb;
  END IF;
  SELECT * INTO c FROM public.guide_claims WHERE id = job.claim_id;
  IF NOT FOUND OR c.status <> 'pending' THEN
    UPDATE rmg_private.claim_alerts_v1 SET state = 'suppressed', lease = NULL WHERE claim_id = job.claim_id;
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
  SELECT x.claimant_name, x.business_name, x.public_evidence INTO e FROM public.claim_evidence x WHERE x.claim_id = c.id;
  UPDATE rmg_private.claim_alerts_v1 SET attempts = attempts + 1, lease = token,
    fresh_attempt = first_attempt IS NULL, first_attempt = coalesce(first_attempt, clock_timestamp()),
    next_attempt = clock_timestamp() + interval '2 minutes'
    WHERE claim_id = job.claim_id;
  RETURN jsonb_build_object('claim', c.id, 'lease', token, 'submitted', c.created_at, 'guide', guide,
    'listing', listing, 'claimant', e.claimant_name, 'business', e.business_name, 'evidence', e.public_evidence);
END $f$;

-- Record a leased attempt. retry/rejected: back off and try again (rejected restarts the 23-hour clock only
-- when this was the first attempt, because a documented rejection means the provider did not accept it).
CREATE FUNCTION public.rmg_finish_claim_alert_v1(p_worker_key text, p_claim uuid, p_lease uuid, p_outcome text, p_provider uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  PERFORM rmg_private.require_claim_alert_worker_v1(p_worker_key);
  IF p_claim IS NULL OR p_lease IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('sent','retry','rejected')
    OR (p_outcome = 'sent') <> (p_provider IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE rmg_private.claim_alerts_v1 SET state = CASE WHEN p_outcome = 'sent' THEN 'sent' ELSE 'ready' END,
    lease = NULL, provider_id = p_provider,
    first_attempt = CASE WHEN p_outcome = 'rejected' AND fresh_attempt THEN NULL ELSE first_attempt END,
    next_attempt = clock_timestamp() + make_interval(mins => least(60, 2 ^ least(attempts, 5))::int)
  WHERE claim_id = p_claim AND lease = p_lease AND state = 'ready';
  RETURN FOUND;
END $f$;

REVOKE ALL ON FUNCTION rmg_private.require_claim_alert_worker_v1(text), rmg_private.enqueue_claim_alert_v1(),
  public.rmg_lease_claim_alert_v1(text, uuid), public.rmg_finish_claim_alert_v1(text, uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
-- The worker uses the publishable key; only a caller holding the worker key passes require_claim_alert_worker_v1.
GRANT EXECUTE ON FUNCTION public.rmg_lease_claim_alert_v1(text, uuid), public.rmg_finish_claim_alert_v1(text, uuid, uuid, text, uuid) TO anon;

-- B. One-click claim approval: patch the LIVE rmg_decide_claim_v1 (whichever claim installers and migration 22
-- produced) by exact text replacement, so locking, auth, Washington proof checks and audit stay identical.
DO $approve$
DECLARE def text; hits int; e record;
BEGIN
  def := pg_catalog.pg_get_functiondef('public.rmg_decide_claim_v1(uuid,boolean,text)'::regprocedure);
  FOR e IN SELECT * FROM (VALUES
    ($old$ OR (p_approve AND length(btrim(coalesce(p_reason,'')))<20)$old$, ''),
    ($old$VALUES (actor,'claim',p_id,target.status,result,btrim(p_reason));$old$,
     $new$VALUES (actor,'claim',p_id,target.status,result,CASE WHEN p_approve AND btrim(coalesce(p_reason,''))='' THEN 'Approved by site admin' ELSE btrim(p_reason) END);$new$)
  ) AS t(old_text, new_text) LOOP
    hits := (length(def) - length(replace(def, e.old_text, ''))) / length(e.old_text);
    IF hits <> 1 THEN
      RAISE EXCEPTION 'migration 31: expected 1 match in rmg_decide_claim_v1 for %, found %', e.old_text, hits USING ERRCODE = 'P0001';
    END IF;
    def := replace(def, e.old_text, e.new_text);
  END LOOP;
  EXECUTE def;
END $approve$;

NOTIFY pgrst, 'reload schema';
