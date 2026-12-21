-- Requires the full local OR owner + normal approved-offerings stack. All changes roll back.
BEGIN;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic legacy full draft');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.owner_equipment_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;

CREATE FUNCTION pg_temp.approval_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.decided_at:=current_setting('fixture.approval_at')::timestamptz; RETURN NEW; END
$$;
CREATE TRIGGER fixture_clock BEFORE UPDATE OF status ON rmg_private.guide_offerings_proposals_v1
 FOR EACH ROW WHEN (NEW.status='approved') EXECUTE FUNCTION pg_temp.approval_clock();
CREATE FUNCTION pg_temp.publish(draft jsonb,revision integer,day date) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source jsonb:='{"jurisdiction":"OR","sourceId":"OG.0000001"}'; saved jsonb; proposal jsonb;
BEGIN
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 saved:=public.rmg_guide_offerings_authorized_v1('owner_save',source||jsonb_build_object('expectedRevision',revision-1,'draft',draft));
 proposal:=public.rmg_guide_offerings_authorized_v1('owner_submit',source||jsonb_build_object('expectedRevision',revision));
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
 PERFORM set_config('fixture.approval_at',day::text||'T12:00:00-08:00',true);
 PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
  'proposalId',proposal#>'{proposal,id}','approve',true,'reason','Synthetic independent legacy editor approval'));
 RETURN saved->'draft';
END $$;
CREATE FUNCTION pg_temp.captain_trip() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')#>'{items,0,trip}'
$$;
CREATE FUNCTION pg_temp.profile() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}')->'profile'
$$;
CREATE FUNCTION pg_temp.angler_trip() RETURNS jsonb LANGUAGE sql AS $$
 SELECT item->'trip' FROM jsonb_array_elements(public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]')->'items') item
 WHERE item->'trip'->'months'='[5]'::jsonb
$$;

SELECT '{"offerings":[{"id":"p1","vesselId":"v1","title":"Original trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
  "species":["Sturgeon"],"months":[6],"bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":["marine-radar","downriggers"],
  "tripFeatures":{"boat":{"brand":"Arima","model":"19 Sea Ranger"},"electronicsIds":["simrad-halo24"],"filleting":{"status":"included"},"ports":[{"state":"OR","name":"Astoria"}]}}],
 "vessels":[{"id":"v1","label":"First vessel","type":"Ocean charter boat","covered":true,"heated":false,"maxAnglers":6,"fishCare":["Icing"],"lengthFt":24.5},
  {"id":"v2","label":"Second vessel","type":"Ocean charter boat","covered":false,"heated":false,"maxAnglers":4,"fishCare":["Icing"],"lengthFt":18}]}'::jsonb AS original \gset
SELECT jsonb_set(:'original'::jsonb#-'{vessels,0,lengthFt}'#-'{vessels,1,lengthFt}','{offerings,0,title}','"Updated title"')
 AS legacy_vessels \gset
SELECT :'legacy_vessels'::jsonb#-'{offerings,0,tripFeatures}' AS legacy_whole,
 :'legacy_vessels'::jsonb#-'{offerings,0,tripFeatures,electronicsIds}' AS legacy_nested \gset

SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(:'original',1,'2020-03-20');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_get','{"jurisdiction":"OR","sourceId":"OG.0000001"}')
 #>>'{items,0,scopeId}' AS scope \gset
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_set',jsonb_build_object(
 'jurisdiction','OR','sourceId','OG.0000001','scopeId',:'scope','expectedPublishedVersion',1,'expectedEquipmentRevision',0,
 'changes','[{"kind":"gear","id":"downriggers","present":false},{"kind":"gear","id":"thermal-camera","present":true}]'::jsonb));
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":4,"p_rebook":true,"p_firsthand":true,"p_relationship":"none",
 "p_trip_month":"2021-05","p_body":"Synthetic equipment observation","p_trip_features":{"gearIds":["marine-radar","downriggers"],
 "boatLengthFt":24.5,"electronicsIds":["simrad-halo24"]},"p_equipment_trip":{"offeringId":"p1","vesselId":"v1","publishedVersion":1}}');
RESET ROLE;
SELECT facts AS baseline,owner_facts AS overrides FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope' \gset
SELECT public.fixture_assert((:'baseline'::jsonb)->'product:simrad-halo24'='{"present":true,"day":"2020-03-20"}'
 AND (:'baseline'::jsonb)->'length:24.5'='{"present":true,"day":"2020-03-20"}','approved original product and length facts carry a distinct material day');
SET LOCAL ROLE anon;
SELECT pg_temp.captain_trip() AS captain_before,pg_temp.angler_trip() AS angler_before \gset
SELECT public.fixture_assert(:'angler_before'::jsonb->'electronicsIds'='["simrad-halo24"]' AND
 :'angler_before'::jsonb->'boatLengthFt'='24.5' AND NOT (:'angler_before'::jsonb->'gearIds') ? 'downriggers',
 'dated 2021 angler report qualifies under 2020 approval while the unrelated direct owner negative applies');

SET LOCAL ROLE authenticated;
SAVEPOINT whole;
SELECT pg_temp.publish(:'legacy_whole',2,'2024-07-10') AS whole_saved \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT id=:'scope' AND facts=:'baseline'::jsonb AND owner_facts=:'overrides'::jsonb AND version=2
 FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1') AND :'whole_saved'::jsonb#>'{vessels,0,lengthFt}'='24.5'
 AND :'whole_saved'::jsonb#>'{offerings,0,tripFeatures,electronicsIds}'='["simrad-halo24"]','whole-document omission preserves the exact private scope, equipment, and both sources of decision dates');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.captain_trip()=:'captain_before'::jsonb AND pg_temp.angler_trip()=:'angler_before'::jsonb
 AND pg_temp.profile()#>>'{offerings,0,title}'='Updated title' AND pg_temp.profile()#>'{offerings,0,tripFeatures,electronicsIds}'='["simrad-halo24"]'
 AND pg_temp.profile()#>'{vessels,0,lengthFt}'='24.5','authorized whole-document title-only edit reaches profile and preserves both role rows');
ROLLBACK TO whole;
SELECT pg_temp.publish(:'legacy_nested',2,'2024-07-10') AS nested_saved \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT id=:'scope' AND facts=:'baseline'::jsonb AND owner_facts=:'overrides'::jsonb AND version=2
 FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1') AND :'nested_saved'::jsonb#>'{vessels,0,lengthFt}'='24.5'
 AND :'nested_saved'::jsonb#>'{offerings,0,tripFeatures,electronicsIds}'='["simrad-halo24"]',
 'nested legacy booking document preserves exact private equipment, original decision days, and owner overrides across 2024 reapproval');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.captain_trip()=:'captain_before'::jsonb AND pg_temp.angler_trip()=:'angler_before'::jsonb
 AND pg_temp.profile()#>>'{offerings,0,title}'='Updated title' AND pg_temp.profile()#>'{vessels,0,lengthFt}'='24.5'
 AND pg_temp.profile()#>'{offerings,0,tripFeatures,electronicsIds}'='["simrad-halo24"]','nested legacy title-only approval preserves profile product/length and both complete public role rows');

SET LOCAL ROLE authenticated;
SAVEPOINT matching_owner_correction;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_set',jsonb_build_object(
 'jurisdiction','OR','sourceId','OG.0000001','scopeId',:'scope','expectedPublishedVersion',2,'expectedEquipmentRevision',1,
 'changes','[{"kind":"electronics","id":"simrad-halo24","present":false}]'::jsonb));
RESET ROLE;
SELECT owner_facts AS owner_model_removal FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope' \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(:'legacy_nested',3,'2030-07-10');
RESET ROLE;
SELECT public.fixture_assert((SELECT facts=:'baseline'::jsonb AND owner_facts=:'owner_model_removal'::jsonb
 AND (rmg_private.effective_scope_equipment_v1(s)->'product:simrad-halo24')=(:'owner_model_removal'::jsonb)->'product:simrad-halo24'
 AND (s.owner_facts#>>'{product:simrad-halo24,present}')='false'
 FROM rmg_private.equipment_trip_scopes_v1 s WHERE id=:'scope'),
 'a later title-only legacy approval preserves the actual same-model owner removal and its original decision day');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.profile()#>'{offerings,0,tripFeatures,electronicsIds}' IS NULL
 AND NOT pg_temp.captain_trip() ? 'electronicsIds' AND NOT pg_temp.angler_trip() ? 'electronicsIds'
 AND pg_temp.captain_trip()->'boatLengthFt'='24.5',
 'the earlier owner correction for that exact model remains effective in the profile and both role feeds');
ROLLBACK TO matching_owner_correction;

SELECT jsonb_set(jsonb_set(:'legacy_nested'::jsonb,'{offerings,0,tripFeatures,electronicsIds}','[]'),'{vessels,0,lengthFt}','null') AS clear,
 jsonb_set(jsonb_set(:'legacy_nested'::jsonb,'{offerings,0,tripFeatures,electronicsIds}','["flir-m232"]'),'{vessels,0,lengthFt}','30') AS replacement,
 jsonb_set(jsonb_set(:'legacy_nested'::jsonb,'{offerings,0,gearIds}','["downriggers"]'),
  '{offerings,0,tripFeatures,unavailableGearIds}','["marine-radar"]') AS deny \gset
RESET ROLE;
SELECT public.fixture_assert(rmg_private.valid_guide_offerings_v1(:'clear',false)
 AND NOT rmg_private.valid_guide_offerings_v1(:'clear',true)
 AND NOT rmg_private.valid_booking_trip_features_v1('{"electronicsIds":[]}','angler')
 AND NOT rmg_private.valid_booking_trip_features_v1('{"electronicsIds":[]}','guide'),
 'last-model [] is accepted only for a guide draft save; stored and review inputs stay strict');

SET LOCAL ROLE authenticated;
SAVEPOINT changed;
SELECT pg_temp.publish(:'replacement',3,'2025-01-12') AS replaced \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT id=:'scope' AND NOT facts ?| ARRAY['product:simrad-halo24','length:24.5']
 AND facts->'product:flir-m232'='{"present":true,"day":"2025-01-12"}' AND facts->'length:30'='{"present":true,"day":"2025-01-12"}'
 AND owner_facts=:'overrides'::jsonb FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1'),
 'explicit replacement changes exactly the selected product/length facts and their material day');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.captain_trip()->'electronicsIds'='["flir-m232"]' AND pg_temp.captain_trip()->'boatLengthFt'='30'
 AND pg_temp.profile()#>'{offerings,0,tripFeatures,electronicsIds}'='["flir-m232"]' AND pg_temp.profile()#>'{vessels,0,lengthFt}'='30',
 'both captain reads return the explicitly replaced model and vessel length');
ROLLBACK TO changed;

SELECT pg_temp.publish(:'clear',3,'2025-01-12') AS cleared \gset
RESET ROLE;
SELECT public.fixture_assert(:'cleared'::jsonb#>'{offerings,0,tripFeatures,electronicsIds}' IS NULL
 AND :'cleared'::jsonb#>'{vessels,0,lengthFt}' IS NULL AND :'cleared'::jsonb#>>'{offerings,0,tripFeatures,filleting,status}'='included'
 AND (SELECT id=:'scope' AND NOT facts ?| ARRAY['product:simrad-halo24','length:24.5'] AND facts->'marine-radar'=(:'baseline'::jsonb)->'marine-radar'
 AND owner_facts=:'overrides'::jsonb FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1'),
 '[] and null normalize in the saved draft before approval, clear only the requested positives and preserve other declarations/dates');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.profile()#>'{offerings,0,tripFeatures,electronicsIds}' IS NULL AND pg_temp.profile()#>'{vessels,0,lengthFt}' IS NULL
 AND NOT pg_temp.captain_trip() ?| ARRAY['electronicsIds','boatLengthFt'] AND pg_temp.angler_trip()=:'angler_before'::jsonb,
 'clear alone withdraws the captain values without adding a negative or suppressing a historical angler sighting');
ROLLBACK TO changed;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
CREATE FUNCTION pg_temp.expect_conflict(draft jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN PERFORM public.rmg_guide_offerings_authorized_v1('owner_save',jsonb_build_object(
  'jurisdiction','OR','sourceId','OG.0000001','expectedRevision',2,'draft',draft));
 EXCEPTION WHEN SQLSTATE '22023' THEN RETURN; END;
 RAISE EXCEPTION 'Expected conflict with retained radar model';
END $$;
SELECT pg_temp.expect_conflict(:'deny');
SELECT pg_temp.publish(jsonb_set(:'deny'::jsonb,'{offerings,0,tripFeatures,electronicsIds}','[]'),3,'2025-01-12') AS denied \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT facts->'marine-radar'='{"present":false,"day":"2025-01-12"}' AND NOT facts ? 'product:simrad-halo24'
 AND facts->'length:24.5'=(:'baseline'::jsonb)->'length:24.5' AND owner_facts=:'overrides'::jsonb
 FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1'),
 'an explicit model clear and category negative are accepted together without redating unrelated length or owner decisions');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT (pg_temp.captain_trip()->'gearIds') ? 'marine-radar' AND NOT pg_temp.captain_trip() ? 'electronicsIds'
 AND NOT (pg_temp.angler_trip()->'gearIds') ? 'marine-radar' AND NOT pg_temp.angler_trip() ? 'electronicsIds'
 AND pg_temp.angler_trip()->'boatLengthFt'='24.5','after a deliberate category removal neither role can rediscover the model via the old observation');
ROLLBACK TO changed;

SELECT pg_temp.publish(jsonb_set(:'legacy_nested'::jsonb,'{offerings,0,tripFeatures}','null'),3,'2025-01-12');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(coalesce(pg_temp.profile()#>'{offerings,0,tripFeatures}','null'::jsonb)='null' AND
 NOT pg_temp.captain_trip() ?| ARRAY['boat','electronicsIds'] AND pg_temp.captain_trip()->'boatLengthFt'='24.5',
 'explicit whole-document null retains its existing full clear semantics while vessel length remains linked');
ROLLBACK TO changed;

SELECT pg_temp.publish(jsonb_set(:'legacy_whole'::jsonb,'{offerings,0,vesselId}','"v2"'),3,'2025-01-12') AS moved \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT id<>:'scope' AND vessel_id='v2' AND NOT facts ?| ARRAY['product:simrad-halo24','brand:Arima','length:24.5']
 AND facts->'length:18'='{"present":true,"day":"2025-01-12"}' AND owner_facts='{}'::jsonb
 FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1'),
 'whole-document omission after reassigning the offering creates a new scope and does not transfer former equipment or owner decisions');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.captain_trip() ?| ARRAY['electronicsIds','boat'] AND pg_temp.captain_trip()->'boatLengthFt'='18'
 AND pg_temp.profile()#>>'{offerings,0,tripFeatures,filleting,status}'='included'
 AND pg_temp.profile()#>>'{offerings,0,tripFeatures,ports,0,name}'='Astoria' AND
 NOT pg_temp.angler_trip() ?| ARRAY['electronicsIds','boatLengthFt'] AND pg_temp.angler_trip()->'gearIds'='[]',
 'public captain/angler reads respect the new vessel and retain legacy booking details');
ROLLBACK TO changed;

SELECT pg_temp.publish(jsonb_set(jsonb_set(:'legacy_nested'::jsonb,'{offerings,0,vesselId}','"v2"'),
 '{offerings,0,tripFeatures}','{"filleting":{"status":"included"}}'),3,'2025-01-12');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.captain_trip() ? 'electronicsIds' AND pg_temp.captain_trip()->'boatLengthFt'='18'
 AND pg_temp.profile()#>>'{offerings,0,tripFeatures,filleting,status}'='included','nested legacy booking fields never copy the former vessel electronics');
ROLLBACK;
