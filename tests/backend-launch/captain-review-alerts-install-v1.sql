-- Runs in a freshly cloned local PG17 rehearsal DB. Authenticated review writes are real.
\set ON_ERROR_STOP on
SELECT public.fixture_assert(to_regclass('rmg_private.wa_listed_claim_bindings_v1') IS NULL
 AND to_regprocedure('rmg_private.wa_listed_claim_binding_v1(text,uuid)') IS NULL,
 'Oregon installation starts without Washington claim relations or resolver');
SELECT md5('alert-911-exact-listing')||md5('alert-911-hash') AS wa_digest \gset
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(
 jsonb_build_object('sourceId','wa-911','sourceKeySha256',md5('alert-911-source')||md5('alert-911-identity'),'listingSha256',:'wa_digest','holdReason',NULL)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
INSERT INTO auth.users(id,email_confirmed_at)
 SELECT ('a1100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,now() FROM generate_series(1,3)n;
INSERT INTO public.guides(id,slug,full_name,listing_status)
 SELECT ('a2200000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'alert-rehearsal-'||n,'Guide '||n,'published' FROM generate_series(1,3)n;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 SELECT 'OR','OG.999991'||n,('a2200000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,now(),'Synthetic reviewed source' FROM generate_series(1,3)n;
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES
 ('a2200000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','approved') RETURNING id AS or_claim \gset
SELECT review_identity AS wa_guide,source_id||'@catalog:'||listing_sha256 AS wa_source FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-911' \gset
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES
 (:'wa_guide','a1100000-0000-4000-8000-000000000003','approved') RETURNING id AS wa_claim \gset
BEGIN;
\i :alerts_sql
COMMIT;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'or_claim')
 AND NOT EXISTS(SELECT 1 FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'wa_claim'),
 'preexisting approved Oregon claimant captured; raw Washington approval has no captain provenance');
SELECT since AS or_since FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'or_claim' \gset
CREATE FUNCTION pg_temp.post(n int,j text,s text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claim.sub','a1100000-0000-4000-8000-'||lpad(n::text,12,'0'),true);
 RETURN public.rmg_instant_review_v1('submit_review',gen_random_uuid(),jsonb_build_object('p_jurisdiction',j,'p_source_id',s,
  'p_quality',4,'p_body','Independent synthetic review','p_firsthand',true,'p_relationship','none'));
END $$;
SET ROLE authenticated;
SELECT pg_temp.post(1,'WA',:'wa_source') AS captain_to_wa \gset
SELECT pg_temp.post(2,'WA',:'wa_source') AS ordinary_to_wa \gset
SELECT pg_temp.post(3,'OR','OG.9999912') AS wa_before \gset
RESET ROLE;
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES
 ('a2200000-0000-4000-8000-000000000003','a1100000-0000-4000-8000-000000000001','approved');
SELECT public.fixture_assert((SELECT count(*)=3 FROM public.reviews r WHERE status='published'
 AND id IN ((:'captain_to_wa'::jsonb->>'id')::uuid,(:'ordinary_to_wa'::jsonb->>'id')::uuid,(:'wa_before'::jsonb->>'id')::uuid)),
 'Oregon captain, ordinary reviewer and unverified Washington claimant can all publish normally');
INSERT INTO rmg_private.review_alert_worker_v1(key_digest) VALUES(sha256(convert_to(repeat('f',64),'UTF8')));
SET ROLE anon;
SELECT public.rmg_lease_review_alert_v1(repeat('f',64)) AS lease \gset
SELECT public.fixture_assert(:'lease'::jsonb->>'review'=:'captain_to_wa'::jsonb->>'id'
 AND :'lease'::jsonb->'authors'='[{"state":"OR","source":"OG.9999911"}]'::jsonb
 AND :'lease'::jsonb->'target'=jsonb_build_object('state','WA','source','wa-911','kind','catalog','version',:'wa_digest')
 AND public.rmg_lease_review_alert_v1(repeat('f',64)) IS NULL,
 'Oregon captain reviewing current Washington guide leases exactly once with only prior approved provenance');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.captain_review_alerts_v1
 WHERE review_id IN ((:'ordinary_to_wa'::jsonb->>'id')::uuid,(:'wa_before'::jsonb->>'id')::uuid)),
 'ordinary Washington reviews and unsupported Washington claims create no alerts');
BEGIN;
\i :claims_wa
COMMIT;
INSERT INTO rmg_private.wa_listed_claim_bindings_v1(claim_id,source_id,listing_sha256,guide_id,verification_kind,verification_reference,verified_at)
 VALUES(:'wa_claim','wa-911',:'wa_digest',:'wa_guide','verified-first-party','Synthetic version-bound proof',now());
\i :alerts_wa
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'wa_claim'),
 'closed Washington claims cannot seed captain receipts even with a verified row');
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
\i :alerts_wa
SELECT since AS wa_since FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'wa_claim' \gset
\i :alerts_wa
SELECT public.fixture_assert((SELECT since=:'or_since'::timestamptz FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'or_claim')
 AND (SELECT since=:'wa_since'::timestamptz FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=:'wa_claim')
 AND (SELECT rmg_private.alert_context_v1(r) IS NULL FROM public.reviews r WHERE r.id=(:'wa_before'::jsonb->>'id')::uuid),
 'bridge and repeated reconciliation preserve Oregon and WA receipts without retroactive eligibility');
SET ROLE authenticated;
SELECT pg_temp.post(3,'OR','OG.9999913') AS wa_after \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT (rmg_private.alert_context_v1(r)->'authors')=
 jsonb_build_array(jsonb_build_object('state','WA','source','wa-911','kind','catalog','version',:'wa_digest'))
 FROM public.reviews r WHERE r.id=(:'wa_after'::jsonb->>'id')::uuid),
 'verified Washington captain review after exact bridge receipt qualifies');
UPDATE rmg_private.wa_listed_claim_bindings_v1 SET listing_sha256=repeat('c',64) WHERE claim_id=:'wa_claim';
SELECT public.fixture_assert((SELECT rmg_private.alert_context_v1(r) IS NULL FROM public.reviews r WHERE r.id=(:'wa_after'::jsonb->>'id')::uuid),
 'changed Washington proof cannot be delivered');
