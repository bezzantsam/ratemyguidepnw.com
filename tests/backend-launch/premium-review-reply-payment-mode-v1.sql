-- Exercise a populated pre-upgrade database, both payment modes, and an idempotent replay.
\set ON_ERROR_STOP on
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=true;
UPDATE rmg_private.premium_booking_control_v1 SET sponsored_search_enabled=true;
UPDATE public.guide_claims SET status='approved' WHERE id='20000000-0000-0000-0000-000000000002';
UPDATE public.reviews SET status='published',published_at=now() WHERE id='30000000-0000-0000-0000-000000000002';
SELECT review_identity AS wa_guide,'wa-021@claim:'||listing_sha256 AS wa_owner,
 'wa-021@catalog:'||listing_sha256 AS wa_source FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
INSERT INTO public.reviews(id,guide_id,author_id,quality,intensity,would_book_again,body,status,published_at)
 VALUES('30000000-0000-0000-0000-000000000021',:'wa_guide','00000000-0000-0000-0000-000000000001',4,4,true,'Synthetic WA reply test','published',now()),
 ('30000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',3,4,true,'Synthetic unresolved reply test','published',now());

CREATE FUNCTION pg_temp.pay(j text,s text,actor uuid,live boolean,suffix text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE checkout jsonb; binding uuid;
BEGIN
 UPDATE rmg_private.premium_booking_control_v1 SET live_mode=live;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 SET LOCAL ROLE authenticated;
 checkout:=public.rmg_premium_owner_v1('checkout',j,s);
 IF (checkout->>'liveMode')::boolean IS DISTINCT FROM live THEN RAISE EXCEPTION 'Wrong checkout mode'; END IF;
 binding:=(checkout->>'bindingId')::uuid;
 RESET ROLE;
 SET LOCAL ROLE service_role;
 PERFORM public.rmg_pin_premium_price_v1(binding,actor,'price_modeFixture',live);
 PERFORM public.rmg_reconcile_premium_subscription_v1(binding,'sub_'||suffix,'cus_'||suffix,'evt_'||suffix,
  100,true,now()+interval '1 year',false,live,0);
 RESET ROLE;
 RETURN binding;
END $$;
CREATE FUNCTION pg_temp.or_replies() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_public_guide_review_replies_v1('OR','OG.0000001','OG.0000001',
  ARRAY['30000000-0000-0000-0000-000000000001'::uuid])->'items'
$$;
CREATE FUNCTION pg_temp.or_reply(body text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_manage_guide_review_reply_v1('OR','OG.0000001','OG.0000001','30000000-0000-0000-0000-000000000001',body)
$$;
SELECT pg_temp.pay('OR','OG.0000001','00000000-0000-0000-0000-000000000005',false,'modeCollision') AS sandbox_binding \gset
SET ROLE authenticated;
SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT pg_temp.or_reply('Sandbox-only legacy reply');
SELECT public.rmg_premium_owner_links_v1('booking','OR','OG.0000001','https://sandbox.example.com');
RESET ROLE;
SELECT pg_temp.pay('OR','OG.0000002','00000000-0000-0000-0000-000000000001',true,'or2');
SET ROLE authenticated;
SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
SELECT public.rmg_manage_guide_review_reply_v1('OR','OG.0000002','OG.0000002','30000000-0000-0000-0000-000000000002','Live-only legacy reply');
RESET ROLE;
SELECT pg_temp.pay('WA',:'wa_owner','00000000-0000-0000-0000-000000000005',true,'waMode');
SET ROLE authenticated;
SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT public.rmg_manage_guide_review_reply_v1('WA',:'wa_source',:'wa_owner','30000000-0000-0000-0000-000000000021','Indeterminate legacy reply');
RESET ROLE;
SELECT pg_temp.pay('WA',:'wa_owner','00000000-0000-0000-0000-000000000005',false,'waMode');
INSERT INTO rmg_private.premium_guide_review_replies_v1(review_id,claim_id,claimant_id,jurisdiction,source_id,body)
 VALUES('30000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000005','OR','OG.0000019','Unmatched legacy reply');

\ir ../../supabase/review-candidates/premium-review-reply-payment-mode-v1.sql
SELECT public.fixture_assert((SELECT count(*)=4 AND count(*) FILTER (WHERE live_mode AND body='Live-only legacy reply')=1
 AND count(*) FILTER (WHERE NOT live_mode AND body='Sandbox-only legacy reply')=1
 AND count(*) FILTER (WHERE live_mode IS NULL)=2 FROM rmg_private.premium_guide_review_replies_v1),
 'upgrade retains all legacy replies and assigns only mode-proven rows');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
SET ROLE anon;
SELECT public.fixture_assert(pg_temp.or_replies()='[]'::jsonb
 AND public.rmg_public_premium_links_v1('OR','OG.0000001') IS NULL
 AND cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001']))=0,
 'switching to live hides sandbox links, placements, and replies');
SELECT public.fixture_assert(public.rmg_public_guide_review_replies_v1('OR','OG.0000002','OG.0000002',
 ARRAY['30000000-0000-0000-0000-000000000002'::uuid])#>>'{items,0,body}'='Live-only legacy reply'
 AND public.rmg_public_guide_review_replies_v1('WA',:'wa_source',:'wa_owner',
 ARRAY['30000000-0000-0000-0000-000000000021'::uuid])->'items'='[]',
 'historical live reply stays available while ambiguous WA reply stays private');
RESET ROLE;
SELECT pg_temp.pay('OR','OG.0000001','00000000-0000-0000-0000-000000000005',true,'modeCollision') AS live_binding \gset
SET ROLE service_role;
SELECT public.fixture_assert(public.rmg_premium_reconcile_version_v1(NULL,'sub_modeCollision',true)->>'bindingId'=:'live_binding'
 AND public.rmg_premium_reconcile_version_v1(NULL,'sub_modeCollision',false)->>'bindingId'=:'sandbox_binding'
 AND :'sandbox_binding'<>:'live_binding','same customer, subscription and event IDs remain disjoint between Stripe modes');
RESET ROLE;
SET ROLE anon;
SELECT public.fixture_assert(pg_temp.or_replies()='[]'
 AND public.rmg_public_premium_links_v1('OR','OG.0000001')='{"bookingUrl":null,"websiteUrl":null}'::jsonb
 AND public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001'])=ARRAY['OG.0000001'],
 'first paid live entitlement enables placement while all test-authored content stays out of live');
RESET ROLE;
SET ROLE authenticated;
SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT pg_temp.or_reply('Live reply');
SELECT public.rmg_premium_owner_links_v1('website','OR','OG.0000001','https://live.example.com');
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false;
SELECT public.fixture_assert(pg_temp.or_replies()#>>'{0,body}'='Sandbox-only legacy reply'
 AND public.rmg_public_premium_links_v1('OR','OG.0000001')='{"bookingUrl":"https://sandbox.example.com","websiteUrl":null}'::jsonb,
 'switching back restores sandbox reply and exact sandbox links');
SET ROLE authenticated;
SELECT pg_temp.or_reply(NULL);
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
SELECT public.fixture_assert(pg_temp.or_replies()#>>'{0,body}'='Live reply','removing a sandbox reply preserves the live reply');
\ir ../../supabase/review-candidates/premium-review-reply-payment-mode-v1.sql
SELECT public.fixture_assert((SELECT count(*)=2 FROM rmg_private.premium_guide_review_replies_v1 WHERE live_mode IS NULL),
 'idempotent replay retains quarantined rows');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false;
SET ROLE authenticated;
SELECT pg_temp.or_reply('Restored sandbox reply');
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
BEGIN;
UPDATE public.reviews SET status='rejected' WHERE id='30000000-0000-0000-0000-000000000001';
SELECT public.fixture_assert(pg_temp.or_replies()='[]','moderation takedown hides the live reply');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false;
SELECT public.fixture_assert(pg_temp.or_replies()='[]','moderation takedown hides sandbox projection');
DELETE FROM public.reviews WHERE id IN ('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000021');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.premium_guide_review_replies_v1
 WHERE review_id IN ('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000021')),'review deletion removes both paid-mode replies and any quarantined reply');
ROLLBACK;
