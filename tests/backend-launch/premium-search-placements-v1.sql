BEGIN;
SELECT pg_temp.activate_premium('OR','OG.0000001','sponsor1');
SELECT pg_temp.activate_premium('WA','wa-021@claim:'||repeat('b',64),'sponsor2');
SELECT public.fixture_assert(cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001']))=0,'new sponsored feed defaults closed for an existing paid claim');
UPDATE rmg_private.premium_booking_control_v1 SET sponsored_search_enabled=true;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_premium_booking_v1('OR','OG.0000001') IS NULL
 AND public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001','OG.0000002','OG.0000001','unknown'])=ARRAY['OG.0000001'],
 'paid guide qualifies without URL, unpaid guide excluded, public IDs deduplicated');
SELECT public.fixture_assert(public.rmg_sponsored_search_matches_v1(ARRAY['wa-021','wa-021@claim:'||repeat('c',64),'wa-021@claim:'||repeat('b',64)])
 =ARRAY['wa-021@claim:'||repeat('b',64)],'Washington requires current verified exact version');
SELECT pg_temp.premium_deny('SELECT public.rmg_sponsored_search_matches_v1(array_fill(''OG.0000001''::text,ARRAY[101]))','22023');
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=true;
SELECT public.fixture_assert(cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001']))=0,'test purchase excluded from live');
UPDATE rmg_private.premium_booking_control_v1 SET live_mode=false;
UPDATE rmg_private.premium_bindings_v1 SET paid_until=statement_timestamp()-interval '1 second' WHERE source_id='OG.0000001';
SELECT public.fixture_assert(cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['OG.0000001']))=0,'expiry excludes listing immediately');
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false;
SELECT public.fixture_assert(cardinality(public.rmg_sponsored_search_matches_v1(ARRAY['wa-021@claim:'||repeat('b',64)]))=0,'WA claims availability enforced');
ROLLBACK;
