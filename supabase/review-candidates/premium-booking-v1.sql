-- Apply after version-bound WA claims and claimed-guide-photos-v1 (verified owner resolver).
BEGIN;
CREATE TABLE rmg_private.premium_booking_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false,
 live_mode boolean NOT NULL DEFAULT true
);
INSERT INTO rmg_private.premium_booking_control_v1 DEFAULT VALUES;

-- Keep the provider's exact customer and subscription even after a claim is revoked.
-- A reused claim ID cannot revive a revoked binding or its owner-supplied URL.
CREATE TABLE rmg_private.premium_bindings_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 claim_id uuid NOT NULL, claimant_id uuid NOT NULL, guide_id uuid NOT NULL,
 jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR','WA')), source_id text NOT NULL,
 live_mode boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checkout_expires_at timestamptz NOT NULL DEFAULT date_trunc('second',statement_timestamp()+interval '23 hours'),
 price_id text CHECK (price_id ~ '^price_[A-Za-z0-9]{1,200}$'),
 subscription_id text, customer_id text, active boolean NOT NULL DEFAULT false,
 paid_until timestamptz, terminal boolean NOT NULL DEFAULT false, revoked boolean NOT NULL DEFAULT false,
 event_created bigint NOT NULL DEFAULT 0, version bigint NOT NULL DEFAULT 0,
 booking_url text,
 CHECK ((subscription_id IS NULL)=(customer_id IS NULL)),
 CHECK (subscription_id IS NULL OR price_id IS NOT NULL),
 CHECK (NOT active OR (subscription_id IS NOT NULL AND paid_until IS NOT NULL AND isfinite(paid_until) AND NOT terminal)),
 UNIQUE(live_mode,subscription_id), UNIQUE(live_mode,customer_id)
);
CREATE INDEX premium_bindings_claim_v1 ON rmg_private.premium_bindings_v1(claim_id,jurisdiction,source_id,live_mode) WHERE NOT revoked;
-- Conflicting paid subscriptions are reported to the webhook for investigation.
CREATE UNIQUE INDEX premium_one_subscription_v1 ON rmg_private.premium_bindings_v1(claim_id,jurisdiction,source_id,live_mode)
 WHERE subscription_id IS NOT NULL AND NOT terminal AND NOT revoked;
CREATE TABLE rmg_private.premium_events_v1 (
 live_mode boolean NOT NULL, event_id text NOT NULL, binding_id uuid NOT NULL REFERENCES rmg_private.premium_bindings_v1(id),
 subscription_id text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(live_mode,event_id)
);
ALTER TABLE rmg_private.premium_booking_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.premium_bindings_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.premium_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.premium_booking_control_v1,rmg_private.premium_bindings_v1,rmg_private.premium_events_v1
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.valid_premium_booking_url_v1(u text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 WITH parsed AS (SELECT lower(substring(u FROM '^https://([A-Za-z0-9.-]+)')) AS host)
 SELECT octet_length(u) <= 2048 AND u COLLATE "C" ~ '^[!-~]+$' AND strpos(u,chr(92))=0
  AND u COLLATE "C" ~ '^https://([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}(:443)?([/?#].*)?$'
  AND length(host)<=253 AND host !~ '\.(local|localhost|internal|invalid|test|example|onion)$'
  AND host !~ '(^|\.)home\.arpa$' FROM parsed
$$;
ALTER TABLE rmg_private.premium_bindings_v1 ADD CHECK (
 booking_url IS NULL OR rmg_private.valid_premium_booking_url_v1(booking_url) IS TRUE
);

CREATE FUNCTION rmg_private.revoke_premium_claim_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE rmg_private.premium_bindings_v1 SET revoked=true,booking_url=NULL WHERE claim_id=OLD.id AND NOT revoked;
 RETURN NULL;
END $$;
CREATE TRIGGER revoke_premium_claim_update AFTER UPDATE OF status,guide_id,claimant_id,id ON public.guide_claims
 FOR EACH ROW WHEN (OLD.status='approved' AND (NEW.status IS DISTINCT FROM OLD.status OR
 NEW.guide_id IS DISTINCT FROM OLD.guide_id OR NEW.claimant_id IS DISTINCT FROM OLD.claimant_id OR NEW.id IS DISTINCT FROM OLD.id))
 EXECUTE FUNCTION rmg_private.revoke_premium_claim_v1();
CREATE TRIGGER revoke_premium_claim_delete AFTER DELETE ON public.guide_claims
 FOR EACH ROW EXECUTE FUNCTION rmg_private.revoke_premium_claim_v1();

-- All paid features share this lookup. A guide may leave their booking URL empty.
CREATE FUNCTION rmg_private.active_premium_binding_v1(p_jurisdiction text,p_source_id text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.id FROM rmg_private.premium_bindings_v1 b
 JOIN rmg_private.premium_booking_control_v1 k ON k.singleton AND k.enabled AND k.live_mode=b.live_mode
 JOIN public.guide_claims c ON c.id=b.claim_id AND c.guide_id=b.guide_id AND c.claimant_id=b.claimant_id
 WHERE b.jurisdiction=p_jurisdiction AND b.source_id=p_source_id
  AND c.id=rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id)
  AND b.active AND NOT b.terminal AND NOT b.revoked AND b.paid_until>statement_timestamp()
$$;

CREATE FUNCTION rmg_private.public_premium_booking_v1(p_jurisdiction text,p_source_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.booking_url FROM rmg_private.premium_bindings_v1 b
 WHERE b.id=rmg_private.active_premium_binding_v1(p_jurisdiction,p_source_id)
$$;

CREATE FUNCTION rmg_private.premium_owner_v1(p_action text,p_jurisdiction text,p_source_id text,p_booking_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mode boolean; claim uuid; selected rmg_private.premium_bindings_v1%ROWTYPE;
 entitled boolean; can_checkout boolean; can_manage boolean;
BEGIN
 SELECT live_mode INTO mode FROM rmg_private.premium_booking_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Premium unavailable' USING ERRCODE='P5030'; END IF;
 claim:=rmg_private.approved_owner_claim_for_source_v1(p_jurisdiction,p_source_id,true);
 IF claim IS NULL OR claim IS DISTINCT FROM rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id) THEN
  RAISE EXCEPTION 'Verified owner required' USING ERRCODE='42501';
 END IF;
 -- Serialize access to the effective binding with provider updates and checkout retries.
 SELECT b.* INTO selected FROM rmg_private.premium_bindings_v1 b
 JOIN public.guide_claims c ON c.id=b.claim_id AND c.claimant_id=b.claimant_id AND c.guide_id=b.guide_id
 WHERE b.claim_id=claim AND b.live_mode=mode AND b.jurisdiction=p_jurisdiction AND b.source_id=p_source_id AND NOT b.revoked
 ORDER BY (b.subscription_id IS NOT NULL AND NOT b.terminal) DESC, b.created_at DESC, b.id LIMIT 1 FOR UPDATE OF b;
 entitled:=coalesce(selected.active AND NOT selected.terminal AND selected.paid_until>statement_timestamp(),false);
 can_checkout:=selected.subscription_id IS NULL OR selected.terminal;
 can_manage:=selected.customer_id IS NOT NULL;
 IF p_action='checkout' THEN
  IF NOT can_checkout THEN RAISE EXCEPTION 'Subscription already exists' USING ERRCODE='23505'; END IF;
  IF selected.id IS NULL OR selected.terminal THEN
   INSERT INTO rmg_private.premium_bindings_v1(claim_id,claimant_id,guide_id,jurisdiction,source_id,live_mode)
    SELECT c.id,c.claimant_id,c.guide_id,p_jurisdiction,p_source_id,mode FROM public.guide_claims c WHERE c.id=claim
    RETURNING * INTO STRICT selected;
  END IF;
  RETURN jsonb_build_object('bindingId',selected.id,'expiresAt',selected.checkout_expires_at,'liveMode',mode,'priceId',selected.price_id);
 ELSIF p_action='portal' THEN
  IF NOT can_manage THEN RAISE EXCEPTION 'Billing account unavailable' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('customerId',selected.customer_id,'liveMode',mode);
 ELSIF p_action='save' THEN
  IF NOT entitled THEN RAISE EXCEPTION 'Active Premium required' USING ERRCODE='42501'; END IF;
  IF p_booking_url IS NOT NULL AND rmg_private.valid_premium_booking_url_v1(p_booking_url) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Enter a public HTTPS booking address' USING ERRCODE='22023';
  END IF;
  UPDATE rmg_private.premium_bindings_v1 SET booking_url=p_booking_url WHERE id=selected.id RETURNING * INTO selected;
 ELSIF p_action IS DISTINCT FROM 'get' THEN
  RAISE EXCEPTION 'Unknown Premium operation' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('active',entitled,'bookingUrl',CASE WHEN entitled THEN selected.booking_url END,
                           'checkoutAvailable',can_checkout,'canManageBilling',can_manage);
END $$;

CREATE FUNCTION public.rmg_public_premium_booking_v1(p_jurisdiction text,p_source_id text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.public_premium_booking_v1($1,$2)
$$;
CREATE FUNCTION public.rmg_premium_owner_v1(p_action text,p_jurisdiction text,p_source_id text,p_booking_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.premium_owner_v1($1,$2,$3,$4)
$$;

-- Service-only entry points avoid granting broad private-schema USAGE to service_role.
-- Pin the server-validated catalog price before sending the customer to Stripe. A retry
-- may present a newer catalog price; the binding always returns the original price.
CREATE FUNCTION public.rmg_pin_premium_price_v1(p_binding_id uuid,p_actor_id uuid,p_price_id text,p_live_mode boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pinned text;
BEGIN
 IF p_price_id IS NULL OR p_price_id !~ '^price_[A-Za-z0-9]{1,200}$' THEN
  RAISE EXCEPTION 'Invalid price' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM rmg_private.premium_booking_control_v1 WHERE singleton AND enabled AND live_mode=p_live_mode FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE rmg_private.premium_bindings_v1 b SET price_id=coalesce(b.price_id,p_price_id)
 FROM public.guide_claims c
 WHERE b.id=p_binding_id AND b.live_mode=p_live_mode AND b.claimant_id=p_actor_id
  AND b.claim_id=c.id AND c.claimant_id=p_actor_id AND c.guide_id=b.guide_id
  AND c.id=rmg_private.guide_photo_claim_v1(b.jurisdiction,b.source_id)
  AND b.subscription_id IS NULL AND NOT b.terminal AND NOT b.revoked AND b.checkout_expires_at>statement_timestamp()
 RETURNING b.price_id INTO pinned;
 RETURN pinned;
END $$;

-- Only the server may release an elapsed attempt, after checking Stripe for completed/open sessions.
CREATE FUNCTION public.rmg_expire_premium_checkout_v1(p_binding_id uuid,p_live_mode boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE rmg_private.premium_bindings_v1 SET terminal=true
 WHERE id=p_binding_id AND live_mode=p_live_mode AND checkout_expires_at<=statement_timestamp()
  AND subscription_id IS NULL AND NOT revoked;
 RETURN FOUND;
END $$;

-- Bound subscription identity outranks mutable metadata on provider objects.
CREATE FUNCTION public.rmg_premium_reconcile_version_v1(p_binding_id uuid,p_subscription_id text,p_live_mode boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('bindingId',b.id,'version',b.version,'priceId',b.price_id)
 FROM rmg_private.premium_bindings_v1 b
 WHERE b.live_mode=p_live_mode AND b.price_id IS NOT NULL AND (b.subscription_id=p_subscription_id OR (b.id=p_binding_id AND b.subscription_id IS NULL))
 ORDER BY (b.subscription_id IS NOT NULL) DESC LIMIT 1
$$;

CREATE FUNCTION public.rmg_reconcile_premium_subscription_v1(
 p_binding_id uuid,p_subscription_id text,p_customer_id text,p_event_id text,p_event_created bigint,
 p_active boolean,p_valid_until timestamptz,p_terminal boolean,p_live_mode boolean,p_expected_version bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b rmg_private.premium_bindings_v1%ROWTYPE;
BEGIN
 IF p_subscription_id IS NULL OR p_subscription_id !~ '^sub_[A-Za-z0-9]{1,200}$'
  OR p_customer_id IS NULL OR p_customer_id !~ '^cus_[A-Za-z0-9]{1,200}$'
  OR p_event_id IS NULL OR p_event_id !~ '^evt_[A-Za-z0-9]{1,200}$'
  OR p_event_created IS NULL OR p_event_created<=0 OR p_active IS NULL OR p_terminal IS NULL
  OR p_live_mode IS NULL OR p_expected_version IS NULL OR p_expected_version<0
  OR (p_active AND (p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_terminal)) THEN
  RAISE EXCEPTION 'Invalid subscription snapshot' USING ERRCODE='22023';
 END IF;
 SELECT * INTO b FROM rmg_private.premium_bindings_v1 WHERE id=p_binding_id FOR UPDATE;
 IF NOT FOUND OR b.price_id IS NULL OR b.live_mode<>p_live_mode OR (b.subscription_id IS NOT NULL AND
  (b.subscription_id<>p_subscription_id OR b.customer_id<>p_customer_id)) THEN
  RAISE EXCEPTION 'Binding mismatch' USING ERRCODE='22023';
 END IF;
 INSERT INTO rmg_private.premium_events_v1(live_mode,event_id,binding_id,subscription_id)
 VALUES(p_live_mode,p_event_id,b.id,p_subscription_id) ON CONFLICT(live_mode,event_id) DO NOTHING;
 IF NOT FOUND THEN
  IF NOT EXISTS(SELECT 1 FROM rmg_private.premium_events_v1 WHERE live_mode=p_live_mode AND event_id=p_event_id
    AND binding_id=b.id AND subscription_id=p_subscription_id) THEN
   RAISE EXCEPTION 'Event identity mismatch' USING ERRCODE='22023';
  END IF;
  RETURN true;
 END IF;
 IF b.version<>p_expected_version THEN RAISE EXCEPTION 'Subscription changed; fetch again' USING ERRCODE='40001'; END IF;
 IF b.terminal OR (p_event_created<b.event_created AND NOT p_terminal) THEN RETURN true; END IF;
 UPDATE rmg_private.premium_bindings_v1 SET subscription_id=p_subscription_id,customer_id=p_customer_id,
  active=p_active,paid_until=CASE WHEN p_active THEN p_valid_until END, terminal=p_terminal,
  event_created=greatest(b.event_created,p_event_created),version=b.version+1
 WHERE id=b.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION rmg_private.valid_premium_booking_url_v1(text),rmg_private.revoke_premium_claim_v1(),
 rmg_private.active_premium_binding_v1(text,text),rmg_private.public_premium_booking_v1(text,text),
 public.rmg_public_premium_booking_v1(text,text),rmg_private.premium_owner_v1(text,text,text,text),
 public.rmg_premium_owner_v1(text,text,text,text),public.rmg_pin_premium_price_v1(uuid,uuid,text,boolean),public.rmg_expire_premium_checkout_v1(uuid,boolean),public.rmg_premium_reconcile_version_v1(uuid,text,boolean),
 public.rmg_reconcile_premium_subscription_v1(uuid,text,text,text,bigint,boolean,timestamptz,boolean,boolean,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.public_premium_booking_v1(text,text),public.rmg_public_premium_booking_v1(text,text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION rmg_private.premium_owner_v1(text,text,text,text),public.rmg_premium_owner_v1(text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_pin_premium_price_v1(uuid,uuid,text,boolean),public.rmg_expire_premium_checkout_v1(uuid,boolean),public.rmg_premium_reconcile_version_v1(uuid,text,boolean),
 public.rmg_reconcile_premium_subscription_v1(uuid,text,text,text,bigint,boolean,timestamptz,boolean,boolean,bigint) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
