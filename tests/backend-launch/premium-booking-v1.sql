BEGIN;
CREATE FUNCTION pg_temp.owner(action text,url text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_premium_owner_v1(action,'OR','OG.0000001',url)
$$;
CREATE FUNCTION pg_temp.published() RETURNS text LANGUAGE sql AS $$
 SELECT public.rmg_public_premium_booking_v1('OR','OG.0000001')
$$;
CREATE FUNCTION pg_temp.snapshot(binding uuid,e text,t bigint,ver bigint,on_now boolean,
 terminal boolean DEFAULT false,deadline timestamptz DEFAULT now()+interval '1 year',live boolean DEFAULT false,
 sub text DEFAULT 'sub_oregon',customer text DEFAULT 'cus_oregon') RETURNS boolean LANGUAGE sql AS $$
 SELECT public.rmg_reconcile_premium_subscription_v1(binding,sub,customer,e,t,on_now,deadline,terminal,live,ver)
$$;
SELECT public.fixture_assert((SELECT bool_and(relrowsecurity AND NOT has_table_privilege('anon',oid,'SELECT')
 AND NOT has_table_privilege('authenticated',oid,'UPDATE') AND NOT has_table_privilege('service_role',oid,'INSERT'))
 FROM pg_class WHERE relnamespace='rmg_private'::regnamespace AND relname IN ('premium_bindings_v1','premium_events_v1','premium_booking_control_v1')),
 'raw billing rows never available through API roles');
SET LOCAL ROLE anon;
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('get')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT public.rmg_premium_reconcile_version_v1(NULL,'sub_example')$q$,'42501');
SELECT public.fixture_assert(pg_temp.published() IS NULL,'anonymous exact lookup starts empty');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('get')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('checkout')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('portal')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.snapshot(gen_random_uuid(),'evt_a',100,0,true)$q$,'42501');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT pg_temp.premium_deny($q$SELECT public.rmg_premium_owner_v1('checkout','OR','OG.0000002')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('save','https://booking.example.com')$q$,'42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('portal')$q$,'P0002');
SELECT public.fixture_assert(pg_temp.owner('get')='{"active":false,"bookingUrl":null,"checkoutAvailable":true,"canManageBilling":false}'::jsonb,
 'verified owner can start checkout and cannot publish until paid');
SELECT pg_temp.owner('checkout') AS checkout \gset
SELECT public.fixture_assert(pg_temp.owner('checkout')=:'checkout'::jsonb AND (:'checkout'::jsonb->>'liveMode')::boolean=false
 AND (:'checkout'::jsonb->>'expiresAt')::timestamptz BETWEEN now()+interval '22 hours' AND now()+interval '24 hours',
 'consecutive requests reuse the exact idempotency binding and Stripe session deadline');
SELECT (:'checkout'::jsonb->>'bindingId')::uuid AS abandoned \gset
SELECT pg_temp.premium_deny(format('SELECT public.rmg_pin_premium_price_v1(%L,%L,%L,false)',:'abandoned',
 '00000000-0000-0000-0000-000000000005','price_cheap'),'42501');
SELECT pg_temp.premium_deny(format('SELECT public.rmg_expire_premium_checkout_v1(%L,false)',:'abandoned'),'42501');
SET LOCAL ROLE service_role;
SELECT public.fixture_assert(NOT public.rmg_expire_premium_checkout_v1(:'abandoned',false),'even trusted retirement cannot release a live Checkout attempt');
RESET ROLE;
UPDATE rmg_private.premium_bindings_v1 SET checkout_expires_at=now()-interval '1 second' WHERE id=:'abandoned';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.owner('checkout')->>'bindingId'=:'abandoned','elapsed checkout waits for trusted Stripe confirmation before a second attempt');
SET LOCAL ROLE service_role;
SELECT public.fixture_assert(NOT public.rmg_expire_premium_checkout_v1(:'abandoned',true)
 AND public.rmg_expire_premium_checkout_v1(:'abandoned',false),'only matching mode may retire an abandoned checkout');
SET LOCAL ROLE authenticated;
SELECT (pg_temp.owner('checkout')->>'bindingId')::uuid AS binding \gset
SELECT public.fixture_assert(:'binding'<>:'abandoned','provider-confirmed expiry permits a fresh attempt');
SET LOCAL ROLE service_role;
SELECT public.fixture_assert(public.rmg_premium_reconcile_version_v1(:'binding','sub_oregon') IS NULL,
 'unsigned owner checkout cannot supply a price or a fulfillable subscription binding');
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_unpinned',100,0,true)$q$,:'binding'),'22023');
SELECT public.fixture_assert(public.rmg_pin_premium_price_v1(:'binding','00000000-0000-0000-0000-000000000002','price_bad',false) IS NULL
 AND public.rmg_pin_premium_price_v1(:'binding','00000000-0000-0000-0000-000000000005','price_bad',true) IS NULL,
 'pin requires the exact verified owner and matching Stripe mode');
SELECT public.fixture_assert(public.rmg_pin_premium_price_v1(:'binding','00000000-0000-0000-0000-000000000005','price_original',false)='price_original',
 'authorized server locks the original price');
SELECT public.fixture_assert(public.rmg_pin_premium_price_v1(:'binding','00000000-0000-0000-0000-000000000005','price_new',false)='price_original',
 'rotated deployment cannot replace the original price');
SELECT public.fixture_assert(public.rmg_premium_reconcile_version_v1(:'binding','sub_oregon')=
 jsonb_build_object('bindingId',:'binding'::uuid,'version',0,'priceId','price_original'),'unbound checkout resolved only from metadata hint');
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_mode',100,0,true,false,now(),true)$q$,:'binding'),'22023');
SELECT pg_temp.snapshot(:'binding','evt_initial',100,0,true);
SELECT pg_temp.snapshot(:'binding','evt_initial',100,0,true);
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_concurrent',100,0,false)$q$,:'binding'),'40001');
SELECT public.fixture_assert(public.rmg_premium_reconcile_version_v1(gen_random_uuid(),'sub_oregon')=
 jsonb_build_object('bindingId',:'binding'::uuid,'version',1,'priceId','price_original'),'provider subscription overrides changed metadata and retries deduplicate');
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_badcustomer',101,1,true,false,now(),false,'sub_oregon','cus_wrong')$q$,:'binding'),'22023');
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_badsub',101,1,true,false,now(),false,'sub_wrong','cus_oregon')$q$,:'binding'),'22023');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert((pg_temp.owner('get')->>'active')::boolean AND pg_temp.published() IS NULL
 AND pg_temp.owner('portal')='{"customerId":"cus_oregon","liveMode":false}'::jsonb,'eligible owner has paid access and private billing account; URL is optional');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('checkout')$q$,'23505');
SELECT pg_temp.premium_deny(format('SELECT pg_temp.owner(%L,%L)','save',u),'22023') FROM unnest(ARRAY[
 'http://book.example.com','https://who@book.example.com','https://book.example.com:8443/path',
 'https://user:pass@example.com/book','https://localhost/','https://127.1','https://0x7f.0x1',
 'https://[::1]/book','https://book.local','https://not.home.arpa','https://internal.test',
 'https://book.example.com'||chr(92)||'@other.example','https://book.example.com/'||chr(10),'https://book.example.com/'||repeat('x',2049)
]) u;
SELECT pg_temp.owner('save','https://booking.example.com/path?trip=2#reserve');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.published()='https://booking.example.com/path?trip=2#reserve'
 AND public.rmg_public_premium_booking_v1('OR','OG.0000002') IS NULL
 AND public.rmg_public_premium_booking_v1('WA','OG.0000001') IS NULL,'anonymous visitor receives only the exact guide-owned URL');
SET LOCAL ROLE authenticated;
SELECT pg_temp.owner('save',NULL);
SELECT public.fixture_assert(pg_temp.published() IS NULL,'owner can remove the URL');
SELECT pg_temp.owner('save','https://book.example.com:443/');
SET LOCAL ROLE service_role;
SELECT pg_temp.snapshot(:'binding','evt_concurrent',100,1,false);
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.owner('get')='{"active":false,"bookingUrl":null,"checkoutAvailable":false,"canManageBilling":true}'::jsonb
 AND pg_temp.published() IS NULL,'failed payment hides URL and existing subscription cannot start another Checkout');
SET LOCAL ROLE service_role;
SELECT pg_temp.snapshot(:'binding','evt_recovered',100,2,true);
SELECT pg_temp.snapshot(:'binding','evt_stale',99,3,false);
RESET ROLE;
SELECT public.fixture_assert(pg_temp.published() IS NOT NULL AND (SELECT version=3 FROM rmg_private.premium_bindings_v1 WHERE id=:'binding'),
 'same-second recovery uses fresh state and CAS; older updates are ignored');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
SELECT public.fixture_assert(pg_temp.published() IS NULL,'test mode purchase never qualifies under production billing control');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false,enabled=false;
SELECT public.fixture_assert(pg_temp.published() IS NULL,'closed rollout blocks public receipt');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.owner('get')$q$,'P5030');
UPDATE rmg_private.premium_booking_control_v1 SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=false;
SELECT public.fixture_assert(pg_temp.published() IS NULL,'global claims off closes visibility');
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE auth.users SET deleted_at=now() WHERE id='00000000-0000-0000-0000-000000000005';
SELECT public.fixture_assert(pg_temp.published() IS NULL,'account deletion immediately hides public link');
UPDATE auth.users SET deleted_at=NULL,email_confirmed_at=NULL WHERE id='00000000-0000-0000-0000-000000000005';
SELECT public.fixture_assert(pg_temp.published() IS NULL,'unconfirmed owner loses eligibility');
UPDATE auth.users SET email_confirmed_at=now() WHERE id='00000000-0000-0000-0000-000000000005';
UPDATE public.guides SET listing_status='draft' WHERE id='10000000-0000-0000-0000-000000000001';
SELECT public.fixture_assert(pg_temp.published() IS NULL,'unpublished Oregon listing drops instantly');
UPDATE public.guides SET listing_status='published' WHERE id='10000000-0000-0000-0000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.snapshot(:'binding','evt_expires',110,3,true,false,now()-interval '1 second');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.published() IS NULL AND (pg_temp.owner('get')->>'active')::boolean=false,'paid-through boundary applies without another webhook');
SET LOCAL ROLE service_role;
SELECT pg_temp.snapshot(:'binding','evt_deleted',109,4,false,true);
SELECT pg_temp.snapshot(:'binding','evt_resurrection',125,5,true);
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.published() IS NULL AND (pg_temp.owner('get')->>'checkoutAvailable')::boolean,'terminal subscription cannot reactivate and owner may subscribe again');
SELECT (pg_temp.owner('checkout')->>'bindingId')::uuid AS renewed \gset
SELECT public.fixture_assert(:'renewed'<>:'binding','new subscription gets a different checkout binding');
SET LOCAL ROLE service_role;
SELECT public.rmg_pin_premium_price_v1(:'renewed','00000000-0000-0000-0000-000000000005','price_new',false);
SELECT pg_temp.premium_deny(format($q$SELECT pg_temp.snapshot(%L,'evt_initial',125,0,true,false,now(),false,'sub_renewed','cus_renewed')$q$,:'renewed'),'22023');
SELECT pg_temp.snapshot(:'renewed','evt_renewed',130,0,true,false,now()+interval '1 year',false,'sub_renewed','cus_renewed');
SET LOCAL ROLE authenticated;
SELECT pg_temp.owner('save','https://renewed.example.com');
RESET ROLE;
UPDATE public.guide_claims SET status='denied' WHERE id='20000000-0000-0000-0000-000000000001';
UPDATE public.guide_claims SET status='approved' WHERE id='20000000-0000-0000-0000-000000000001';
SELECT public.fixture_assert(pg_temp.published() IS NULL AND NOT EXISTS(SELECT 1 FROM rmg_private.premium_bindings_v1
 WHERE claim_id='20000000-0000-0000-0000-000000000001' AND (NOT revoked OR booking_url IS NOT NULL)),
 'revocation permanently detaches historical subscriptions and destinations even on reused approved claim');
SELECT pg_temp.activate_premium('WA','wa-021@claim:'||repeat('b',64),'washington') AS wa_binding \gset
SET LOCAL ROLE authenticated;
SELECT public.rmg_premium_owner_v1('save','WA','wa-021@claim:'||repeat('b',64),'https://wa.example.com/booking');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_premium_booking_v1('WA','wa-021@claim:'||repeat('b',64))='https://wa.example.com/booking'
 AND public.rmg_public_premium_booking_v1('WA','wa-021') IS NULL
 AND public.rmg_public_premium_booking_v1('WA','wa-021@claim:'||repeat('c',64)) IS NULL,'Washington requires exact current version');
RESET ROLE;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false;
SELECT public.fixture_assert(public.rmg_public_premium_booking_v1('WA','wa-021@claim:'||repeat('b',64)) IS NULL,'WA rollout gate closes visibility');
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_listed_claim_bindings_v1 SET verified_at=NULL,verification_kind=NULL,verification_reference=NULL WHERE source_id='wa-021';
SELECT public.fixture_assert(public.rmg_public_premium_booking_v1('WA','wa-021@claim:'||repeat('b',64)) IS NULL,'WA approval alone cannot replace version-bound claim proof');
ROLLBACK;
