-- Disposable PostgreSQL fixture on the current production migration lineage.
BEGIN;
\ir premium-booking-helpers-v1.sql
INSERT INTO public.guides(id,slug,full_name,listing_status)
 VALUES('10000000-0000-0000-0000-000000000900','fixture-premium-or','Synthetic Oregon control','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000900','10000000-0000-0000-0000-000000000900',now(),'Synthetic local Oregon source');
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-900','sourceKeySha256',repeat('5',64),'listingSha256',repeat('6',64),'holdReason',NULL)));
SELECT 'wa-900@claim:'||repeat('6',64) AS wa_source \gset
CREATE FUNCTION pg_temp.wa_source() RETURNS text LANGUAGE sql AS $$ SELECT 'wa-900@claim:'||repeat('6',64) $$;
SELECT public.fixture_assert(public.rmg_claim_availability_v1('WA',:'wa_source')='{"available":false}'::jsonb,'closed by default');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.premium_booking_control_v1 SET enabled=true,live_mode=false,sponsored_search_enabled=true;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=true;
INSERT INTO auth.users(id,email_confirmed_at) VALUES('00000000-0000-0000-0000-000000000905',now());
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_claim_availability_v1('WA',:'wa_source')='{"available":true}'::jsonb
 AND public.rmg_claim_availability_v1('WA','wa-900')='{"available":false}'::jsonb, 'only exact Washington listing version becomes claimable');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000905';
SELECT (public.rmg_submit_claim_v1('WA',:'wa_source','Test owner','Test company','Offline synthetic business identity proof.')->>'id')::uuid AS cid \gset
SELECT public.fixture_assert(public.rmg_claim_status_v1('WA',:'wa_source')='{"status":"pending"}'::jsonb,'applicant sees private pending status');
SELECT pg_temp.premium_deny($q$SELECT public.rmg_premium_owner_v1('checkout','WA',pg_temp.wa_source())$q$,'42501');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000004';
SELECT pg_temp.premium_deny(format($q$SELECT public.rmg_decide_claim_v1(%L,true,'Independent approval attempt for fixture')$q$,:'cid'),'P0001');
RESET ROLE;
SELECT rmg_private.verify_wa_listed_claim_v1(:'cid','wa-900',repeat('6',64),'verified-first-party','Disposable first party proof fixture');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(public.rmg_decide_claim_v1(:'cid',true,'Independent moderator approved exact fixture after proof')->>'status'='approved','independent moderator approves only after trusted proof');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000905';
SELECT public.fixture_assert(public.rmg_premium_owner_links_v1('get','WA',:'wa_source') @>
 '{"active":false,"repliesEnabled":true,"searchEnabled":true,"checkoutAvailable":true}','verified WA owner is eligible before payment');
RESET ROLE;
SELECT public.fixture_assert(NOT has_function_privilege('authenticated','rmg_private.premium_verified_claim_v1(text,text)','EXECUTE')
 AND NOT has_function_privilege('anon','rmg_private.premium_verified_claim_v1(text,text)','EXECUTE'), 'private resolver has no direct client grants');
SELECT pg_temp.activate_premium('WA',:'wa_source','newwa','00000000-0000-0000-0000-000000000905') AS binding \gset
INSERT INTO public.guide_claims(guide_id,claimant_id,status)
 VALUES('10000000-0000-0000-0000-000000000900','00000000-0000-0000-0000-000000000905','approved');
SELECT pg_temp.activate_premium('OR','OG.0000900','sameor','00000000-0000-0000-0000-000000000905');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(public.rmg_premium_owner_links_v1('website','WA',:'wa_source','https://fixture.example.com/wa') @>
 '{"active":true,"websiteUrl":"https://fixture.example.com/wa"}','WA paid owner can save website in test mode');
SELECT public.rmg_premium_owner_links_v1('booking','OR','OG.0000900','https://fixture.example.com/or');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000006';
SELECT pg_temp.premium_deny($q$SELECT public.rmg_premium_owner_links_v1('website','WA',pg_temp.wa_source(),'https://other.example.com')$q$,'42501');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',:'wa_source') =
 '{"websiteUrl":"https://fixture.example.com/wa","bookingUrl":null}'::jsonb
 AND public.rmg_public_premium_links_v1('WA','wa-900') IS NULL
 AND public.rmg_public_premium_links_v1('WA','wa-900@claim:'||repeat('e',64)) IS NULL
 AND public.rmg_public_premium_links_v1('OR',:'wa_source') IS NULL,'anonymous WA exact link; bare, stale and cross-state targets excluded');
RESET ROLE;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false;
SELECT public.fixture_assert(public.rmg_claim_availability_v1('WA',:'wa_source')='{"available":false}'::jsonb
 AND public.rmg_public_premium_links_v1('WA',:'wa_source') IS NULL
 AND public.rmg_public_premium_links_v1('OR','OG.0000900')->>'bookingUrl'='https://fixture.example.com/or','WA pause hides WA links and leaves Oregon paid profile working');
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',:'wa_source')->>'websiteUrl'='https://fixture.example.com/wa','WA resume preserves owner data');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',:'wa_source') IS NULL,'test entitlement never grants a live benefit');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false;
UPDATE auth.users SET deleted_at=now() WHERE id='00000000-0000-0000-0000-000000000905';
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',:'wa_source') IS NULL,'soft-deleted claimant disappears from public Premium');
UPDATE auth.users SET deleted_at=NULL WHERE id='00000000-0000-0000-0000-000000000905';
UPDATE public.guide_claims SET status='denied' WHERE id=:'cid';
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',:'wa_source') IS NULL
 AND (SELECT revoked AND website_url IS NULL FROM rmg_private.premium_bindings_v1 WHERE id=:'binding'),'ownership revocation removes holder benefits and erases stored website');
ROLLBACK;
