BEGIN;
CREATE FUNCTION pg_temp.owner_capabilities(j text DEFAULT 'OR',s text DEFAULT 'OG.0000001') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_premium_owner_links_v1('get',j,s)
$$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT public.fixture_assert(pg_temp.owner_capabilities() @> '{"repliesEnabled":false,"searchEnabled":false,"active":false,"checkoutAvailable":true}',
 'verified free owner sees closed optional capabilities');
RESET ROLE;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=true;
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.owner_capabilities() @> '{"repliesEnabled":false,"searchEnabled":false}',
 'reply switch alone cannot advertise a closed review lane');
RESET ROLE;
UPDATE rmg_private.launch_control SET enabled=true;
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.owner_capabilities() @> '{"repliesEnabled":true,"searchEnabled":false}'
 AND pg_temp.owner_capabilities('WA','wa-021@claim:'||repeat('b',64)) @> '{"repliesEnabled":false,"searchEnabled":false}',
 'Oregon and Washington each require a current review target');
RESET ROLE;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.premium_booking_control_v1 SET sponsored_search_enabled=true;
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.owner_capabilities('WA','wa-021@claim:'||repeat('b',64)) @>
 '{"repliesEnabled":true,"searchEnabled":true,"active":false}', 'verified WA free owner sees available benefits before subscribing');
RESET ROLE;
UPDATE rmg_private.premium_review_reply_control_v1 SET enabled=false;
SELECT pg_temp.activate_premium('OR','OG.0000001','capabilities');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(public.rmg_premium_owner_links_v1('website','OR','OG.0000001','https://captain.example.com')
 @> '{"active":true,"websiteUrl":"https://captain.example.com","repliesEnabled":false,"searchEnabled":true}',
 'paid owner receives independent capabilities on a successful edit');
SELECT public.fixture_assert(NOT (public.rmg_premium_owner_v1('get','OR','OG.0000001') ?| ARRAY['repliesEnabled','searchEnabled']),
 'legacy booking-only owner response retains original fields');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_capabilities()','42501');
SET LOCAL ROLE anon;
SELECT pg_temp.premium_deny('SELECT pg_temp.owner_capabilities()','42501');
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('OR','OG.0000001')
 = '{"bookingUrl":null,"websiteUrl":"https://captain.example.com"}'::jsonb,'guest projection exposes only configured guide destinations');
ROLLBACK;
