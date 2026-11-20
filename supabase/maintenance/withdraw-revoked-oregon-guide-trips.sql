-- Run with psql -X -v ON_ERROR_STOP=1 --single-transaction.
-- Use a direct owner session. Inputs are psql variables, quoted as SQL literals.
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';

SELECT set_config('rmg.withdraw_source', :'source_id', true) AS withdraw_source,
       set_config('rmg.withdraw_claim', :'claim_id', true) AS withdraw_claim,
       set_config('rmg.withdraw_operator', :'operator_id', true) AS withdraw_operator,
       set_config('rmg.withdraw_reason', :'reason', true) AS withdraw_reason,
       set_config('rmg.withdraw_proposal', :'proposal_id', true) AS withdraw_proposal,
       set_config('rmg.withdraw_version', :'version', true) AS withdraw_version \gset

DO $$
<<withdraw_trips>>
DECLARE
  source_id text := current_setting('rmg.withdraw_source');
  claim_id uuid := current_setting('rmg.withdraw_claim')::uuid;
  operator_id uuid := current_setting('rmg.withdraw_operator')::uuid;
  reason text := btrim(current_setting('rmg.withdraw_reason'));
  proposal_id uuid := current_setting('rmg.withdraw_proposal')::uuid;
  expected_version integer := current_setting('rmg.withdraw_version')::integer;
  guide_id uuid;
  claimant_id uuid;
  audit_id uuid;
BEGIN
  IF current_user <> session_user OR current_user IN ('anon','authenticated','service_role','authenticator')
    OR EXISTS (SELECT 1 FROM pg_class c
      WHERE c.oid IN ('public.guide_claims'::regclass, 'public.moderation_audit'::regclass,
                         'rmg_private.guide_offerings_publications_v1'::regclass)
        AND NOT pg_has_role(current_user,c.relowner,'USAGE'))
  THEN RAISE EXCEPTION 'Direct database owner session required' USING ERRCODE='42501'; END IF;

  IF source_id !~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$' OR length(source_id)>64 OR expected_version<1
    OR length(reason) NOT BETWEEN 20 AND 300
    OR reason !~ '[^[:space:]]' OR reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'Exact Oregon source and reason required' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM public.site_admins a JOIN auth.users u ON u.id=a.user_id
    WHERE a.user_id=operator_id AND u.email_confirmed_at IS NOT NULL
      AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
    FOR SHARE OF a,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified moderator required for audit attribution' USING ERRCODE='42501'; END IF;

  -- Same offerings gate -> claim gate -> guide lock order as moderator publication.
  PERFORM 1 FROM rmg_private.guide_offerings_control_v1 WHERE singleton FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offerings control is absent'; END IF;
  PERFORM 1 FROM rmg_private.claim_control_v1 WHERE singleton FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim control is absent'; END IF;
  SELECT m.guide_id INTO guide_id FROM rmg_private.guide_identity_map m
    WHERE m.jurisdiction='OR' AND m.source_id=withdraw_trips.source_id;
  PERFORM 1 FROM public.guides g WHERE g.id=guide_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exact Oregon listing not mapped' USING ERRCODE='P0002'; END IF;
  PERFORM 1 FROM rmg_private.guide_identity_map m
    WHERE m.jurisdiction='OR' AND m.source_id=withdraw_trips.source_id AND m.guide_id=withdraw_trips.guide_id
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exact Oregon mapping changed' USING ERRCODE='P0002'; END IF;

  SELECT c.claimant_id INTO claimant_id FROM public.guide_claims c
    WHERE c.id=claim_id AND c.guide_id=withdraw_trips.guide_id AND c.status='denied' FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.moderation_audit a WHERE a.target_type='claim' AND a.target_id=claim_id
      AND a.old_status='approved' AND a.new_status='denied'
  ) THEN RAISE EXCEPTION 'Audited revoked claim required for this source' USING ERRCODE='P0001'; END IF;
  IF claimant_id=operator_id THEN RAISE EXCEPTION 'Independent moderator required' USING ERRCODE='42501'; END IF;

  DELETE FROM rmg_private.guide_offerings_publications_v1 pub
    USING rmg_private.guide_offerings_proposals_v1 p
    WHERE pub.guide_id=withdraw_trips.guide_id AND pub.source_id=withdraw_trips.source_id
      AND pub.proposal_id=withdraw_trips.proposal_id AND pub.version=expected_version
      AND p.id=pub.proposal_id AND p.guide_id=pub.guide_id AND p.source_id=pub.source_id
      AND p.claim_id=withdraw_trips.claim_id AND p.status='approved' AND p.published_version=pub.version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected revoked-claim publication is no longer current' USING ERRCODE='P0001';
  END IF;

  -- The claim remains denied. Record the publication action against its claim audit trail.
  INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
    VALUES (operator_id,'claim',claim_id,'denied','denied',
            format('Withdrew mistaken-identity trips for %s, proposal %s version %s: %s',
                   source_id,proposal_id,expected_version,reason))
    RETURNING id INTO audit_id;
  RAISE NOTICE 'Publication withdrawn for % (proposal %, version %, audit %)',
               source_id,proposal_id,expected_version,audit_id;
END
$$;
