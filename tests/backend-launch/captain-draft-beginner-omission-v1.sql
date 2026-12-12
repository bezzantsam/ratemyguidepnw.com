-- Local synthetic OR fixture. Every write exercises the authenticated owner/reviewer RPCs.
BEGIN;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic beginner retention');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;

CREATE FUNCTION pg_temp.publish(draft jsonb,revision integer) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source jsonb:='{"jurisdiction":"OR","sourceId":"OG.0000001"}'; saved jsonb; proposal jsonb;
BEGIN
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 saved:=public.rmg_guide_offerings_authorized_v1('owner_save',source||jsonb_build_object('expectedRevision',revision-1,'draft',draft));
 proposal:=public.rmg_guide_offerings_authorized_v1('owner_submit',source||jsonb_build_object('expectedRevision',revision));
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
 PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
  'proposalId',proposal#>'{proposal,id}','approve',true,'reason','Synthetic independent approval'));
 RETURN saved->'draft';
END $$;
-- Capture key presence as well as its JSON value so a persisted null cannot pass as Skip.
CREATE FUNCTION pg_temp.answer(features jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT CASE WHEN coalesce(features ? 'beginnerFriendly',false) THEN features->'beginnerFriendly' ELSE '"omitted"'::jsonb END
$$;
CREATE FUNCTION pg_temp.answers(doc jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_agg(pg_temp.answer(item->'tripFeatures') ORDER BY item->>'id') FROM jsonb_array_elements(doc->'offerings') t(item)
$$;
CREATE FUNCTION pg_temp.profile() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}')->'profile'
$$;
CREATE FUNCTION pg_temp.captain_answers() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_agg(pg_temp.answer(item->'trip') ORDER BY (item#>>'{trip,months,0}')::integer)
 FROM jsonb_array_elements(public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items') t(item)
$$;

SELECT '{"id":"p1","vesselId":"v1","title":"Original trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
 "species":["Sturgeon"],"months":[6],"bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":["downriggers"],
 "tripFeatures":{"beginnerFriendly":false,"price":{"cents":50000,"basis":"per_person"}}}'::jsonb AS first_trip,
 '{"id":"v1","label":"First vessel","type":"Ocean charter boat","covered":true,"heated":false,"maxAnglers":6,"fishCare":["Icing"]}'::jsonb AS first_vessel \gset
SELECT jsonb_build_object(
 'offerings',jsonb_build_array(:'first_trip'::jsonb,(:'first_trip'::jsonb)||'{"id":"p2","vesselId":"v2","months":[9],
 "tripFeatures":{"beginnerFriendly":true,"price":{"cents":50000,"basis":"per_person"}}}'::jsonb),
 'vessels',jsonb_build_array(:'first_vessel'::jsonb,(:'first_vessel'::jsonb)||'{"id":"v2","label":"Second vessel"}'::jsonb)) AS original \gset
SELECT jsonb_set(jsonb_set(:'original'::jsonb#-'{offerings,0,tripFeatures,beginnerFriendly}'#-'{offerings,1,tripFeatures,beginnerFriendly}',
 '{offerings,0,title}','"Updated title"'),'{offerings,1,tripFeatures,price,cents}','55000') AS partial,
 :'original'::jsonb#-'{offerings,0,tripFeatures}'#-'{offerings,1,tripFeatures}' AS whole \gset

SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(:'original',1) AS initial_saved \gset
RESET ROLE;
SELECT jsonb_object_agg(offering_id,jsonb_build_array(facts,owner_facts)) AS baseline FROM rmg_private.equipment_trip_scopes_v1 \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'initial_saved')='[false,true]' AND pg_temp.answers(pg_temp.profile())='[false,true]'
 AND pg_temp.captain_answers()='[false,true]','original approved No and Yes appear as typed booleans in the draft, anonymous profile and captain evidence');

SET LOCAL ROLE authenticated;
SAVEPOINT other_edit;
SELECT pg_temp.publish(:'partial',2) AS nested_saved \gset
SET LOCAL ROLE anon;
SELECT jsonb_build_object('draft',pg_temp.answers(:'nested_saved'),'profile',pg_temp.answers(pg_temp.profile()),
 'captain',pg_temp.captain_answers(),'title',pg_temp.profile()#>'{offerings,0,title}','price',pg_temp.profile()#>'{offerings,1,tripFeatures,price,cents}') AS legacy_price_edit;
SELECT public.fixture_assert(pg_temp.answers(:'nested_saved')='[false,true]' AND pg_temp.answers(pg_temp.profile())='[false,true]'
 AND pg_temp.captain_answers()='[false,true]' AND pg_temp.profile()#>>'{offerings,0,title}'='Updated title'
 AND pg_temp.profile()#>>'{offerings,1,tripFeatures,price,cents}'='55000','legacy full draft with price/title changes retains previously approved No and Yes through both public readers');
RESET ROLE;
SELECT public.fixture_assert((SELECT jsonb_object_agg(offering_id,jsonb_build_array(facts,owner_facts))=:'baseline'::jsonb FROM rmg_private.equipment_trip_scopes_v1)
 AND NOT (:'baseline'::jsonb::text LIKE '%beginner%'),'captain suitability never becomes an equipment fact and a legacy booking edit leaves material equipment decisions alone');
ROLLBACK TO other_edit;
SELECT pg_temp.publish(:'whole',2) AS whole_saved \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'whole_saved')='[false,true]' AND pg_temp.answers(pg_temp.profile())='[false,true]' AND pg_temp.captain_answers()='[false,true]',
 'a legacy draft omitting the whole trip features object retains both answers on the same links');
ROLLBACK TO other_edit;

SELECT jsonb_set(jsonb_set(:'original'::jsonb,'{offerings,0,tripFeatures,beginnerFriendly}','true'),
 '{offerings,1,tripFeatures,beginnerFriendly}','false') AS reversed,
 jsonb_set(jsonb_set(:'partial'::jsonb,'{offerings,0,tripFeatures,beginnerFriendly}','null'),
 '{offerings,1,tripFeatures,beginnerFriendly}','null') AS skipped \gset
SELECT pg_temp.publish(:'reversed',2) AS reversed_saved \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'reversed_saved')='[true,false]' AND pg_temp.answers(pg_temp.profile())='[true,false]'
 AND pg_temp.captain_answers()='[true,false]','explicit boolean replacements change the two answers independently');
ROLLBACK TO other_edit;
RESET ROLE;
SELECT public.fixture_assert(rmg_private.valid_guide_offerings_v1(:'skipped',false) AND NOT rmg_private.valid_guide_offerings_v1(:'skipped',true)
 AND NOT rmg_private.valid_booking_trip_features_v1('{"beginnerFriendly":null}','guide')
 AND NOT rmg_private.valid_booking_trip_features_v1('{"beginnerFriendly":null}','angler')
 AND NOT rmg_private.valid_guide_offerings_v1(jsonb_set(:'partial'::jsonb,'{offerings,0,tripFeatures,beginnerFriendly}','"no"'),false)
 AND NOT rmg_private.valid_guide_offerings_v1(jsonb_set(:'partial'::jsonb,'{offerings,0,tripFeatures}','7'),false),
 'Skip is a captain draft marker only and malformed answers remain invalid');
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(jsonb_set(:'skipped'::jsonb,'{offerings,0,tripFeatures,electronicsIds}','[]'),2) AS skip_saved \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'skip_saved')='["omitted","omitted"]' AND pg_temp.answers(pg_temp.profile())='["omitted","omitted"]'
 AND pg_temp.captain_answers()='["omitted","omitted"]' AND :'skip_saved'::jsonb#>'{offerings,0,tripFeatures,electronicsIds}' IS NULL
 AND pg_temp.profile()#>>'{offerings,1,tripFeatures,price,cents}'='55000',
 'explicit Skip removes No and Yes everywhere, can accompany the electronics draft marker and preserves the price');
RESET ROLE;
SELECT public.fixture_assert((SELECT bool_and(NOT jsonb_path_exists(payload,'$.offerings[*].tripFeatures.beginnerFriendly'))
 FROM rmg_private.guide_offerings_drafts_v1) AND (SELECT bool_and(NOT jsonb_path_exists(payload,'$.offerings[*].tripFeatures.beginnerFriendly'))
 FROM rmg_private.guide_offerings_proposals_v1 WHERE status='approved' AND revision=2),
 'normalized saved draft and approved proposal omit the key entirely after Skip');
ROLLBACK TO other_edit;
SELECT pg_temp.publish(jsonb_set(jsonb_set(:'original'::jsonb,'{offerings,0,tripFeatures}','null'),'{offerings,1,tripFeatures}','null'),2) AS cleared \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'cleared')='["omitted","omitted"]' AND pg_temp.answers(pg_temp.profile())='["omitted","omitted"]'
 AND pg_temp.captain_answers()='["omitted","omitted"]' AND pg_temp.profile()#>'{offerings,0,tripFeatures,price}' IS NULL,
 'explicit whole-object clear removes suitability as well as booking details');
ROLLBACK TO other_edit;

SELECT pg_temp.publish(jsonb_set(jsonb_set(:'partial'::jsonb#-'{offerings,1,tripFeatures}','{offerings,0,vesselId}','"v2"'),
 '{offerings,1,vesselId}','"v1"'),2) AS reassigned \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.answers(:'reassigned')='["omitted","omitted"]' AND pg_temp.answers(pg_temp.profile())='["omitted","omitted"]'
 AND pg_temp.captain_answers()='["omitted","omitted"]' AND pg_temp.profile()#>>'{offerings,0,tripFeatures,price,cents}'='50000'
 AND pg_temp.profile()#>>'{offerings,1,tripFeatures,price,cents}'='50000',
 'reassigning vessels under partial or whole omission carries neither old beginner answer and retains offering booking information');
ROLLBACK TO other_edit;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',true);
DO $$
BEGIN
 BEGIN
  PERFORM public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
   '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":4,"p_firsthand":true,"p_relationship":"none","p_trip_features":{"beginnerFriendly":null}}');
  RAISE EXCEPTION 'Unexpected acceptance of an angler null beginner answer';
 EXCEPTION WHEN invalid_parameter_value THEN
  PERFORM public.fixture_assert(SQLERRM='Invalid review trip features','authenticated angler submission rejects a nested draft-only Skip marker');
 END;
END $$;
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":4,"p_firsthand":true,"p_relationship":"none","p_trip_features":{"beginnerFriendly":false}}') AS angler_no \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT count(*)=1 FROM jsonb_array_elements(public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')->'items') t(item)
 WHERE item->>'sourceId'='OG.0000001' AND item#>'{trip,beginnerFriendly}'='false') AND pg_temp.captain_answers()='[false,true]',
 'a firsthand angler No publishes as a typed role-specific answer independently of both captain answers');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":5,"p_firsthand":true,"p_relationship":"none"}') AS stars \gset
RESET ROLE;
SELECT public.fixture_assert(:'stars'::jsonb->>'status'='published' AND (SELECT quality=5 AND body IS NULL AND trip_features IS NULL
 FROM public.reviews WHERE id=(:'stars'::jsonb->>'id')::uuid),'an ordinary five-star review still publishes without a survey, narrative or trip details');
ROLLBACK;
