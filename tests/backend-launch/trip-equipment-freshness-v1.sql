-- Disposable PostgreSQL 17 synthetic fixture after the equipment/decision forwards.
-- Public writes and reads run as their normal roles. Only the moderator clock is simulated.
BEGIN;
INSERT INTO auth.users(id,email_confirmed_at)
 SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,now() FROM generate_series(701,712)n;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic gear fixture');
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;

CREATE FUNCTION pg_temp.moderator_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.decided_at:=current_setting('fixture.approval_at')::timestamptz;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_clock BEFORE UPDATE OF status ON rmg_private.guide_offerings_proposals_v1
 FOR EACH ROW WHEN(NEW.status='approved') EXECUTE FUNCTION pg_temp.moderator_clock();

CREATE FUNCTION pg_temp.approve_fixture(version integer,gear jsonb,day text,retire boolean DEFAULT false,deny_radar boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE source jsonb:='{"jurisdiction":"OR","sourceId":"OG.0000001"}'; draft jsonb; proposal jsonb;
 trip jsonb:='{"id":"p1","title":"Fixture boat trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
 "species":["Sturgeon"],"months":[6],"vesselId":"v1","bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":[]}';
 vessel jsonb:='{"id":"v1","label":"First vessel","type":"Ocean charter boat","covered":true,"heated":false,"maxAnglers":6,"fishCare":["Icing"]}';
BEGIN
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 vessel:=vessel||jsonb_build_object('lengthFt',CASE WHEN version=1 THEN 24.5 ELSE 28 END);
 trip:=trip||jsonb_build_object('tripFeatures',jsonb_build_object('boat',CASE WHEN version=1
  THEN '{"brand":"Arima","model":"19 Sea Ranger"}'::jsonb ELSE '{"brand":"Hewescraft","model":"Sea Runner"}'::jsonb END));
 trip:=jsonb_set(trip,'{tripFeatures}',(trip->'tripFeatures')||
  jsonb_build_object('unavailableGearIds',CASE WHEN deny_radar THEN '["marine-radar"]'::jsonb ELSE '[]'::jsonb END)||
  CASE WHEN version=1 THEN '{"electronicsIds":["simrad-halo24"]}'::jsonb ELSE '{"electronicsIds":[]}'::jsonb END);
 draft:=jsonb_build_object('vessels',jsonb_build_array(vessel,vessel||'{"id":"v2","label":"Second vessel"}'),
  'offerings',CASE WHEN retire THEN '[]'::jsonb ELSE jsonb_build_array(trip||jsonb_build_object('title','Fixture version '||version,'gearIds',gear),
   (trip-'tripFeatures')||'{"id":"p2","vesselId":"v2","title":"Other trip"}') END);
 PERFORM public.rmg_guide_offerings_authorized_v1('owner_save',source||jsonb_build_object('expectedRevision',version-1,'draft',draft));
 proposal:=public.rmg_guide_offerings_authorized_v1('owner_submit',source||jsonb_build_object('expectedRevision',version));
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
 PERFORM set_config('fixture.approval_at',day||'T12:00:00-08:00',true);
 PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
  'proposalId',proposal#>'{proposal,id}','approve',true,'reason','Synthetic independent moderator decision'));
END $$;

CREATE FUNCTION pg_temp.sight(actor int,day text,gear jsonb,offering int,version int,products jsonb DEFAULT NULL, extra jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE input jsonb; uid uuid:=('00000000-0000-0000-0000-'||lpad(actor::text,12,'0'))::uuid;
BEGIN
 PERFORM set_config('request.jwt.claim.sub',uid::text,true);
 input:=jsonb_build_object('p_jurisdiction','OR','p_source_id','OG.0000001','p_quality',5,'p_rebook',true,
  'p_firsthand',true,'p_relationship','none','p_body','Historical fixture review','p_trip_month',day,
  'p_trip_features',jsonb_strip_nulls(jsonb_build_object('gearIds',gear,'electronicsIds',products,'beginnerFriendly',true))||extra);
 IF offering IS NOT NULL THEN input:=input||jsonb_build_object('p_equipment_trip',jsonb_build_object(
  'offeringId','p'||offering,'vesselId','v'||offering,'publishedVersion',version)); END IF;
 RETURN public.rmg_instant_review_v1('submit_review',uid,input);
END $$;
CREATE FUNCTION pg_temp.feed() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.rmg_public_trip_evidence_v1('OR',NULL,100,'[]') $$;
CREATE FUNCTION pg_temp.matches(feature text,field text DEFAULT 'gearIds') RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.feed()->'items') item WHERE (item->'trip'->field) ? feature)
$$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(712,'2015-01','["gps-anchor"]',NULL,NULL);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('gps-anchor'),'a dated unbound firsthand observation remains searchable without a competing captain correction');
SET LOCAL ROLE authenticated;
SELECT pg_temp.approve_fixture(1,'["marine-radar"]','2020-03-20');
SELECT pg_temp.sight(701,'2019-04','["marine-radar","downriggers"]',1,1,NULL,
 '{"boatLengthFt":24.5,"boat":{"brand":"Arima","model":"19 Sea Ranger"}}');
SELECT pg_temp.sight(702,'2019-05','["electric-fishing-reels"]',NULL,NULL);
SELECT pg_temp.sight(703,'2020-04','["marine-radar"]',1,1);
SELECT public.fixture_assert(public.rmg_own_review_for_guide('OR','OG.0000001')->'equipmentTrip'=
 '{"offeringId":"p1","vesselId":"v1","publishedVersion":1}'::jsonb,'only the author reads back the verified current trip binding');
RESET ROLE;
-- Isolate the consumer contract from the independently installed owner-only writer.
SAVEPOINT owner_overlay_contract;
UPDATE rmg_private.equipment_trip_scopes_v1 SET facts=facts||
 '{"marine-radar":{"present":false,"day":"2020-03-21"},"product:simrad-halo24":{"present":true,"day":"2020-03-20"},
   "trolling-rod-holders":{"present":true,"day":"2020-03-21"}}'
 WHERE source_id='OG.0000001' AND offering_id='p1' AND vessel_id='v1';
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT count(*)=1 FROM jsonb_array_elements(
 public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items') i
 WHERE i#>'{trip,gearIds}' ? 'trolling-rod-holders') AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(
 public.rmg_public_captain_trip_evidence_v1('OR',NULL,10,'[]')->'items') i
 WHERE i#>'{trip,gearIds}' ? 'marine-radar' OR i#>'{trip,electronicsIds}' ? 'simrad-halo24'),
 'the live captain discovery reader applies corrections only to the exact trip and cannot revive an explicitly removed category from a product');
ROLLBACK TO owner_overlay_contract;
SELECT to_regprocedure('public.rmg_guide_offerings_owner_equipment_v1(text,jsonb)') IS NOT NULL AS has_owner_writer \gset
\if :has_owner_writer
SAVEPOINT owner_write;
UPDATE rmg_private.owner_equipment_control_v1 SET enabled=true;
-- Set a past civil day for the correction so two definitely later months can be exercised.
CREATE FUNCTION pg_temp.owner_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 SELECT jsonb_object_agg(key,jsonb_set(value,'{day}','"2021-06-20"')) INTO NEW.owner_facts FROM jsonb_each(NEW.owner_facts);
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_owner_clock BEFORE UPDATE OF owner_facts ON rmg_private.equipment_trip_scopes_v1
 FOR EACH ROW EXECUTE FUNCTION pg_temp.owner_clock();
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_get','{"jurisdiction":"OR","sourceId":"OG.0000001"}')
 #>>'{items,0,scopeId}' AS current_scope \gset
SELECT public.rmg_guide_offerings_owner_equipment_v1('owner_equipment_set',jsonb_build_object(
 'jurisdiction','OR','sourceId','OG.0000001','scopeId',:'current_scope','expectedPublishedVersion',1,'expectedEquipmentRevision',0,
 'changes','[{"kind":"gear","id":"downriggers","present":false},{"kind":"gear","id":"marine-radar","present":false}]'::jsonb));
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('downriggers') AND NOT pg_temp.matches('marine-radar') AND
 NOT (public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}')
 #>'{profile,offerings,0,gearIds}') ? 'marine-radar' AND
 NOT coalesce((public.rmg_guide_offerings_public_v1('public_profile','{"jurisdiction":"OR","sourceId":"OG.0000001"}')
 #>'{profile,offerings,0,tripFeatures,electronicsIds}') ? 'simrad-halo24',false),
 'normal verified owner correction immediately suppresses angler-only gear and prior approved equipment and model on the public profile');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(710,'2021-07','["downriggers"]',1,1);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('downriggers'),'one later angler cannot reverse the direct owner correction');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(711,'2021-08','["downriggers"]',1,1);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('downriggers'),'two later anglers restore angler-only gear after a normal owner correction');
ROLLBACK TO owner_write;
\endif
SELECT public.fixture_assert(rmg_private.overlay_trip_equipment_v1(
 '{"id":"p1","gearIds":["marine-radar","manual-downriggers"],"tripFeatures":{"electronicsIds":["simrad-halo24","flir-m232"],"beginnerFriendly":false}}',
 '{"marine-radar":{"present":false},"downriggers":{"present":true},"product:simrad-halo24":{"present":true}}')=
 '{"id":"p1","gearIds":["manual-downriggers"],"tripFeatures":{"electronicsIds":["flir-m232"],"beginnerFriendly":false}}',
 'the shared profile and evidence overlay retains unrelated model, original legacy gear ID and explicit beginner No');
SET LOCAL ROLE authenticated;
SAVEPOINT unchecked;
SELECT pg_temp.approve_fixture(2,'[]','2021-06-20');
SELECT pg_temp.sight(711,'2022-04','["marine-radar"]',1,2,'["simrad-halo24"]');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('marine-radar') AND pg_temp.matches('simrad-halo24','electronicsIds'),
 'ordinary category and model uncheck cannot create a removal or a corroboration requirement');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.equipment_trip_scopes_v1 WHERE offering_id='p1'
 AND facts ?| ARRAY['marine-radar','product:simrad-halo24']),'ordinary unchecked gear and explicitly cleared product selection become unknown');
ROLLBACK TO unchecked;
SELECT pg_temp.approve_fixture(2,'[]','2021-06-20',false,true);
SELECT pg_temp.approve_fixture(3,'[]','2024-01-01');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('marine-radar') AND pg_temp.matches('downriggers')
 AND pg_temp.matches('electric-fishing-reels'),'captain removal filters only the affected feature from anonymous review discovery');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.feed()->'items') i
 WHERE i#>>'{trip,boat,brand}'='Arima' OR i#>>'{trip,boatLengthFt}'='24.5') AND EXISTS(
 SELECT 1 FROM jsonb_array_elements(pg_temp.feed()->'items') i WHERE i#>'{trip,beginnerFriendly}'='true'),
 'superseded hull geometry and catalog model cannot match while the angler beginner answer survives');
SELECT public.fixture_assert(pg_temp.feed()::text !~ 'review_id|scope_id|equipmentTrip|offeringId|vesselId|2021-06|00000000-0000',
 'anonymous evidence carries no reviewer, date or private bindings');
SELECT public.fixture_assert(NOT has_table_privilege('anon','rmg_private.review_equipment_bindings_v1','SELECT')
 AND NOT has_function_privilege('authenticated','rmg_private.bind_review_equipment_v1(uuid,uuid,text,jsonb,boolean)','EXECUTE'),
 'clients cannot access the private binding table or writer');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(704,'2021-07','["marine-radar"]',1,3,'["simrad-halo24"]');
SELECT pg_temp.sight(704,'2021-07','["marine-radar"]',1,3,'["simrad-halo24"]');
SELECT pg_temp.sight(705,'2021-06','["marine-radar"]',1,3,'["simrad-halo24"]');
SELECT pg_temp.sight(706,NULL,'["marine-radar"]',1,3,'["simrad-halo24"]');
SELECT pg_temp.sight(707,'2022-04','["marine-radar"]',NULL,NULL,'["simrad-halo24"]');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('marine-radar') AND NOT pg_temp.matches('simrad-halo24','electronicsIds'),
 'one later angler, repeat receipt, tied month, undated and unbound reports cannot restore a removal or its models');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(710,'2110-08','["marine-radar"]',1,3,'["simrad-halo24"]');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('marine-radar'),'a future trip cannot corroborate a removal');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(708,'2021-08','["marine-radar"]',1,3,'["simrad-halo24"]') AS corroboration \gset
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('marine-radar') AND pg_temp.matches('simrad-halo24','electronicsIds'),
 'a second independent later linked angler restores current category and model after an unrelated later title edit');
RESET ROLE;
UPDATE public.reviews SET status='removed' WHERE id=(:'corroboration'::jsonb->>'id')::uuid;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('marine-radar') AND NOT pg_temp.matches('simrad-halo24','electronicsIds'),
 'takedown immediately removes corroboration');
SET LOCAL ROLE authenticated;
SAVEPOINT generic_reinstatement;
SELECT pg_temp.approve_fixture(4,'["marine-radar"]','2024-06-20');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('simrad-halo24','electronicsIds'),
 'generic reinstallation cannot revive a pre-reinstallation angler-only model');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(711,'2024-08','["marine-radar"]',1,4,'["simrad-halo24"]');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('simrad-halo24','electronicsIds'),
 'a firsthand exact model sighting after generic reinstallation is current');
ROLLBACK TO generic_reinstatement;
SELECT pg_temp.sight(709,'2019-04','["marine-radar"]',2,3);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('marine-radar') AND NOT pg_temp.matches('simrad-halo24','electronicsIds'),
 'the other offering and vessel remain independent of the corrected radar');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000709',true);
SELECT public.rmg_own_review_for_guide('OR','OG.0000001')->>'id' AS revising \gset
SELECT jsonb_build_object('p_review_id',:'revising','p_quality',4,'p_rebook',true,'p_firsthand',true,
 'p_relationship','none','p_trip_month_specified',false,'p_body','An unrelated historical revision') AS edit \gset
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb);
SELECT public.fixture_assert(public.rmg_own_review_for_guide('OR','OG.0000001')->'equipmentTrip'=
 '{"offeringId":"p2","vesselId":"v2","publishedVersion":3}'::jsonb,'unrelated revision preserves the verified binding');
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),:'edit'::jsonb||'{"p_equipment_trip":null}');
SELECT public.fixture_assert(public.rmg_own_review_for_guide('OR','OG.0000001')->'equipmentTrip'='null'::jsonb,'explicit unbinding clears the private selection');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('marine-radar'),'unbound review cannot continue to override a disputed category');
SET LOCAL ROLE authenticated;
SELECT pg_temp.approve_fixture(4,'[]','2024-02-10',true);
SELECT pg_temp.approve_fixture(5,'[]','2024-03-10');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('downriggers'),'retiring and reusing a trip-vessel pair cannot resurrect prior bound evidence');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM pg_temp.sight(711,'2024-05','["fishfinders"]',1,3);
  RAISE EXCEPTION 'stale selection unexpectedly accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM<>'Selected trip changed or is unavailable' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM public.reviews WHERE author_id='00000000-0000-0000-0000-000000000711'),
 'stale selection rolls back review, audit and receipt');
SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(711,'2024-05','["fishfinders"]',1,5);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.rmg_guide_offerings_authorized_v1('owner_save',
 '{"jurisdiction":"OR","sourceId":"OG.0000001","expectedRevision":5,"draft":{"vessels":[],"offerings":[]}}');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.matches('fishfinders'),'an unapproved draft removal has no effect on discovery');
SET LOCAL ROLE authenticated;
SELECT pg_temp.approve_fixture(7,'[]','2024-05-15');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT pg_temp.matches('fishfinders'),'a removed and recreated saved-draft pair starts a new scope at approval');
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=1 FROM public.reviews WHERE author_id='00000000-0000-0000-0000-000000000711')
 AND EXISTS(SELECT 1 FROM public.reviews WHERE author_id='00000000-0000-0000-0000-000000000701'
  AND body='Historical fixture review' AND trip_features->'gearIds' ? 'marine-radar'),
 'successful retry has one review and supersession preserves historical review content');
ROLLBACK;
