-- Review candidate after website migrations 24, 26 and 29, before accepting sales.
-- Confirm existing pins and subscriptions against Stripe before upgrading.
-- Replace functions in place so the original grants remain in force.
BEGIN;

-- Lock request first (as in owner/offer), then attempt. Closing a request
-- cannot revoke a URL already handed to a buyer. Keep it visible until resolved.
CREATE FUNCTION rmg_private.website_guard_request_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status <> 'closed' OR OLD.status = 'closed' THEN RETURN NEW; END IF;
  ELSIF OLD.stripe_subscription_id IS NOT NULL AND NOT OLD.subscription_terminal THEN
    RAISE EXCEPTION 'Resolve subscription before deletion' USING ERRCODE = 'P4090';
  END IF;
  PERFORM 1 FROM rmg_private.website_checkout_attempts_v1
    WHERE request_id = OLD.id AND NOT retired FOR UPDATE;
  IF EXISTS (SELECT 1 FROM rmg_private.website_checkout_attempts_v1
    WHERE request_id = OLD.id AND NOT retired AND price_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Resolve checkout before closing or deleting' USING ERRCODE = 'P4090';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  UPDATE rmg_private.website_checkout_attempts_v1 SET retired = true WHERE request_id = OLD.id AND NOT retired;
  UPDATE rmg_private.website_checkout_offers_v1 SET withdrawn = true WHERE request_id = OLD.id AND NOT withdrawn;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION rmg_private.website_guard_request_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER website_guard_request_v1 BEFORE UPDATE OF status OR DELETE ON rmg_private.website_requests_v1
  FOR EACH ROW EXECUTE FUNCTION rmg_private.website_guard_request_v1();

-- Admin: approve terms for a request. Same terms while an offer is open return that offer.
CREATE OR REPLACE FUNCTION public.rmg_website_checkout_offer_v1(p_id uuid, p_plan text, p_billing text, p_live_mode boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE actor uuid := rmg_private.website_request_actor_v1(true);
  r rmg_private.website_requests_v1%ROWTYPE; o rmg_private.website_checkout_offers_v1%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_plan IS NULL OR p_plan NOT IN ('starter','booked') OR p_billing IS NULL
    OR p_billing NOT IN ('monthly','annual') OR p_live_mode IS NULL THEN
    RAISE EXCEPTION 'Invalid offer' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM rmg_private.website_requests_v1 WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = 'P0002'; END IF;
  IF r.status = 'closed' THEN RAISE EXCEPTION 'Request is closed' USING ERRCODE = 'P4090'; END IF;
  IF r.stripe_subscription_id IS NOT NULL AND NOT r.subscription_terminal THEN
    RAISE EXCEPTION 'Request already has a subscription' USING ERRCODE = '23505';
  END IF;
  SELECT * INTO o FROM rmg_private.website_checkout_offers_v1 WHERE request_id = p_id AND NOT withdrawn;
  IF FOUND AND o.plan = p_plan AND o.billing = p_billing AND o.live_mode = p_live_mode
    AND o.expires_at > statement_timestamp() THEN
    RETURN jsonb_build_object('offerId', o.id, 'requestId', p_id, 'plan', o.plan, 'billing', o.billing,
      'liveMode', o.live_mode, 'expiresAt', o.expires_at);
  END IF;
  -- Pinning locks the attempt. Wait for it before testing the price.
  -- Only a verified expiry or a complete Stripe search can retire a pinned attempt.
  PERFORM 1 FROM rmg_private.website_checkout_attempts_v1
    WHERE request_id = p_id AND NOT retired FOR UPDATE;
  IF EXISTS (SELECT 1 FROM rmg_private.website_checkout_attempts_v1 a WHERE a.request_id = p_id
    AND NOT a.retired AND a.price_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Checkout in progress' USING ERRCODE = 'P4090';
  END IF;
  UPDATE rmg_private.website_checkout_attempts_v1 SET retired = true WHERE request_id = p_id AND NOT retired;
  UPDATE rmg_private.website_checkout_offers_v1 SET withdrawn = true WHERE request_id = p_id AND NOT withdrawn;
  INSERT INTO rmg_private.website_checkout_offers_v1(request_id, plan, billing, live_mode, created_by)
    VALUES (p_id, p_plan, p_billing, p_live_mode, actor) RETURNING * INTO o;
  RETURN jsonb_build_object('offerId', o.id, 'requestId', p_id, 'plan', o.plan, 'billing', o.billing,
    'liveMode', o.live_mode, 'expiresAt', o.expires_at);
END $f$;

-- A deadline is a signal to investigate. A session could have completed
-- before expiry with its webhook still pending. Count every unreleased hold.
CREATE OR REPLACE FUNCTION rmg_private.website_founding_taken_v1(p_live_mode boolean)
RETURNS integer LANGUAGE sql STABLE SET search_path TO '' AS $f$
  SELECT count(*)::integer FROM rmg_private.website_founding_slots_v1 s
  WHERE s.live_mode = p_live_mode AND s.released_at IS NULL
$f$;

CREATE OR REPLACE FUNCTION public.rmg_website_checkout_owner_v1(p_request_id uuid, p_action text, p_live_mode boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE actor uuid := rmg_private.website_checkout_actor_v1();
  r rmg_private.website_requests_v1%ROWTYPE; o rmg_private.website_checkout_offers_v1%ROWTYPE;
  a rmg_private.website_checkout_attempts_v1%ROWTYPE; subscribed boolean; cap integer;
BEGIN
  IF p_request_id IS NULL OR p_action IS NULL OR p_action NOT IN ('view','checkout','portal') OR p_live_mode IS NULL THEN
    RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM rmg_private.website_requests_v1 WHERE id = p_request_id AND submitter_id = actor
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not your request' USING ERRCODE = '42501'; END IF;
  subscribed := r.stripe_subscription_id IS NOT NULL AND r.live_mode = p_live_mode;
  SELECT * INTO o FROM rmg_private.website_checkout_offers_v1 WHERE request_id = r.id AND NOT withdrawn AND r.status <> 'closed'
    AND live_mode = p_live_mode AND expires_at > statement_timestamp();
  IF p_action = 'view' THEN
    cap := rmg_private.website_founding_cap_v1();
    RETURN jsonb_build_object('requestId', r.id, 'businessName', r.business_name,
      'offer', CASE WHEN o.id IS NULL OR (r.stripe_subscription_id IS NOT NULL AND NOT r.subscription_terminal) THEN NULL
        ELSE jsonb_build_object('plan', o.plan, 'billing', o.billing, 'expiresAt', o.expires_at) END,
      'subscription', CASE WHEN NOT subscribed THEN NULL ELSE jsonb_build_object('plan', r.subscription_plan,
        'billing', r.subscription_billing, 'status', r.subscription_status, 'active', r.subscription_active AND r.current_period_end > statement_timestamp(),
        'currentPeriodEnd', r.current_period_end) END,
      'hasCustomer', subscribed,
      'founding', jsonb_build_object('cap', cap,
        'left', greatest(cap - rmg_private.website_founding_taken_v1(p_live_mode), 0),
        'reserved', EXISTS (SELECT 1 FROM rmg_private.website_checkout_attempts_v1 x
          JOIN rmg_private.website_founding_slots_v1 s ON s.attempt_id = x.id
          WHERE x.offer_id = o.id AND NOT x.retired AND x.founding AND s.released_at IS NULL
            AND x.checkout_expires_at > statement_timestamp())));
  END IF;
  IF p_action = 'portal' THEN
    IF NOT subscribed THEN RAISE EXCEPTION 'No billing account' USING ERRCODE = 'P0002'; END IF;
    RETURN jsonb_build_object('requestId', r.id, 'customerId', r.stripe_customer_id, 'liveMode', r.live_mode);
  END IF;
  IF r.stripe_subscription_id IS NOT NULL AND NOT r.subscription_terminal THEN
    RAISE EXCEPTION 'Already subscribed' USING ERRCODE = '23505';
  END IF;
  IF o.id IS NULL THEN RAISE EXCEPTION 'No open offer' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO a FROM rmg_private.website_checkout_attempts_v1 WHERE offer_id = o.id AND NOT retired;
  IF NOT FOUND THEN
    INSERT INTO rmg_private.website_checkout_attempts_v1(offer_id, request_id, owner_id, plan, billing, live_mode)
      VALUES (o.id, r.id, actor, o.plan, o.billing, o.live_mode) RETURNING * INTO a;
  END IF;
  RETURN jsonb_build_object('attemptId', a.id, 'requestId', r.id, 'plan', a.plan, 'billing', a.billing,
    'liveMode', a.live_mode, 'expiresAt', a.checkout_expires_at, 'priceId', a.price_id);
END $f$;

-- Server: pin the first verified price for an attempt (first writer wins) and, in the same transaction, decide
-- once whether the attempt is a founding trial. Called just before the Checkout session is created.
CREATE OR REPLACE FUNCTION public.rmg_website_pin_checkout_v2(p_attempt_id uuid, p_actor_id uuid, p_price_id text, p_live_mode boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE a rmg_private.website_checkout_attempts_v1%ROWTYPE; eligible boolean;
BEGIN
  IF p_attempt_id IS NULL OR p_actor_id IS NULL OR p_live_mode IS NULL
    OR p_price_id IS NULL OR p_price_id !~ '^price_[A-Za-z0-9]{1,200}$' THEN
    RAISE EXCEPTION 'Invalid pin' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM rmg_private.website_checkout_attempts_v1 WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR a.owner_id <> p_actor_id OR a.live_mode <> p_live_mode OR a.retired
    OR a.checkout_expires_at <= statement_timestamp() THEN
    RAISE EXCEPTION 'Attempt unavailable' USING ERRCODE = 'P0002';
  END IF;
  IF a.price_id IS NULL THEN
    -- One lock per mode serializes every founding decision, so the count and the reservation cannot interleave.
    -- Lock order everywhere: attempt row, then this lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('website-founding:' || p_live_mode::text, 702929));
    -- One founding spot per guide: none while they hold or have claimed another.
    eligible := rmg_private.website_founding_taken_v1(p_live_mode) < rmg_private.website_founding_cap_v1()
      AND NOT EXISTS (SELECT 1 FROM rmg_private.website_founding_slots_v1 s WHERE s.owner_id = a.owner_id
        AND s.live_mode = p_live_mode AND s.released_at IS NULL);
    IF eligible THEN
      INSERT INTO rmg_private.website_founding_slots_v1(attempt_id, owner_id, request_id, live_mode, hold_until)
        VALUES (a.id, a.owner_id, a.request_id, p_live_mode, a.checkout_expires_at + interval '24 hours');
    END IF;
    UPDATE rmg_private.website_checkout_attempts_v1 SET price_id = p_price_id, founding = eligible
      WHERE id = a.id RETURNING * INTO a;
  END IF;
  RETURN jsonb_build_object('priceId', a.price_id, 'founding', a.founding);
END $f$;

-- Signed expiration is terminal for this attempt, even on a regular plan.
-- A retry after retirement is harmless. Do not silently drop an early notification.
CREATE OR REPLACE FUNCTION public.rmg_website_release_founding_v1(p_attempt_id uuid, p_live_mode boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
BEGIN
  IF p_attempt_id IS NULL OR p_live_mode IS NULL THEN RAISE EXCEPTION 'Invalid release' USING ERRCODE = '22023'; END IF;
  IF public.rmg_website_retire_checkout_v1(p_attempt_id, p_live_mode) THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM rmg_private.website_checkout_attempts_v1
    WHERE id = p_attempt_id AND live_mode = p_live_mode AND NOT retired) THEN
    RAISE EXCEPTION 'Expiry not confirmed yet' USING ERRCODE = '40001';
  END IF;
  RETURN false;
END $f$;

CREATE OR REPLACE FUNCTION public.rmg_website_billing_version_v1(p_attempt_id uuid, p_subscription_id text, p_live_mode boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $f$
  SELECT x.v FROM (
    SELECT 0 AS rank, jsonb_build_object('attemptId', a.id, 'requestId', r.id, 'version', r.billing_version, 'bound', true,
      'plan', a.plan, 'billing', a.billing, 'priceId', a.price_id, 'founding', a.founding) AS v
    FROM rmg_private.website_requests_v1 r JOIN rmg_private.website_checkout_attempts_v1 a ON a.id = r.subscription_attempt_id
    WHERE r.live_mode = p_live_mode AND r.stripe_subscription_id = p_subscription_id
    UNION ALL
    SELECT 1, jsonb_build_object('superseded',true)
    FROM rmg_private.website_billing_events_v1 e
    WHERE e.live_mode = p_live_mode AND e.subscription_id = p_subscription_id
    UNION ALL
    SELECT 2, jsonb_build_object('attemptId', a.id, 'requestId', r.id, 'version', r.billing_version, 'bound', false,
      'plan', a.plan, 'billing', a.billing, 'priceId', a.price_id, 'founding', a.founding)
    FROM rmg_private.website_checkout_attempts_v1 a JOIN rmg_private.website_requests_v1 r ON r.id = a.request_id
    WHERE a.id = p_attempt_id AND a.live_mode = p_live_mode AND a.price_id IS NOT NULL
      AND (r.stripe_subscription_id IS NULL OR r.subscription_terminal)
  ) x ORDER BY x.rank LIMIT 1
$f$;

CREATE INDEX website_events_subscription_v1 ON rmg_private.website_billing_events_v1(live_mode, subscription_id);

CREATE OR REPLACE FUNCTION public.rmg_website_reconcile_subscription_v1(p_attempt_id uuid, p_subscription_id text, p_customer_id text,
  p_status text, p_active boolean, p_period_end timestamptz, p_event_id text, p_event_created bigint,
  p_expected_version bigint, p_live_mode boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE a rmg_private.website_checkout_attempts_v1%ROWTYPE; r rmg_private.website_requests_v1%ROWTYPE;
  bound boolean; terminal boolean;
BEGIN
  IF p_attempt_id IS NULL OR p_subscription_id IS NULL OR p_subscription_id !~ '^sub_[A-Za-z0-9]{1,200}$'
    OR p_customer_id IS NULL OR p_customer_id !~ '^cus_[A-Za-z0-9]{1,200}$'
    OR p_status IS NULL OR p_status NOT IN ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused')
    OR p_event_id IS NULL OR p_event_id !~ '^evt_[A-Za-z0-9]{1,200}$' OR p_event_created IS NULL OR p_event_created <= 0
    OR p_active IS NULL OR p_live_mode IS NULL OR p_expected_version IS NULL OR p_expected_version < 0
    OR (p_active AND (p_status NOT IN ('active','trialing') OR p_period_end IS NULL OR NOT isfinite(p_period_end))) THEN
    RAISE EXCEPTION 'Invalid subscription snapshot' USING ERRCODE = '22023';
  END IF;
  terminal := p_status IN ('canceled','incomplete_expired');
  SELECT * INTO a FROM rmg_private.website_checkout_attempts_v1 WHERE id = p_attempt_id;
  IF NOT FOUND OR a.live_mode <> p_live_mode OR a.price_id IS NULL THEN
    RAISE EXCEPTION 'Attempt mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_active AND p_status = 'trialing' AND NOT a.founding THEN
    RAISE EXCEPTION 'Only founding attempts have a free trial' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM rmg_private.website_requests_v1 WHERE id = a.request_id FOR UPDATE;
  bound := r.stripe_subscription_id IS NOT NULL AND r.stripe_subscription_id = p_subscription_id;
  IF bound THEN
    IF r.live_mode <> p_live_mode OR r.stripe_customer_id <> p_customer_id OR r.subscription_attempt_id <> a.id THEN
      RAISE EXCEPTION 'Binding mismatch' USING ERRCODE = '22023';
    END IF;
  ELSIF r.stripe_subscription_id IS NOT NULL AND NOT r.subscription_terminal THEN
    -- A second paid subscription for one request is reported (webhook fails) for an operator to refund.
    RAISE EXCEPTION 'Request already has a subscription' USING ERRCODE = '23505';
  END IF;
  INSERT INTO rmg_private.website_billing_events_v1(live_mode, event_id, request_id, subscription_id)
    VALUES (p_live_mode, p_event_id, r.id, p_subscription_id) ON CONFLICT (live_mode, event_id) DO NOTHING;
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM rmg_private.website_billing_events_v1 WHERE live_mode = p_live_mode
      AND event_id = p_event_id AND request_id = r.id AND subscription_id = p_subscription_id) THEN
      RAISE EXCEPTION 'Event identity mismatch' USING ERRCODE = '22023';
    END IF;
    RETURN true;
  END IF;
  IF r.billing_version <> p_expected_version THEN
    RAISE EXCEPTION 'Subscription changed; fetch again' USING ERRCODE = '40001';
  END IF;
  -- Each nonduplicate delivery reads current Stripe state AFTER the version.
  -- An older notification can carry the first fresh observation of a failure.
  IF bound AND r.subscription_terminal THEN
    RETURN true;
  END IF;
  UPDATE rmg_private.website_requests_v1 SET
    live_mode = p_live_mode, stripe_customer_id = p_customer_id, stripe_subscription_id = p_subscription_id,
    subscription_attempt_id = a.id, subscription_plan = a.plan, subscription_billing = a.billing,
    subscription_status = p_status, subscription_active = p_active AND NOT terminal, subscription_terminal = terminal,
    current_period_end = p_period_end,
    paid_at = CASE WHEN bound THEN coalesce(r.paid_at, CASE WHEN p_active THEN now() END)
      ELSE CASE WHEN p_active THEN now() END END,
    billing_event_created = CASE WHEN bound THEN greatest(r.billing_event_created, p_event_created) ELSE p_event_created END,
    billing_version = r.billing_version + 1, updated_at = now()
  WHERE id = r.id;
  IF NOT bound THEN
    -- The offer is used up: the owner cannot start a second checkout for it.
    UPDATE rmg_private.website_checkout_attempts_v1 SET retired = true WHERE offer_id = a.offer_id AND NOT retired;
    UPDATE rmg_private.website_checkout_offers_v1 SET withdrawn = true WHERE id = a.offer_id AND NOT withdrawn;
    IF a.founding THEN
      -- Claim once, including a late delivery.
      UPDATE rmg_private.website_founding_slots_v1 SET claimed_at = coalesce(claimed_at, now()), released_at = NULL
        WHERE attempt_id = a.id;
    END IF;
  END IF;
  RETURN true;
END $f$;

CREATE OR REPLACE FUNCTION public.rmg_website_request_queue_v1(p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $f$
BEGIN
  PERFORM rmg_private.website_request_actor_v1(true);
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid queue page' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'plan', r.plan, 'billing', r.billing,
    'businessName', r.business_name, 'state', r.state, 'currentWebsite', r.current_website, 'phone', r.phone,
    'notes', r.notes, 'email', r.email, 'status', r.status, 'createdAt', r.created_at,
    'offer', (SELECT jsonb_build_object('plan', o.plan, 'billing', o.billing, 'expiresAt', o.expires_at)
      FROM rmg_private.website_checkout_offers_v1 o WHERE o.request_id = r.id AND NOT o.withdrawn AND o.expires_at > statement_timestamp()),
    'subscriptionStatus', r.subscription_status, 'subscriptionActive', r.subscription_active AND r.current_period_end > statement_timestamp(),
    'foundingGuide', EXISTS (SELECT 1 FROM rmg_private.website_founding_slots_v1 s
      WHERE s.attempt_id = r.subscription_attempt_id AND s.claimed_at IS NOT NULL)) ORDER BY r.created_at, r.id), '[]')
    FROM (SELECT w.*, u.email::text AS email FROM rmg_private.website_requests_v1 w JOIN auth.users u ON u.id = w.submitter_id
      WHERE w.status NOT IN ('live','closed') ORDER BY w.created_at, w.id LIMIT p_limit OFFSET p_offset) r);
END $f$;

NOTIFY pgrst, 'reload schema';
COMMIT;
