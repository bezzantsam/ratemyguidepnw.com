BEGIN;
SELECT pg_temp.activate_premium('OR','OG.0000001','websiteor');
SELECT pg_temp.activate_premium('WA','wa-021@claim:'||repeat('b',64),'websitewa');
CREATE FUNCTION pg_temp.owner_link(action text,url text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_premium_owner_links_v1(action,'OR','OG.0000001',url)
$$;
CREATE FUNCTION pg_temp.links() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_public_premium_links_v1('OR','OG.0000001')
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT public.fixture_assert(pg_temp.owner_link('get')->'websiteUrl'='null','existing binding starts without a website');
SELECT public.rmg_premium_owner_v1('save','OR','OG.0000001','https://guide.com/book');
SELECT public.fixture_assert(pg_temp.owner_link('website','https://guide.com')->>'bookingUrl'='https://guide.com/book','website edit retains original booking URL');
SELECT public.fixture_assert(public.rmg_premium_owner_v1('save','OR','OG.0000001','https://book.guide.com')->'websiteUrl' IS NULL,
 'booking-only RPC retains private response shape');
SELECT public.fixture_assert(pg_temp.links()=jsonb_build_object('bookingUrl','https://book.guide.com','websiteUrl','https://guide.com'),
 'legacy booking edits preserve the website');
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_link(''website'',''https://user@guide.com'')','22023');
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_link(''other'',null)','22023');
SELECT public.fixture_assert(pg_temp.owner_link('booking',NULL)->>'websiteUrl'='https://guide.com','clearing booking preserves website');
SELECT public.fixture_assert(pg_temp.links()=jsonb_build_object('websiteUrl','https://guide.com','bookingUrl',NULL),'website-only listing');
SELECT pg_temp.owner_link('booking','https://guide.com');
SELECT public.fixture_assert(pg_temp.links()->'websiteUrl'='null','duplicate link withheld publicly');
SELECT public.fixture_assert(pg_temp.owner_link('get')->>'websiteUrl'='https://guide.com','owner can still edit duplicate');
SELECT public.fixture_assert(pg_temp.owner_link('website',NULL)->>'bookingUrl'='https://guide.com','clearing website preserves booking');
SELECT pg_temp.owner_link('website','https://guide.com/home');
SELECT public.rmg_premium_owner_links_v1('website','WA','wa-021@claim:'||repeat('b',64),'https://guide.com/wa');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_link(''website'',NULL)','42501');
SET LOCAL ROLE anon;
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_link(''get'')','42501');
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA','wa-021@claim:'||repeat('b',64))->>'websiteUrl'='https://guide.com/wa'
 AND public.rmg_public_premium_links_v1('WA','wa-021') IS NULL,'WA exact version required for guest website');
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET enabled=false;
SELECT public.fixture_assert(pg_temp.links() IS NULL,'pilot gate removes both links');
UPDATE rmg_private.premium_booking_control_v1 SET enabled=true;
UPDATE rmg_private.premium_bindings_v1 SET paid_until=now()-interval '1 hour' WHERE jurisdiction='OR';
SELECT public.fixture_assert(pg_temp.links() IS NULL,'expiry removes both links');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_link(''website'',''https://guide.com/new'')','42501');
RESET ROLE;
UPDATE public.guide_claims SET status='denied' WHERE id='20000000-0000-0000-0000-000000000021';
SELECT public.fixture_assert((SELECT revoked AND website_url IS NULL FROM rmg_private.premium_bindings_v1 WHERE jurisdiction='WA'),
 'claim revocation erases owner-supplied website');
ROLLBACK;
