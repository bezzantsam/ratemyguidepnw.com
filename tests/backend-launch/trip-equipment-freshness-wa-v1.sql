-- Optional WA schema fixture on a disposable cluster; the catalog carrier must stay draft.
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
 "months":[6],"vesselId":"v1","bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":["marine-radar"]}]}'::jsonb AS draft \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_authorized_v1('owner_save',:'src'::jsonb||jsonb_build_object('expectedRevision',0,'draft',:'draft'::jsonb));
SELECT public.rmg_guide_offerings_authorized_v1('owner_submit',:'src'::jsonb||'{"expectedRevision":1}')->'proposal'->>'id' AS proposal \gset
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
 'proposalId',:'proposal','approve',true,'reason','Synthetic independent owner approval'));
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT jsonb_build_object('p_jurisdiction','WA','p_source_id','wa-021@catalog:'||repeat('b',64),'p_quality',5,'p_rebook',true,
 'p_firsthand',true,'p_relationship','none','p_trip_month','2018-05','p_body','Synthetic WA trip',
 'p_equipment_trip','{"offeringId":"p1","vesselId":"v1","publishedVersion":1}'::jsonb,
 'p_trip_features','{"gearIds":["marine-radar","downriggers"]}'::jsonb) AS input \gset
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),:'input'::jsonb)->>'id' AS review_id \gset
SELECT public.fixture_assert(public.rmg_own_review_for_guide('WA','wa-021@catalog:'||repeat('b',64))->'equipmentTrip'=
 '{"offeringId":"p1","vesselId":"v1","publishedVersion":1}'::jsonb,'draft WA carrier binds and returns only the verified offering and vessel');
SET LOCAL ROLE anon;
SELECT public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('b',64))) AS angler,
 public.rmg_public_captain_trip_evidence_v1('WA',NULL,10,jsonb_build_array(jsonb_build_object('sourceId','wa-021','listingSha256',repeat('b',64)))) AS captain \gset
SELECT public.fixture_assert(:'angler'::jsonb#>'{items,0,trip,gearIds}'='["downriggers"]'::jsonb
 AND :'captain'::jsonb#>'{items,0,trip,gearIds}'='["marine-radar"]'::jsonb,'WA review and captain facets use separate authoritative exact projections');
SELECT public.fixture_assert(public.rmg_public_trip_evidence_v1('WA',NULL,10,jsonb_build_array('wa-021@catalog:'||repeat('c',64)))->'items'='[]'
 AND public.rmg_public_captain_trip_evidence_v1('WA',NULL,10,jsonb_build_array(jsonb_build_object('sourceId','wa-021','listingSha256',repeat('c',64))))->'items'='[]',
 'stale WA listing version exposes neither feed');
RESET ROLE;
SELECT public.fixture_assert((SELECT listing_status='draft' FROM public.guides WHERE id=:'carrier'),'verified WA review carrier stays private');

-- This fixture also runs on releases preceding the source-integrity forward.
SELECT to_regclass('rmg_private.review_equipment_origins_v1') IS NOT NULL AS source_integrity_installed \gset
\if :source_integrity_installed
SELECT public.fixture_assert((SELECT jurisdiction='WA' AND source_id='wa-021' AND guide_id=:'carrier'
 FROM rmg_private.review_equipment_origins_v1 WHERE review_id=:'review_id'),
 'a normal version-verified Washington submission stores the canonical private listing');
SELECT jsonb_build_object('p_review_id',:'review_id','p_quality',5,'p_firsthand',true,'p_relationship','none','p_trip_month_specified',false,
 'p_equipment_trip',:'input'::jsonb->'p_equipment_trip') AS edit \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||'{"p_equipment_trip":null}');
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb);
SELECT public.fixture_assert(public.rmg_own_review_for_guide('WA','wa-021@catalog:'||repeat('b',64))->'equipmentTrip'=:'input'::jsonb->'p_equipment_trip',
 'a Washington author can explicitly clear and deliberately reselect without passing a routed source');
CREATE FUNCTION pg_temp.stale_version_denied(edit jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),edit||jsonb_build_object(
  'p_jurisdiction','WA','p_source_id','wa-021@catalog:'||repeat('c',64)));
 RETURN false;
EXCEPTION WHEN SQLSTATE 'P5030' THEN RETURN true;
END $$;
SELECT public.fixture_assert(pg_temp.stale_version_denied(:'edit'),
 'a supplied Washington route for the stored canonical source must still pass the versioned authority check');
SELECT public.fixture_assert(public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||jsonb_build_object(
 'p_jurisdiction','WA','p_source_id','wa-021@catalog:'||repeat('b',64)))->>'status'='published',
 'the verified Washington version with matching stored provenance accepts a legitimate marked revision');
\endif
ROLLBACK;
