-- Run after the installer in a disposable database with the standard backend fixtures.
BEGIN;
CREATE FUNCTION pg_temp.actor(n integer) RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-'||lpad(n::text,12,'0'),true)
$$;
CREATE FUNCTION pg_temp.fails(command text, expected text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE command;
  RETURN false;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE = expected;
END $$;
INSERT INTO public.guides(id,slug,full_name,listing_status)
VALUES ('90000000-0000-4000-8000-000000000101','fixture-direct-contact','Fixture directory listing','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
VALUES ('OR','OG.9999101.F&F','90000000-0000-4000-8000-000000000101',now(),'Synthetic directory fixture');
INSERT INTO rmg_private.wa_catalog_review_targets_v1(source_id,source_key_sha256,listing_sha256,requested_hold_reason,hold_reason)
VALUES ('wa-99101',repeat('b',64),repeat('a',64),'ambiguous_current_wa_listing','ambiguous_current_wa_listing'),
       ('wa-99102',repeat('d',64),repeat('c',64),'current_listing_not_distinct_in_directory','current_listing_not_distinct_in_directory');
UPDATE rmg_private.listing_suggestion_control_v1 SET enabled=false WHERE singleton;
CREATE TEMP VIEW other_data AS SELECT jsonb_build_object(
  'guides',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.guides g),
  'claims',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.guide_claims c),
  'reviews',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.reviews r),
  'suggestions_open',(SELECT enabled FROM rmg_private.listing_suggestion_control_v1 WHERE singleton)
) AS snapshot;
CREATE TEMP TABLE baseline AS SELECT snapshot FROM other_data;
SELECT public.fixture_assert(NOT EXISTS (
  SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(name)
  WHERE has_table_privilege(name,'rmg_private.profile_direct_contact_v1','SELECT,INSERT,UPDATE,DELETE')
     OR has_function_privilege(name,'rmg_private.profile_verification_source_v1(text,text)','EXECUTE')),
  'client roles have no direct access to the personal verifier records');
SELECT public.fixture_assert((SELECT relrowsecurity FROM pg_class WHERE oid='rmg_private.profile_direct_contact_v1'::regclass)
  AND NOT has_function_privilege('anon','public.rmg_profile_verifier_v1()','EXECUTE')
  AND NOT has_function_privilege('anon','public.rmg_set_profile_verification_v1(text,text,boolean)','EXECUTE'),
  'RLS enabled and anonymous permissions limited to the boolean read');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT public.rmg_profile_verification_v1('OR','OG.9999101.F&F')
  AND NOT public.rmg_profile_verification_v1('WA','wa-99101'), 'both listings start unconfirmed');
RESET ROLE;
INSERT INTO rmg_private.listing_verifiers_v1 VALUES ('00000000-0000-0000-0000-000000000003');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(3);
SELECT public.fixture_assert(NOT public.rmg_profile_verifier_v1() AND
  pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',true)$q$,'42501'),
  'enrollment without a site admin role cannot confirm');
RESET ROLE;
UPDATE rmg_private.listing_verifiers_v1 SET user_id='00000000-0000-0000-0000-000000000004';
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(5);
SELECT public.fixture_assert(NOT public.rmg_profile_verifier_v1() AND
  pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('WA','wa-99101',true)$q$,'42501'),
  'a different site admin cannot confirm');
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(public.rmg_profile_verifier_v1(), 'the designated site admin can act with suggestions paused');
SELECT public.fixture_assert(pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('OR','wa-99101',true)$q$,'P0002')
  AND pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('OR','OG.9999999',true)$q$,'P0002')
  AND pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('WA','wa-99102',true)$q$,'P0002'),
  'database rejects wrong-state, unknown and noncanonical sources');
SELECT public.fixture_assert(public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',true), 'confirm exact Oregon listing');
SELECT public.fixture_assert(public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',true), 'confirm retry succeeds');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_profile_verification_v1('OR','OG.9999101.F&F')
  AND NOT public.rmg_profile_verification_v1('WA','wa-99101'), 'anonymous reads isolate the two listings');
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(public.rmg_set_profile_verification_v1('WA','wa-99101',true),
  'direct contact can be confirmed independently of the Washington review lane');
SELECT pg_temp.actor(5);
SELECT public.fixture_assert(pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',false)$q$,'42501'),
  'a different admin cannot remove the confirmation');
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=2 AND bool_and(confirmed_by='00000000-0000-0000-0000-000000000004'::uuid)
  FROM rmg_private.profile_direct_contact_v1), 'only two exact private records exist after retry');
UPDATE auth.users SET is_anonymous=true WHERE id='00000000-0000-0000-0000-000000000004';
SET LOCAL ROLE authenticated;
SELECT pg_temp.actor(4);
SELECT public.fixture_assert(NOT public.rmg_profile_verifier_v1(), 'anonymous-auth account loses verifier capability');
RESET ROLE;
UPDATE auth.users SET is_anonymous=false WHERE id='00000000-0000-0000-0000-000000000004';
INSERT INTO rmg_private.listing_verifiers_v1 VALUES ('00000000-0000-0000-0000-000000000005');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(NOT public.rmg_profile_verifier_v1() AND
  pg_temp.fails($q$SELECT public.rmg_set_profile_verification_v1('WA','wa-99101',false)$q$,'42501'),
  'a second verifier enrollment prevents attribution of personal endorsements');
RESET ROLE;
DELETE FROM rmg_private.listing_verifiers_v1 WHERE user_id='00000000-0000-0000-0000-000000000005';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(NOT public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',false), 'remove Oregon confirmation');
SELECT public.fixture_assert(NOT public.rmg_set_profile_verification_v1('OR','OG.9999101.F&F',false), 'remove retry succeeds');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT public.rmg_profile_verification_v1('OR','OG.9999101.F&F')
  AND public.rmg_profile_verification_v1('WA','wa-99101'), 'public removal affects only the selected state and listing');
RESET ROLE;
SELECT public.fixture_assert((SELECT before.snapshot=after.snapshot FROM baseline before CROSS JOIN other_data after),
  'directory status, claims, reviews and suggestion gate retain the original values');
ROLLBACK;
