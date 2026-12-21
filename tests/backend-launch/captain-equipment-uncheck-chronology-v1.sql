-- Disposable PostgreSQL 17. One approved offering, its originating owner, a separate
-- moderator and one bound firsthand angler. Only historical approval dates are simulated.
BEGIN;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic captain uncheck regression');
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.owner_equipment_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
CREATE FUNCTION pg_temp.approval_day() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.decided_at:=(current_setting('fixture.approval_day')::date+time '12:00') AT TIME ZONE 'America/Los_Angeles'; RETURN NEW; END $$;
CREATE TRIGGER fixture_approval_day BEFORE UPDATE OF status ON rmg_private.guide_offerings_proposals_v1
 FOR EACH ROW WHEN (NEW.status='approved') EXECUTE FUNCTION pg_temp.approval_day();

CREATE FUNCTION pg_temp.publish(version integer,gear jsonb,unavailable jsonb,decision_day date,title text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE source jsonb:='{"jurisdiction":"OR","sourceId":"OG.0000001"}'; saved jsonb; proposal jsonb;
 trip jsonb:='{"id":"p1","vesselId":"v1","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria","months":[6],
 "species":["Sturgeon"],"bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],
 "tripFeatures":{"beginnerFriendly":false,"price":{"cents":42000,"basis":"per_boat"}}}';
 vessel jsonb:='{"id":"v1","label":"Fixture vessel","type":"Ocean charter boat","covered":true,"heated":false,"maxAnglers":6,"fishCare":["Icing"]}';
BEGIN
 trip:=trip||jsonb_build_object('gearIds',gear,'title',title);
 IF unavailable IS NOT NULL THEN trip:=jsonb_set(trip,'{tripFeatures,unavailableGearIds}',unavailable); END IF;
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 saved:=public.rmg_guide_offerings_authorized_v1('owner_save',source||jsonb_build_object('expectedRevision',version-1,
  'draft',jsonb_build_object('offerings',jsonb_build_array(trip),'vessels',jsonb_build_array(vessel))));
 proposal:=public.rmg_guide_offerings_authorized_v1('owner_submit',source||jsonb_build_object('expectedRevision',version));
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
 PERFORM set_config('fixture.approval_day',decision_day::text,true);
 PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
  'proposalId',proposal#>'{proposal,id}','approve',true,'reason','Independent fixture approval'));
 RETURN saved->'draft';
END $$;
CREATE FUNCTION pg_temp.owner_change(scope uuid,version integer,revision integer,id text,present boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 PERFORM public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_set',jsonb_build_object(
 'jurisdiction','OR','sourceId','OG.0000001','scopeId',scope,'expectedPublishedVersion',version,'expectedEquipmentRevision',revision,
 'changes',jsonb_build_array(jsonb_build_object('kind','gear','id',id,'present',present))));
END $$;
CREATE FUNCTION pg_temp.public_state() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('profile',p#>'{profile,offerings,0,gearIds}','captain',c#>'{items,0,trip,gearIds}',
  'angler',a#>'{items,0,trip,gearIds}','title',p#>'{profile,offerings,0,title}',
  'captainBeginner',c#>'{items,0,trip,beginnerFriendly}','anglerBeginner',a#>'{items,0,trip,beginnerFriendly}') FROM
  public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}') p,
  public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]') c,public.rmg_public_trip_evidence_v1('OR',NULL,10,'[]') a
$$;
CREATE FUNCTION pg_temp.matches(state jsonb,id text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(state->'profile' ? id,state->'captain' ? id,state->'angler' ? id)
$$;

SELECT rmg_private.equipment_business_date_v1(statement_timestamp()) AS owner_day,
 rmg_private.equipment_business_date_v1(statement_timestamp())+30 AS later_day,
 rmg_private.equipment_business_date_v1(statement_timestamp())+31 AS affirmative_day \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(1,'["marine-radar","gps-anchor"]',NULL,'2017-03-14','Original charter');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_get','{"jurisdiction":"OR","sourceId":"OG.0000001"}')#>>'{items,0,scopeId}' AS scope \gset
SELECT pg_temp.owner_change(:'scope',1,0,'thermal-camera',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.rmg_instant_review_v1('submit_review',gen_random_uuid(),
 '{"p_jurisdiction":"OR","p_source_id":"OG.0000001","p_quality":4,"p_firsthand":true,"p_relationship":"none","p_body":"Historical radar observation",
 "p_trip_month":"2022-04","p_equipment_trip":{"offeringId":"p1","vesselId":"v1","publishedVersion":1},
 "p_trip_features":{"gearIds":["marine-radar","downriggers"],"beginnerFriendly":true}}')->>'id' AS review_id \gset
RESET ROLE;
SELECT owner_facts AS overrides,facts->'gps-anchor' AS gps FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope' \gset
SELECT public.fixture_assert((SELECT facts->'marine-radar'='{"present":true,"day":"2017-03-14"}' AND
 equipment_revision=1 AND owner_facts=jsonb_build_object('thermal-camera',jsonb_build_object('present',true,'day',:'owner_day'))
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope') AND :'gps'::jsonb='{"present":true,"day":"2017-03-14"}',
 'the initial approved base facts and genuine owner correction have independent dates and revisions');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches(pg_temp.public_state(),'marine-radar')='[true,true,true]'
 AND pg_temp.matches(pg_temp.public_state(),'thermal-camera')='[true,true,false]',
 'the approved profile, captain evidence and independently dated angler evidence carry the original radar; the owner addition is captain-only');

SET LOCAL ROLE authenticated;
SAVEPOINT before_uncheck;
SELECT pg_temp.publish(2,'["gps-anchor"]',NULL,'2020-07-12','Original charter') AS unchecked \gset
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS after_uncheck \gset
RESET ROLE;
SELECT jsonb_build_object('privateBaseRadar',facts->'marine-radar','publishedGear',pg_temp.matches(:'after_uncheck','marine-radar'),
 'equipmentRevision',equipment_revision,'ownerOverride',owner_facts->'thermal-camera') AS uncheck_result
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope';
SELECT public.fixture_assert(:'unchecked'::jsonb#>'{offerings,0,gearIds}'='["gps-anchor"]'
 AND pg_temp.matches(:'after_uncheck','marine-radar')='[false,false,true]'
 AND (SELECT NOT facts ? 'marine-radar' AND facts->'gps-anchor'=:'gps'::jsonb
 AND owner_facts=:'overrides'::jsonb AND equipment_revision=1 AND version=2 AND draft_revision=2
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'ordinary uncheck withdraws the captain positive from profile and captain evidence, creates no false fact or date, and one eligible angler remains visible');
SELECT public.fixture_assert(pg_temp.matches(:'after_uncheck','thermal-camera')='[true,true,false]'
 AND :'after_uncheck'::jsonb->'captainBeginner'='false' AND :'after_uncheck'::jsonb->'anglerBeginner'='true',
 'the independent owner correction and both survey answers survive ordinary uncheck');

SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(3,'["gps-anchor"]','["marine-radar"]','2021-06-19','Original charter') AS unavailable \gset
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS after_removal \gset
RESET ROLE;
SELECT public.fixture_assert(:'unavailable'::jsonb#>'{offerings,0,tripFeatures,unavailableGearIds}'='["marine-radar"]'
 AND pg_temp.matches(:'after_removal','marine-radar')='[false,false,false]'
 AND (SELECT facts->'marine-radar'='{"present":false,"day":"2021-06-19"}' AND facts->'gps-anchor'=:'gps'::jsonb
 AND owner_facts=:'overrides'::jsonb AND equipment_revision=1 AND version=3 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'explicit unavailable creates a dated negative; the single definitely later angler no longer qualifies');
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(4,'["gps-anchor"]','[]','2023-09-01','Original charter') AS cleared \gset
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS after_clear \gset
RESET ROLE;
SELECT public.fixture_assert(:'cleared'::jsonb#>'{offerings,0,tripFeatures,unavailableGearIds}' IS NULL
 AND (SELECT NOT (payload#>'{offerings,0,tripFeatures}') ? 'unavailableGearIds' FROM rmg_private.guide_offerings_proposals_v1
 WHERE revision=4 AND status='approved') AND pg_temp.matches(:'after_clear','marine-radar')='[false,false,false]'
 AND (SELECT facts->'marine-radar'='{"present":false,"day":"2021-06-19"}' AND facts->'gps-anchor'=:'gps'::jsonb
 AND owner_facts=:'overrides'::jsonb AND equipment_revision=1 AND version=4 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'draft [] clears the unavailable list before storage while the previous negative retains its original day, authority and quorum');
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(5,'["gps-anchor"]',NULL,:'later_day','Changed title only');
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS unrelated \gset
RESET ROLE;
SELECT public.fixture_assert(:'unrelated'::jsonb->>'title'='Changed title only' AND pg_temp.matches(:'unrelated','thermal-camera')='[true,true,false]'
 AND pg_temp.matches(:'unrelated','marine-radar')='[false,false,false]' AND
 (SELECT owner_facts=:'overrides'::jsonb AND equipment_revision=1 AND version=5 AND draft_revision=5
 AND facts->'marine-radar'='{"present":false,"day":"2021-06-19"}' AND facts->'gps-anchor'=:'gps'::jsonb
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'a later unrelated approval changes the public title and retains the owner correction, its day and revision, and the earlier negative');
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(6,'["marine-radar","gps-anchor"]',NULL,:'affirmative_day','Changed title only');
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS reselected \gset
RESET ROLE;
SELECT public.fixture_assert(pg_temp.matches(:'reselected','marine-radar')='[true,true,false]'
 AND (SELECT facts->'marine-radar'=jsonb_build_object('present',true,'day',:'affirmative_day') AND facts->'gps-anchor'=:'gps'::jsonb
 AND owner_facts=:'overrides'::jsonb AND equipment_revision=1 AND version=6 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope')
 AND (SELECT body='Historical radar observation' AND trip_features->'gearIds' ? 'marine-radar' FROM public.reviews WHERE id=:'review_id'),
 'deliberate positive re-selection supersedes the dated negative on its own day in both captain reads and preserves the original earlier review');

ROLLBACK TO before_uncheck;
SELECT pg_temp.owner_change(:'scope',1,1,'marine-radar',false);
RESET ROLE;
SELECT owner_facts AS negative FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope' \gset
SET LOCAL ROLE authenticated;
SAVEPOINT same_key_negative;
SELECT pg_temp.publish(2,'["gps-anchor"]',NULL,:'later_day','Original charter');
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS negative_public \gset
RESET ROLE;
SELECT public.fixture_assert(pg_temp.matches(:'negative_public','marine-radar')='[false,false,false]'
 AND (SELECT NOT facts ? 'marine-radar' AND owner_facts=:'negative'::jsonb AND equipment_revision=2 AND version=2
 AND owner_facts->'marine-radar'=jsonb_build_object('present',false,'day',:'owner_day')
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'same-feature direct owner negative and its original day and revision survive ordinary withdrawal of the old approved positive');
ROLLBACK TO same_key_negative;
SELECT pg_temp.owner_change(:'scope',1,2,'marine-radar',true);
RESET ROLE;
SELECT owner_facts AS positive FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope' \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.publish(2,'["gps-anchor"]',NULL,:'later_day','Original charter');
SET LOCAL ROLE anon;
SELECT pg_temp.public_state() AS positive_public \gset
RESET ROLE;
SELECT public.fixture_assert(pg_temp.matches(:'positive_public','marine-radar')='[true,true,false]'
 AND (SELECT NOT facts ? 'marine-radar' AND owner_facts=:'positive'::jsonb AND equipment_revision=3 AND version=2
 AND owner_facts->'marine-radar'=jsonb_build_object('present',true,'day',:'owner_day')
 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'scope'),
 'same-feature direct owner positive, rather than a stale base key, keeps the feature on both captain reads at its original owner date and revision');
ROLLBACK;
