-- Use a disposable, synthetic launch fixture with review-guide-smoked-v1 installed. The transaction rolls back.
BEGIN;
SELECT public.fixture_assert(bool_and(rmg_private.valid_trip_responses(jsonb_build_object('version',3,'answers',good))),
 'yes, no, not sure and unanswered are accepted, alongside catch care')
FROM (VALUES ('{"guide_smoked":{"state":"answered","value":"yes"}}'::jsonb),('{"guide_smoked":{"state":"answered","value":"no"}}'),
 ('{"guide_smoked":{"state":"answered","value":"unsure"},"catch_iced":{"state":"not_applicable"},"catch_care":{"state":"answered","value":4}}'),
 ('{}')) valid(good);
SELECT public.fixture_assert(bool_and(NOT rmg_private.valid_trip_responses(jsonb_build_object('version',version,'answers',bad))),
 'other values, not applicable and older versions are refused')
FROM (VALUES (3,'{"guide_smoked":{"state":"answered","value":"maybe"}}'::jsonb),(3,'{"guide_smoked":{"state":"answered","value":true}}'),
 (3,'{"guide_smoked":{"state":"not_applicable"}}'),(3,'{"catch_care":{"state":"not_applicable"}}'),
 (2,'{"guide_smoked":{"state":"answered","value":"no"}}'),(1,'{"guide_smoked":{"state":"answered","value":"no"}}')) invalid(version,bad);
SELECT public.fixture_assert(NOT has_function_privilege('authenticated','rmg_private.retain_trip_details_v2()','EXECUTE')
 AND NOT has_function_privilege('anon','rmg_private.valid_trip_responses(jsonb)','EXECUTE'),'private functions keep their grants');

CREATE TEMP TABLE smoke_fixture (id uuid);
GRANT SELECT,INSERT ON smoke_fixture TO authenticated;
GRANT SELECT ON smoke_fixture TO anon;
INSERT INTO auth.users(id,email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000702',now());
INSERT INTO public.guides(id,slug,full_name,listing_status) VALUES
 ('10000000-0000-0000-0000-000000000702','smoke-fixture','Smoke fixture','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES ('OR','OG.0000702','10000000-0000-0000-0000-000000000702',now(),'synthetic smoking answer test');
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000702',true);
INSERT INTO smoke_fixture SELECT (public.rmg_submit_review_v3('OR','OG.0000702',5::smallint,NULL,true,'Synthetic review',true,'none',
 '{"version":3,"answers":{"guide_smoked":{"state":"answered","value":"unsure"}}}',NULL,'{}')->>'id')::uuid;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews WHERE id=(SELECT id FROM smoke_fixture)
 AND trip_responses#>>'{answers,guide_smoked,value}'='unsure'),'a not sure answer is stored as given');
SET LOCAL ROLE authenticated;
SELECT public.rmg_submit_revision_v3(id,4::smallint,NULL,NULL,'Synthetic older edit',true,'none',
 '{"version":2,"answers":{"boat_heat":{"state":"answered","value":true}}}',false,NULL,'{}') FROM smoke_fixture;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews WHERE id=(SELECT id FROM smoke_fixture) AND quality=4
 AND trip_responses='{"version":3,"answers":{"guide_smoked":{"state":"answered","value":"unsure"},"boat_heat":{"state":"answered","value":true}}}'),
 'an older editor that does not know the question keeps the answer');
SET LOCAL ROLE authenticated;
SELECT public.rmg_submit_revision_v3(id,4::smallint,NULL,NULL,'Synthetic clear',true,'none','{"version":3,"answers":{}}',false,NULL,'{}') FROM smoke_fixture;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM public.public_angler_reviews WHERE id=(SELECT id FROM smoke_fixture)
 AND trip_responses='{"version":3,"answers":{}}'),'the author can clear the answer');
ROLLBACK;
