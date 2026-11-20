-- Run with psql -X -v ON_ERROR_STOP=1 --single-transaction.
-- Use a direct owner session. Inputs are psql variables, quoted as SQL literals.
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';

SELECT set_config('rmg.revoke_source', :'source_id', true) AS revoke_source,
       set_config('rmg.revoke_claim', :'claim_id', true) AS revoke_claim,
       set_config('rmg.revoke_operator', :'operator_id', true) AS revoke_operator,
       set_config('rmg.revoke_reason', :'reason', true) AS revoke_reason \gset

DO $$
<<revoke_claim>>
DECLARE
  source_id text := current_setting('rmg.revoke_source');
  claim_id uuid := current_setting('rmg.revoke_claim')::uuid;
  operator_id uuid := current_setting('rmg.revoke_operator')::uuid;
  reason text := btrim(current_setting('rmg.revoke_reason'));
  guide_id uuid;
  claimant_id uuid;
  audit_id uuid;
BEGIN
  IF current_user <> session_user OR current_user IN ('anon','authenticated','service_role','authenticator')
    OR EXISTS (SELECT 1 FROM pg_class c
      WHERE c.oid IN ('public.guide_claims'::regclass, 'public.moderation_audit'::regclass)
        AND NOT pg_has_role(current_user,c.relowner,'USAGE'))
  THEN RAISE EXCEPTION 'Direct database owner session required' USING ERRCODE='42501'; END IF;

  IF source_id !~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$' OR length(source_id)>64
    OR length(reason) NOT BETWEEN 20 AND 350
    OR reason !~ '[^[:space:]]' OR reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'Exact Oregon source and reason required' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM public.site_admins a JOIN auth.users u ON u.id=a.user_id
    WHERE a.user_id=operator_id AND u.email_confirmed_at IS NOT NULL
      AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
    FOR SHARE OF a,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified moderator required for audit attribution' USING ERRCODE='42501'; END IF;

  -- Same gate -> guide -> claim order as v1 writes. Remediation can run while claims are paused.
  PERFORM 1 FROM rmg_private.claim_control_v1 WHERE singleton FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim control is absent'; END IF;
  SELECT m.guide_id INTO guide_id FROM rmg_private.guide_identity_map m
    WHERE m.jurisdiction='OR' AND m.source_id=revoke_claim.source_id;
  PERFORM 1 FROM public.guides g WHERE g.id=guide_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exact Oregon listing not mapped' USING ERRCODE='P0002'; END IF;
  PERFORM 1 FROM rmg_private.guide_identity_map m
    WHERE m.jurisdiction='OR' AND m.source_id=revoke_claim.source_id AND m.guide_id=revoke_claim.guide_id
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exact Oregon mapping changed' USING ERRCODE='P0002'; END IF;

  SELECT c.claimant_id INTO claimant_id FROM public.guide_claims c
    WHERE c.id=claim_id AND c.guide_id=revoke_claim.guide_id AND c.status='approved' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expected claim is no longer approved for this source' USING ERRCODE='P0001'; END IF;
  IF claimant_id=operator_id THEN RAISE EXCEPTION 'Independent moderator required' USING ERRCODE='42501'; END IF;

  UPDATE public.guide_claims SET status='denied' WHERE id=claim_id;
  INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
    VALUES (operator_id,'claim',claim_id,'approved','denied',format('Revoked %s: %s',source_id,reason))
    RETURNING id INTO audit_id;
  RAISE NOTICE 'Claim % revoked for % (audit %)',claim_id,source_id,audit_id;
END
$$;
