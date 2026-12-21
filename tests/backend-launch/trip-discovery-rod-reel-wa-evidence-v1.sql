-- Existing optional approved WA claim fixture. The production-shaped lane excludes that schema.
BEGIN;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-021','sourceKeySha256',repeat('a',64),'listingSha256',repeat('b',64),'holdReason',NULL)));
SELECT review_identity AS carrier FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;

INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES
 (:'carrier','00000000-0000-0000-0000-000000000005','approved') RETURNING id AS claimed \gset
INSERT INTO rmg_private.wa_listed_claim_bindings_v1(source_id,listing_sha256,guide_id,verification_kind,verification_reference,verified_at,claim_id)
 VALUES('wa-021',repeat('b',64),:'carrier','verified-first-party','Independent synthetic WA owner evidence',now(),:'claimed');
SELECT jsonb_build_object('jurisdiction','WA','sourceId','wa-021@claim:'||repeat('b',64)) AS src,
 '{"vessels":[{"id":"v1","label":"Fixture boat","type":"Ocean charter boat","covered":false,"heated":false,"maxAnglers":6,"fishCare":["Icing"]}],
 "offerings":[{"id":"p1","title":"Fixture WA outing","jurisdiction":"WA","waterway":"Columbia River","launchArea":"Ilwaco","species":["Sturgeon"],
 "months":[6],"vesselId":"v1","bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":["marine-radar"],
 "tripFeatures":{"rods":[{"brand":"Lami","model":"Synthetic custom rod"}],
 "reels":[{"brand":"Avet Reels"},{"brand":"Synthetic custom reel"}]}}]}'::jsonb AS draft \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_authorized_v1('owner_save',:'src'::jsonb||jsonb_build_object('expectedRevision',0,'draft',:'draft'::jsonb));
SELECT public.rmg_guide_offerings_authorized_v1('owner_submit',:'src'::jsonb||'{"expectedRevision":1}')->'proposal'->>'id' AS proposal \gset
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
 'proposalId',:'proposal','approve',true,'reason','Synthetic independent owner approval'));
SET LOCAL ROLE anon;
SELECT public.rmg_public_captain_trip_evidence_v1('WA',NULL,10,
 jsonb_build_array(jsonb_build_object('sourceId','wa-021','listingSha256',repeat('b',64))))->'items' AS captain \gset
SELECT public.fixture_assert(jsonb_array_length(:'captain'::jsonb)=1
 AND :'captain'::jsonb#>>'{0,sourceId}'='wa-021'
 AND :'captain'::jsonb#>'{0,trip,rods}'='[{"brand":"Lamiglas"}]'
 AND :'captain'::jsonb#>'{0,trip,reels}'='[{"brand":"Avet"}]'
 AND NOT (:'captain'::jsonb#>'{0,trip}') ?| ARRAY['scopeId','vesselId','tripFeatures'],
 'existing digest-bound WA approved captain reads return allowlisted tackle without internal identifiers');
SELECT public.fixture_assert(public.rmg_public_captain_trip_evidence_v1('WA',NULL,10,
 jsonb_build_array(jsonb_build_object('sourceId','wa-021','listingSha256',repeat('c',64))))->'items'='[]',
 'wrong version excludes WA captain evidence');
RESET ROLE;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_public_captain_trip_evidence_v1('WA',NULL,10,
 jsonb_build_array(jsonb_build_object('sourceId','wa-021','listingSha256',repeat('b',64))))->'items'='[]',
 'existing WA claims gate still suppresses captain evidence');
ROLLBACK;
