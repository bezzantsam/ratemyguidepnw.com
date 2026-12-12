BEGIN;
SELECT public.fixture_assert(NOT EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) role(name)
 WHERE has_function_privilege(name,'rmg_private.trip_evidence_tackle_v1(jsonb,text)','EXECUTE')
 OR has_function_privilege(name,'rmg_private.trip_evidence_tackle_catalog_v1()','EXECUTE')),
 'normalization and catalog routines remain private');

INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic rod and reel fixture');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-021','sourceKeySha256',repeat('a',64),'listingSha256',repeat('b',64),'holdReason',NULL)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;

SELECT '{"rods":[{"brand":"G Loomis","model":"Synthetic red custom rod"},{"brand":"GLoomis"},
 {"brand":"Synthetic custom maker","model":"North Coast SS Rods"},{"brand":"Daiwa","model":"north coast ss rods"}],
 "reels":[{"brand":"Avet Reels","model":"North Coast SS Rods"},{"brand":"Lami"}]}'::jsonb AS raw,
 '[{"brand":"G. Loomis"},{"brand":"Daiwa","model":"North Coast SS Rods"}]'::jsonb AS rods,
 '[{"brand":"Avet"}]'::jsonb AS reels \gset

SELECT '{"vessels":[],"offerings":[{"id":"p1","title":"Fixture Oregon outing","jurisdiction":"OR",
 "waterway":"Columbia River","launchArea":"Astoria","species":["Sturgeon"],"months":[6],"vesselId":null,
 "bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":[]},
 {"id":"p2","title":"Neighbor without tackle","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
 "species":["Halibut"],"months":[7],"vesselId":null,"bookingStyle":"private_boat","duration":"full_day",
 "methodIds":["jigging"],"gearIds":[]}]}'::jsonb AS draft \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_authorized_v1('owner_save',jsonb_build_object(
 'jurisdiction','OR','sourceId','OG.0000001','expectedRevision',0,'draft',
 jsonb_set(:'draft'::jsonb,'{offerings,0,tripFeatures}',:'raw'::jsonb))) AS saved \gset
SELECT public.fixture_assert(:'saved'::jsonb#>'{draft,offerings,0,tripFeatures}'=:'raw'::jsonb,
 'ordinary captain draft retains custom author fields');
SELECT public.rmg_guide_offerings_authorized_v1('owner_submit',
 '{"jurisdiction":"OR","sourceId":"OG.0000001","expectedRevision":1}')->'proposal'->>'id' AS proposal \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items'='[]',
 'pending captain proposals expose no tackle');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
 'proposalId',:'proposal','approve',true,'reason','Independent synthetic rod and reel approval'));
SET LOCAL ROLE anon;
SELECT public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items' AS captain \gset
SELECT public.fixture_assert(jsonb_array_length(:'captain'::jsonb)=2 AND
 :'captain'::jsonb#>'{0,trip,rods}'=:'rods'::jsonb AND :'captain'::jsonb#>'{0,trip,reels}'=:'reels'::jsonb
 AND NOT (:'captain'::jsonb#>'{1,trip}') ?| ARRAY['rods','reels'],
 'approved OR captain projects bounded canonical rods and reels on the exact offering only');

SELECT jsonb_build_object('p_quality',5,'p_rebook',true,'p_firsthand',true,'p_relationship','none',
 'p_trip_month','2021-05','p_body','Synthetic tackle review','p_trip_features',:'raw'::jsonb) AS input \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),:'input'::jsonb||
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001"}')->>'id' AS or_review \gset
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),(:'input'::jsonb-'p_trip_month')||
 jsonb_build_object('p_jurisdiction','WA','p_source_id','wa-021@catalog:'||repeat('b',64)))->>'id' AS wa_review \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=2 AND bool_and(trip_features=:'raw'::jsonb)
 FROM public.reviews WHERE id IN (:'or_review',:'wa_review')),
 'normal OR and WA writes preserve the original author-entered inputs');
SET LOCAL ROLE anon;
SELECT public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')->'items' AS or_items,
 public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('b',64)))->'items' AS wa_items \gset
SELECT public.fixture_assert(:'or_items'::jsonb#>'{0,trip,rods}'=:'rods'::jsonb AND :'or_items'::jsonb#>'{0,trip,reels}'=:'reels'::jsonb
 AND :'wa_items'::jsonb#>'{0,trip,rods}'=:'rods'::jsonb AND :'wa_items'::jsonb#>'{0,trip,reels}'=:'reels'::jsonb
 AND :'wa_items'::jsonb#>>'{0,sourceId}'='wa-021' AND :'or_items'::jsonb#>>'{0,sourceId}'='OG.0000001',
 'both admitted published angler rows return only exact source and category-allowlisted tackle');
SELECT public.fixture_assert(public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('c',64)))->'items'='[]',
 'stale Washington listing version excludes the angler row');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),jsonb_build_object(
 'p_review_id',:'or_review','p_quality',5,'p_firsthand',true,'p_relationship','none','p_trip_month_specified',false,
 'p_trip_features','{}'::jsonb));
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT (public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')#>'{items,0,trip}') ?| ARRAY['rods','reels'],
 'ordinary author edit removes old OR tackle without mixing other evidence');
RESET ROLE;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=false;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('b',64)))->'items'='[]'
 AND public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items'='[]',
 'existing discovery pause suppresses rods and reels in both feeds');
RESET ROLE;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items'=:'captain'::jsonb
 AND public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('b',64)))->'items'=:'wa_items'::jsonb,
 'reopening restores identical published evidence');
ROLLBACK;
