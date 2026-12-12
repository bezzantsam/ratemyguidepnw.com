-- Use a disposable, synthetic launch fixture. The transaction rolls back.
BEGIN;
CREATE TEMP TABLE survey_fixture (name text PRIMARY KEY, value jsonb);
GRANT SELECT ON survey_fixture TO anon,authenticated;
GRANT INSERT ON survey_fixture TO authenticated;
INSERT INTO survey_fixture VALUES ('survey','{"version":2,"answers":{
 "target_species":{"state":"answered","value":["Halibut","Lingcod","Rockfish","Sturgeon","Walleye"]},
 "boat_cover":{"state":"answered","value":true},"boat_heat":{"state":"answered","value":false},
 "boat_seating":{"state":"answered","value":3},"boat_comfort":{"state":"not_applicable"},
 "forward_sonar":{"state":"answered","value":"used"},"forward_sonar_skill":{"state":"answered","value":4},
 "forward_sonar_explanation":{"state":"answered","value":2}}}');
SELECT public.fixture_assert(rmg_private.valid_trip_responses(value),'complete extended survey validates') FROM survey_fixture;
SELECT public.fixture_assert(bool_and(NOT rmg_private.valid_trip_responses(
 jsonb_build_object('version',2,'answers',bad))), 'SQL rejects invalid species, ratings, personal fields and sonar combinations')
FROM (VALUES ('{"target_species":{"state":"answered","value":["Halibut","Halibut"]}}'::jsonb),
 ('{"target_species":{"state":"answered","value":["Unknown","Lingcod"]}}'),('{"target_species":{"state":"answered","value":[]}}'),
 ('{"target_species":{"state":"answered","value":[null]}}'),('{"target_species":{"state":"answered","value":["unlisted"]}}'),
 ('{"boat_heat":{"state":"answered","value":"no"}}'),('{"boat_comfort":{"state":"answered","value":6}}'),
 ('{"forward_sonar":{"state":"answered","value":"maybe"}}'),('{"forward_sonar_skill":{"state":"answered","value":3}}'),
 ('{"forward_sonar":{"state":"answered","value":"unused"},"forward_sonar_explanation":{"state":"not_applicable"}}'),
 ('{"free_text":{"state":"answered","value":"unlisted"}}')) invalid(bad);
SELECT public.fixture_assert(NOT rmg_private.valid_trip_responses(jsonb_set(value,'{version}','1')),
 'foreign fields rejected in legacy envelope') FROM survey_fixture;
SELECT public.fixture_assert(NOT has_function_privilege('authenticated','rmg_private.retain_trip_details_v2()','EXECUTE'),
 'revision trigger has no client execution grant');

INSERT INTO auth.users(id,email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000701',now());
INSERT INTO public.guides(id,slug,full_name,listing_status) VALUES
 ('10000000-0000-0000-0000-000000000701','survey-fixture','Survey fixture','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES ('OR','OG.0000701','10000000-0000-0000-0000-000000000701',now(),'synthetic survey test');
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000701',true);
INSERT INTO survey_fixture SELECT 'review',public.rmg_submit_review_v3(
 'OR','OG.0000701',5::smallint,NULL,true,'Synthetic survey review',true,'none',value,NULL,'{}')
 FROM survey_fixture WHERE name='survey';
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews
 WHERE id=(SELECT (value->>'id')::uuid FROM survey_fixture WHERE name='review')
 AND trip_responses=(SELECT value FROM survey_fixture WHERE name='survey')), 'anonymous review view returns the full survey');

SET LOCAL ROLE authenticated;
SELECT public.rmg_submit_revision_v3((value->>'id')::uuid,4::smallint,NULL,NULL,'Synthetic legacy edit',true,'none',
 '{"version":1,"answers":{"target_species":{"state":"answered","value":"coho"},"dog_present":{"state":"answered","value":false}}}',
 false,NULL,'{}') FROM survey_fixture WHERE name='review';
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews
 WHERE id=(SELECT (value->>'id')::uuid FROM survey_fixture WHERE name='review') AND quality=4
 AND trip_responses @> (SELECT value FROM survey_fixture WHERE name='survey')
 AND trip_responses#>'{answers,dog_present,value}'='false'), 'older editor retains all new answers and multi-species');

SET LOCAL ROLE authenticated;
SELECT public.rmg_submit_revision_v3((value->>'id')::uuid,3::smallint,NULL,NULL,'Synthetic survey update',true,'none',
 '{"version":2,"answers":{"target_species":{"state":"answered","value":["Walleye"]},"forward_sonar":{"state":"not_applicable"}}}',
 false,NULL,'{}') FROM survey_fixture WHERE name='review';
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews
 WHERE id=(SELECT (value->>'id')::uuid FROM survey_fixture WHERE name='review') AND quality=3
 AND trip_responses='{"version":2,"answers":{"target_species":{"state":"answered","value":["Walleye"]},"forward_sonar":{"state":"not_applicable"}}}'),
 'version-aware edit replaces selected targets and removes old boat and sonar ratings');

SET LOCAL ROLE authenticated;
SELECT public.rmg_submit_revision_v3((value->>'id')::uuid,3::smallint,NULL,NULL,'Synthetic clear',true,'none',
 '{"version":2,"answers":{}}',false,NULL,'{}') FROM survey_fixture WHERE name='review';
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews
 WHERE id=(SELECT (value->>'id')::uuid FROM survey_fixture WHERE name='review')
 AND trip_responses='{"version":2,"answers":{}}'), 'author can clear all optional trip details');
ROLLBACK;
