-- Run from the checkout root on the disposable trip-discovery fixture before applying the candidate.
\set ON_ERROR_STOP on
\set river_catalog `node --input-type=module -e 'import {riverDeparturePorts} from "./lib/trip-features/ports.mjs"; console.log(JSON.stringify(riverDeparturePorts))'`
BEGIN;
CREATE TEMP TABLE previous_ports AS TABLE rmg_private.review_trip_ports_v1;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic departure fixture');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-021','sourceKeySha256',repeat('a',64),'listingSha256',repeat('b',64),'holdReason',NULL)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
SELECT 'wa-021@catalog:'||repeat('b',64) AS wa_source,
 '{"ports":[{"state":"OR","name":"Fred’s Marina"},{"state":"OR","name":"Freds Marina"},
 {"state":"OR","name":"Port of Astoria"},{"state":"OR","name":"Kalama Marina"}]}'::jsonb AS or_features,
 '{"ports":[{"state":"WA","name":"Port of Kalama Boat Launch"},{"state":"WA","name":"Chinook Landing Marina (Tacoma)"},
 {"state":"WA","name":"Fairview Chinook Landing"}]}'::jsonb AS wa_features \gset

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT '{"p_quality":5,"p_firsthand":true,"p_relationship":"none"}'::jsonb AS rating \gset
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),:'rating'::jsonb||jsonb_build_object(
 'p_jurisdiction','OR','p_source_id','OG.0000001','p_trip_features',:'or_features'::jsonb))->>'id' AS or_review,
 public.rmg_instant_review_v1('submit_review',gen_random_uuid(),:'rating'::jsonb||jsonb_build_object(
 'p_jurisdiction','WA','p_source_id',:'wa_source','p_trip_features',:'wa_features'::jsonb))->>'id' AS wa_review \gset

SELECT '{"id":"p1","title":"River trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Sportcraft Landing",
 "species":["Sturgeon"],"months":[6],"vesselId":null,"bookingStyle":"private_boat","duration":"full_day",
 "methodIds":["jigging"],"gearIds":[]}'::jsonb AS offering,
 '{"jurisdiction":"OR","sourceId":"OG.0000001"}'::jsonb AS source \gset
SELECT jsonb_build_object('vessels','[]'::jsonb,'offerings',jsonb_build_array(
 :'offering'::jsonb||'{"tripFeatures":{"ports":[{"state":"OR","name":"Fairview Chinook Landing"}]}}'::jsonb,
 :'offering'::jsonb||'{"id":"p2","launchArea":"Columbia River"}'::jsonb)) AS draft \gset
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_authorized_v1('owner_save',:'source'::jsonb||jsonb_build_object(
 'expectedRevision',0,'draft',:'draft'::jsonb))#>>'{draft,revision}' AS saved_revision \gset
SELECT public.rmg_guide_offerings_authorized_v1('owner_submit',:'source'::jsonb||jsonb_build_object('expectedRevision',:'saved_revision'::int))
 #>>'{proposal,id}' AS proposal \gset
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
 'proposalId',:'proposal','approve',true,'reason','Synthetic independent approval')) \gset

SET LOCAL ROLE anon;
SELECT public.fixture_assert(
 public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')#>'{items,0,trip,ports}'='[{"state":"OR","name":"Astoria"}]'
 AND public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array(:'wa_source'))#>'{items,0,trip,ports}'
     ='[{"state":"WA","name":"Chinook Landing Marina (Tacoma)"}]'
 AND public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')#>'{items,0,trip,ports}'='[]',
 'historical author entries reach public evidence only through registered state-specific matches');
RESET ROLE;
\ir ../../supabase/review-candidates/river-departure-ports-v1.sql
\ir ../../supabase/review-candidates/river-departure-ports-v1.sql
WITH expected AS (
 SELECT port->>'state' AS state, lower(label) AS match_name, port->>'name' AS name
 FROM jsonb_array_elements(:'river_catalog'::jsonb) AS ports(port)
 CROSS JOIN LATERAL jsonb_array_elements_text(jsonb_build_array(port->'name')||(port->'aliases')) AS labels(label)
), added AS (
 TABLE rmg_private.review_trip_ports_v1 EXCEPT TABLE previous_ports
)
SELECT public.fixture_assert((SELECT count(*) FROM added)=13
 AND NOT EXISTS(TABLE expected EXCEPT TABLE added) AND NOT EXISTS(TABLE added EXCEPT TABLE expected)
 AND NOT EXISTS(TABLE previous_ports EXCEPT TABLE rmg_private.review_trip_ports_v1),
 'the migration adds exactly the 13 JavaScript canonical and alias mappings, preserves the existing catalog, and replays cleanly');
SELECT public.fixture_assert((SELECT trip_features=:'or_features'::jsonb FROM public.reviews WHERE id=:'or_review')
 AND (SELECT trip_features=:'wa_features'::jsonb FROM public.reviews WHERE id=:'wa_review')
 AND (SELECT payload=:'draft'::jsonb FROM rmg_private.guide_offerings_proposals_v1 WHERE id=:'proposal'),
 'both angler submissions and the approved captain proposal retain their original author text');

SET LOCAL ROLE anon;
SELECT public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')->'items' AS or_items,
 public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array(:'wa_source'))->'items' AS wa_items,
 public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items' AS captain \gset
SELECT public.fixture_assert(jsonb_array_length(:'or_items'::jsonb)=1 AND :'or_items'::jsonb#>>'{0,sourceId}'='OG.0000001'
 AND :'or_items'::jsonb#>'{0,trip,ports}'='[{"state":"OR","name":"Astoria"},{"state":"OR","name":"Fred''s Marina"}]',
 'the OR angler feed deduplicates apostrophe variants, retains Astoria and excludes the wrong-state Kalama alias');
SELECT public.fixture_assert(jsonb_array_length(:'wa_items'::jsonb)=1 AND :'wa_items'::jsonb#>>'{0,sourceId}'='wa-021'
 AND :'wa_items'::jsonb#>'{0,trip,ports}'='[{"state":"WA","name":"Chinook Landing Marina (Tacoma)"},{"state":"WA","name":"Port of Kalama Marina"}]',
 'the WA angler feed adds Kalama, retains Tacoma and excludes the wrong-state Fairview alias');
SELECT public.fixture_assert(jsonb_array_length(:'captain'::jsonb)=2 AND :'captain'::jsonb#>>'{0,sourceId}'='OG.0000001'
 AND :'captain'::jsonb#>'{0,trip,ports}'='[{"state":"OR","name":"Chinook Landing Marine Park (Fairview)"},{"state":"OR","name":"Sportcraft Boat Ramp (Oregon City)"}]'
 AND :'captain'::jsonb#>'{1,trip,ports}'='[]',
 'captain launchArea and structured port aliases resolve on the approved offering only; naming its river adds no departure');
ROLLBACK;
