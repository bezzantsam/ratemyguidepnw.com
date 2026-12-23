-- Dry run for migration 70 (emails to the guide who made a claim). Run as ONE batch on the hosted database (SQL editor
-- or psql -f), where migration 31 is already installed. It opens a transaction, installs 70-claim-notices.sql, runs the
-- assertions, and always ends with ERROR XX999. Success is exactly: "DRY RUN OK: migration 70 assertions passed (rolled back)".
-- Any other XX999 message names the failed check; any other error code is an install problem. Nothing persists either
-- way (the throwaway worker key, claims and users are all rolled back; no email is sent).
-- Generated: this header + BEGIN + 70-claim-notices.sql + assertions.
BEGIN;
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

DO $t$
DECLARE wk text := repeat('7', 64); u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  g1 uuid; g2 uuid; g3 uuid; c1 uuid; c2 uuid; c3 uuid; c4 uuid; j jsonb; ok boolean; n rmg_private.claim_notices_v1%ROWTYPE;
  lea CONSTANT text := 'public.rmg_lease_claim_notice_v1(text,uuid)';
  fin CONSTANT text := 'public.rmg_finish_claim_notice_v1(text,uuid,uuid,text,uuid,integer,text)';
  before_rows integer;
BEGIN
  -- 0. Shape, grants, search_path, and no backfill.
  IF to_regprocedure(lea) IS NULL OR to_regprocedure(fin) IS NULL THEN RAISE EXCEPTION 'functions missing' USING ERRCODE = 'XX999'; END IF;
  IF NOT has_function_privilege('anon', lea, 'EXECUTE') OR NOT has_function_privilege('anon', fin, 'EXECUTE')
    OR has_function_privilege('authenticated', lea, 'EXECUTE') OR has_function_privilege('authenticated', fin, 'EXECUTE')
    OR has_function_privilege('anon', 'rmg_private.enqueue_claim_notice_v1()', 'EXECUTE') THEN
    RAISE EXCEPTION 'grants wrong' USING ERRCODE = 'XX999'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN (to_regprocedure(lea), to_regprocedure(fin), to_regprocedure('rmg_private.enqueue_claim_notice_v1()'))
    AND NOT (p.prosecdef AND coalesce(p.proconfig, '{}') && ARRAY['search_path=""', 'search_path='])) THEN
    RAISE EXCEPTION 'functions must be SECURITY DEFINER with an empty search_path' USING ERRCODE = 'XX999'; END IF;
  IF has_table_privilege('anon', 'rmg_private.claim_notices_v1', 'SELECT') OR has_table_privilege('authenticated', 'rmg_private.claim_notices_v1', 'SELECT')
    OR has_table_privilege('service_role', 'rmg_private.claim_notices_v1', 'SELECT')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'rmg_private.claim_notices_v1'::regclass) THEN
    RAISE EXCEPTION 'notice table is readable' USING ERRCODE = 'XX999'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'rmg_private' AND table_name = 'claim_notices_v1'
    AND column_name ~ 'mail|address|name|phone|text$') THEN RAISE EXCEPTION 'notice table holds contact details' USING ERRCODE = 'XX999'; END IF;
  IF EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1) THEN RAISE EXCEPTION 'existing claims were backfilled' USING ERRCODE = 'XX999'; END IF;

  -- Setup: a throwaway worker key, three unclaimed published listings, a confirmed and an unconfirmed account.
  INSERT INTO rmg_private.claim_alert_worker_v1(singleton, key_digest) VALUES (true, sha256(convert_to(wk, 'UTF8')))
    ON CONFLICT (singleton) DO UPDATE SET key_digest = EXCLUDED.key_digest;
  UPDATE rmg_private.claim_alert_control_v1 SET enabled = true;
  SELECT (array_agg(id))[1], (array_agg(id))[2], (array_agg(id))[3] INTO g1, g2, g3 FROM (
    SELECT g.id FROM public.guides g WHERE g.listing_status = 'published'
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = g.id) ORDER BY g.id LIMIT 3) s;
  IF g3 IS NULL THEN RAISE EXCEPTION 'setup: fewer than three unclaimed published listings' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun70-claimant@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun70-second@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun70-unconfirmed@example.invalid', NULL, 'authenticated', 'authenticated');

  -- 1. A new pending claim queues exactly one 'received' notice.
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (g1, u1, 'pending') RETURNING id INTO c1;
  IF (SELECT count(*) FROM rmg_private.claim_notices_v1 WHERE claim_id = c1) <> 1
    OR NOT EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id = c1 AND kind = 'received' AND state = 'ready' AND attempts = 0) THEN
    RAISE EXCEPTION 'new claim not queued as received' USING ERRCODE = 'XX999'; END IF;

  -- 2. Only a caller holding the worker key can lease; the app's role (anon + key) can.
  BEGIN
    j := public.rmg_lease_claim_notice_v1(repeat('0', 64), c1);
    RAISE EXCEPTION 'wrong worker key accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SET LOCAL ROLE authenticated;
  BEGIN
    j := public.rmg_lease_claim_notice_v1(wk, c1);
    RAISE EXCEPTION 'signed-in user leased a notice' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  SET LOCAL ROLE anon;
  j := public.rmg_lease_claim_notice_v1(wk, c1);
  RESET ROLE;
  SELECT * INTO n FROM rmg_private.claim_notices_v1 WHERE claim_id = c1 AND kind = 'received';
  IF j->>'notice' IS DISTINCT FROM n.id::text OR j->>'claim' IS DISTINCT FROM c1::text OR j->>'kind' <> 'received'
    OR j->>'to' IS DISTINCT FROM 'dryrun70-claimant@example.invalid' OR j->>'lease' IS DISTINCT FROM n.lease::text
    OR n.attempts <> 1 OR n.first_attempt IS NULL THEN RAISE EXCEPTION 'lease wrong: %', j - 'to' USING ERRCODE = 'XX999'; END IF;
  -- Leased rows are not handed out twice.
  IF public.rmg_lease_claim_notice_v1(wk, c1) IS NOT NULL THEN RAISE EXCEPTION 'leased twice' USING ERRCODE = 'XX999'; END IF;

  -- 3. Finish: a wrong lease changes nothing; a rejection records its reason; an unsafe reason is dropped; sent is final.
  IF public.rmg_finish_claim_notice_v1(wk, n.id, gen_random_uuid(), 'sent', gen_random_uuid(), 200, NULL) THEN
    RAISE EXCEPTION 'wrong lease finished a notice' USING ERRCODE = 'XX999'; END IF;
  BEGIN
    ok := public.rmg_finish_claim_notice_v1(wk, n.id, n.lease, 'sent', NULL);
    RAISE EXCEPTION 'sent without a provider id accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  ok := public.rmg_finish_claim_notice_v1(wk, n.id, n.lease, 'rejected', NULL, 429, 'rate_limit_exceeded');
  SELECT * INTO n FROM rmg_private.claim_notices_v1 WHERE id = n.id;
  IF NOT ok OR n.state <> 'ready' OR n.lease IS NOT NULL OR n.last_status IS DISTINCT FROM 429 OR n.last_error IS DISTINCT FROM 'rate_limit_exceeded'
    OR n.first_attempt IS NOT NULL OR n.next_attempt <= clock_timestamp() THEN RAISE EXCEPTION 'rejection not recorded' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.claim_notices_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE id = n.id;
  j := public.rmg_lease_claim_notice_v1(wk, c1);
  ok := public.rmg_finish_claim_notice_v1(wk, n.id, (j->>'lease')::uuid, 'retry', NULL, 999, 'key re_abc rejected for someone@example.com');
  SELECT * INTO n FROM rmg_private.claim_notices_v1 WHERE id = n.id;
  IF NOT ok OR n.last_status IS NOT NULL OR n.last_error IS NOT NULL OR n.state <> 'ready' THEN
    RAISE EXCEPTION 'unsafe diagnostic stored' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.claim_notices_v1 SET next_attempt = clock_timestamp() - interval '1 second' WHERE id = n.id;
  j := public.rmg_lease_claim_notice_v1(wk, c1);
  ok := public.rmg_finish_claim_notice_v1(wk, n.id, (j->>'lease')::uuid, 'sent', gen_random_uuid(), 200, NULL);
  SELECT * INTO n FROM rmg_private.claim_notices_v1 WHERE id = n.id;
  IF NOT ok OR n.state <> 'sent' OR n.provider_id IS NULL OR n.attempts <> 3 THEN RAISE EXCEPTION 'sent not recorded' USING ERRCODE = 'XX999'; END IF;
  IF public.rmg_lease_claim_notice_v1(wk, c1) IS NOT NULL THEN RAISE EXCEPTION 'a sent notice was leased again' USING ERRCODE = 'XX999'; END IF;

  -- 4. Approving the claim queues 'approved' once; it is leased with the same address.
  UPDATE public.guide_claims SET status = 'approved' WHERE id = c1;
  UPDATE public.guide_claims SET status = 'approved' WHERE id = c1;
  IF (SELECT count(*) FROM rmg_private.claim_notices_v1 WHERE claim_id = c1) <> 2 THEN RAISE EXCEPTION 'approval not queued once' USING ERRCODE = 'XX999'; END IF;
  j := public.rmg_lease_claim_notice_v1(wk, NULL);
  IF j->>'kind' IS DISTINCT FROM 'approved' OR j->>'claim' IS DISTINCT FROM c1::text OR j->>'to' IS DISTINCT FROM 'dryrun70-claimant@example.invalid' THEN
    RAISE EXCEPTION 'approved lease wrong: %', j - 'to' USING ERRCODE = 'XX999'; END IF;
  ok := public.rmg_finish_claim_notice_v1(wk, (j->>'notice')::uuid, (j->>'lease')::uuid, 'sent', gen_random_uuid(), 200, NULL);
  -- A later change of an already decided claim queues nothing.
  before_rows := (SELECT count(*) FROM rmg_private.claim_notices_v1);
  UPDATE public.guide_claims SET status = 'denied' WHERE id = c1;
  IF (SELECT count(*) FROM rmg_private.claim_notices_v1) <> before_rows THEN RAISE EXCEPTION 'a change after the decision queued a notice' USING ERRCODE = 'XX999'; END IF;

  -- 5. Decided before 'received' went out: 'received' is dropped and only the decision is sent.
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (g2, u2, 'pending') RETURNING id INTO c2;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = c2;
  j := public.rmg_lease_claim_notice_v1(wk, c2);
  IF j IS DISTINCT FROM '{"outcome":"suppressed"}'::jsonb THEN RAISE EXCEPTION 'stale received not suppressed: %', j - 'to' USING ERRCODE = 'XX999'; END IF;
  j := public.rmg_lease_claim_notice_v1(wk, c2);
  IF j->>'kind' IS DISTINCT FROM 'denied' OR j->>'to' IS DISTINCT FROM 'dryrun70-second@example.invalid' THEN
    RAISE EXCEPTION 'denied lease wrong: %', j - 'to' USING ERRCODE = 'XX999'; END IF;
  IF NOT EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id = c2 AND kind = 'received' AND state = 'suppressed') THEN
    RAISE EXCEPTION 'suppressed state not stored' USING ERRCODE = 'XX999'; END IF;

  -- 6. No confirmed address: nothing is handed out.
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (g3, u3, 'pending') RETURNING id INTO c3;
  j := public.rmg_lease_claim_notice_v1(wk, c3);
  IF j IS DISTINCT FROM '{"outcome":"suppressed"}'::jsonb THEN RAISE EXCEPTION 'unconfirmed account was emailed: %', j - 'to' USING ERRCODE = 'XX999'; END IF;

  -- 7. An attempt unresolved for 23 hours becomes 'uncertain' and is not sent again.
  UPDATE rmg_private.claim_notices_v1 SET lease = NULL, next_attempt = clock_timestamp() - interval '1 second',
    first_attempt = clock_timestamp() - interval '24 hours' WHERE claim_id = c2 AND kind = 'denied';
  j := public.rmg_lease_claim_notice_v1(wk, c2);
  IF j IS DISTINCT FROM '{"outcome":"uncertain"}'::jsonb
    OR NOT EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id = c2 AND kind = 'denied' AND state = 'uncertain') THEN
    RAISE EXCEPTION 'uncertain not recorded: %', j - 'to' USING ERRCODE = 'XX999'; END IF;

  -- 8. The pause switch stops queueing and leasing (it is the owner alert's switch).
  UPDATE rmg_private.claim_alert_control_v1 SET enabled = false;
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (g3, u2, 'pending') RETURNING id INTO c4;
  IF EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id = c4) THEN RAISE EXCEPTION 'queued while paused' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.claim_notices_v1 SET state = 'ready', lease = NULL, first_attempt = NULL, next_attempt = clock_timestamp() - interval '1 second'
    WHERE claim_id = c2 AND kind = 'denied';
  IF public.rmg_lease_claim_notice_v1(wk, NULL) IS NOT NULL THEN RAISE EXCEPTION 'leased while paused' USING ERRCODE = 'XX999'; END IF;

  -- 9. Deleting a claim removes its notices.
  IF NOT EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id = c3) THEN RAISE EXCEPTION 'setup: no notice to cascade' USING ERRCODE = 'XX999'; END IF;
  DELETE FROM public.guide_claims WHERE id = c4;
  DELETE FROM public.guide_claims WHERE id = c3;
  IF EXISTS (SELECT 1 FROM rmg_private.claim_notices_v1 WHERE claim_id IN (c3, c4)) THEN RAISE EXCEPTION 'notices outlived their claim' USING ERRCODE = 'XX999'; END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 70 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
