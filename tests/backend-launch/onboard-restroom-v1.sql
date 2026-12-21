-- Local synthetic OR fixture. Every write exercises the authenticated owner/reviewer RPCs.
BEGIN;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic restroom evidence');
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
-- Select individual rows by trip month to demonstrate that answers stay scoped.
CREATE FUNCTION pg_temp.captain_answer(month text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT item->'trip'->'onboardRestroom' FROM jsonb_array_elements(public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items') t(item)
 WHERE item->>'sourceId'='OG.0000001' AND item#>>'{trip,months,0}'=month
$$;
CREATE FUNCTION pg_temp.angler_row() RETURNS jsonb LANGUAGE sql AS $$
 SELECT item->'trip' FROM jsonb_array_elements(public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')->'items') t(item) WHERE item->>'sourceId'='OG.0000001'
$$;
CREATE FUNCTION pg_temp.profile() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}')->'profile'
$$;
SELECT '{"id":"p1","vesselId":"v1","title":"First trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
 "species":["Sturgeon"],"months":[6],"bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":[],
 "tripFeatures":{"onboardRestroom":true,"beginnerFriendly":false}}'::jsonb AS trip,
 '{"id":"v1","label":"First vessel","type":"Ocean charter boat","covered":true,"heated":true,"maxAnglers":6,"fishCare":[]}'::jsonb AS vessel \gset
SELECT jsonb_build_object('offerings',jsonb_build_array(:'trip'::jsonb,:'trip'::jsonb||
 '{"id":"p2","vesselId":"v2","months":[9],"tripFeatures":{"onboardRestroom":false}}'),
 'vessels',jsonb_build_array(:'vessel'::jsonb,:'vessel'::jsonb||'{"id":"v2","label":"Second vessel"}')) AS original \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(:'original',1);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.captain_answer('6')='true' AND pg_temp.captain_answer('9')='false'
 AND pg_temp.profile()#>'{offerings,0,tripFeatures,onboardRestroom}'='true'
 AND pg_temp.profile()#>'{offerings,1,tripFeatures,onboardRestroom}'='false','separate approved boats expose captain Yes and No');
SET LOCAL ROLE authenticated;
SAVEPOINT variants;
SELECT pg_temp.publish(:'original'::jsonb#-'{offerings,0,tripFeatures,onboardRestroom}'#-'{offerings,1,tripFeatures}',2);
SELECT public.fixture_assert(pg_temp.captain_answer('6')='true' AND pg_temp.captain_answer('9')='false',
 'legacy captain editing booking details or omitting the entire features object retains both linked answers');
ROLLBACK TO variants;
SELECT pg_temp.publish(jsonb_set(jsonb_set(:'original'::jsonb,'{offerings,0,tripFeatures,onboardRestroom}','null'),
 '{offerings,1,tripFeatures}','null'),2);
SELECT public.fixture_assert(pg_temp.captain_answer('6') IS NULL AND pg_temp.captain_answer('9') IS NULL
 AND pg_temp.profile()#>'{offerings,0,tripFeatures,beginnerFriendly}'='false','explicit field and whole-document clears remove the captain answers');
ROLLBACK TO variants;
SELECT pg_temp.publish(jsonb_set(:'original'::jsonb#-'{offerings,0,tripFeatures,onboardRestroom}','{offerings,0,vesselId}','"v2"'),2);
SELECT public.fixture_assert(pg_temp.captain_answer('6') IS NULL AND pg_temp.captain_answer('9')='false','an older editor cannot copy a restroom onto a different boat');

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',true);
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":4,"p_firsthand":true,"p_relationship":"none","p_trip_features":{"onboardRestroom":false}}') AS review \gset
SELECT jsonb_build_object('p_review_id',:'review'::jsonb->'id','p_quality',4,'p_firsthand',true,
 'p_relationship','none','p_trip_month_specified',false) AS edit \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.angler_row()->'onboardRestroom'='false','restroom No alone produces a typed angler row');
SET LOCAL ROLE authenticated;
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||'{"p_trip_features":{"price":{"cents":42500,"basis":"per_person"}}}');
SELECT public.fixture_assert(pg_temp.angler_row()->'onboardRestroom'='false','an old angler editor replacing booking details retains No');
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||'{"p_trip_features":{"onboardRestroom":true}}');
SELECT public.fixture_assert(pg_temp.angler_row()->'onboardRestroom'='true','a firsthand revision changes No to Yes');
RESET ROLE;
SAVEPOINT pause_variants;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=false;
SET LOCAL ROLE authenticated;
SELECT set_config('fixture.edit',:'edit',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),current_setting('fixture.edit')::jsonb||'{"p_trip_features":{"onboardRestroom":null}}');
  RAISE EXCEPTION 'A paused discovery clear unexpectedly succeeded';
 EXCEPTION WHEN SQLSTATE 'P5032' THEN NULL;
 END;
END $$;
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||'{"p_trip_features":{"price":{"cents":42000,"basis":"per_person"}}}');
RESET ROLE;
SELECT public.fixture_assert((SELECT trip_features->'onboardRestroom'='true' FROM public.reviews WHERE id=(:'review'::jsonb->>'id')::uuid)
 AND pg_temp.angler_row() IS NULL,'pause rejects deliberate clear, permits unrelated edits and closes discovery reads');
ROLLBACK TO pause_variants;
SET LOCAL ROLE authenticated;
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||
 '{"p_trip_features":{"onboardRestroom":null,"price":{"cents":42500,"basis":"per_person"}}}');
RESET ROLE;
SELECT public.fixture_assert((SELECT trip_features='{"price":{"cents":42500,"basis":"per_person"}}' FROM public.reviews WHERE id=(:'review'::jsonb->>'id')::uuid)
 AND pg_temp.angler_row() IS NULL,'explicit revision Skip removes only the answer and retires the discovery row');
SELECT public.fixture_assert(NOT rmg_private.valid_booking_trip_features_v1('{"onboardRestroom":null}','angler')
 AND NOT rmg_private.valid_booking_trip_features_v1('{"onboardRestroom":"true"}','guide')
 AND NOT rmg_private.valid_booking_trip_features_v1('{"gearIds":["onboard-restroom"]}','angler')
 AND rmg_private.valid_booking_trip_features_v1('{}','angler'),'stored and public documents accept only a typed answer, legacy omission remains valid');
ROLLBACK;
