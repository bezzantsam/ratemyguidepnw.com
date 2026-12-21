-- Corrected-candidate regression fixture. Every authored change uses the real authenticated RPC.
BEGIN;
INSERT INTO auth.users(id,email_confirmed_at)
 SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,now() FROM generate_series(701,707) n;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000019','10000000-0000-0000-0000-000000000001',now(),'Synthetic previously verified listing');
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.guide_offerings_control_v1 SET enabled=true;
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=true;
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;

CREATE FUNCTION pg_temp.approval_day() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.decided_at:='2020-02-20T12:00:00-08:00'; RETURN NEW; END $$;
CREATE TRIGGER fixture_approval_day BEFORE UPDATE OF status ON rmg_private.guide_offerings_proposals_v1
 FOR EACH ROW WHEN (NEW.status='approved') EXECUTE FUNCTION pg_temp.approval_day();
CREATE FUNCTION pg_temp.approve(v integer,active boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE source jsonb:='{"jurisdiction":"OR","sourceId":"OG.0000001"}'; proposal jsonb; payload jsonb;
 t jsonb:='{"id":"p1","vesselId":"v1","title":"Synthetic trip","jurisdiction":"OR","waterway":"Columbia River","launchArea":"Astoria",
 "species":["Sturgeon"],"months":[6],"bookingStyle":"private_boat","duration":"full_day","methodIds":["jigging"],"gearIds":[],
 "tripFeatures":{"unavailableGearIds":["marine-radar"]}}';
 boat jsonb:='{"id":"v1","label":"Fixture vessel","type":"Ocean charter boat","covered":true,"heated":false,"maxAnglers":6,"fishCare":["Icing"]}';
BEGIN
 payload:=jsonb_build_object('vessels',jsonb_build_array(boat,boat||'{"id":"v2","label":"Other vessel"}'::jsonb),
 'offerings',CASE WHEN active THEN jsonb_build_array(t,t||'{"id":"p2","vesselId":"v2","title":"Other trip"}'::jsonb) ELSE '[]'::jsonb END);
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 PERFORM public.rmg_guide_offerings_authorized_v1('owner_save',source||jsonb_build_object('expectedRevision',v-1,'draft',payload));
 proposal:=public.rmg_guide_offerings_authorized_v1('owner_submit',source||jsonb_build_object('expectedRevision',v));
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
 PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',jsonb_build_object(
  'proposalId',proposal#>'{proposal,id}','approve',true,'reason','Independent synthetic approval'));
END $$;
CREATE FUNCTION pg_temp.pick(pair integer,version integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('offeringId','p'||pair,'vesselId','v'||pair,'publishedVersion',version)
$$;
CREATE FUNCTION pg_temp.actor(n integer) RETURNS text LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-'||lpad(n::text,12,'0'),true)
$$;
CREATE FUNCTION pg_temp.sight(n integer,source text,pick jsonb DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
 PERFORM pg_temp.actor(n);
 result:=public.rmg_instant_review_v1('submit_review',gen_random_uuid(),jsonb_build_object(
  'p_jurisdiction','OR','p_source_id',source,'p_quality',4,'p_body','Original review','p_firsthand',true,'p_relationship','none',
  'p_trip_month','2021-05','p_trip_features','{"gearIds":["marine-radar","downriggers"],"beginnerFriendly":true}'::jsonb)
  ||CASE WHEN pick IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('p_equipment_trip',pick) END);
 RETURN (result->>'id')::uuid;
END $$;
CREATE FUNCTION pg_temp.edit(n integer,rid uuid,extra jsonb,token uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.actor(n);
 RETURN public.rmg_instant_review_v1('submit_revision',token,jsonb_build_object('p_review_id',rid,'p_quality',4,
 'p_body','Edited review','p_firsthand',true,'p_relationship','none','p_trip_month_specified',false)||extra);
END $$;
CREATE FUNCTION pg_temp.denied(n integer,rid uuid,extra jsonb,token uuid DEFAULT gen_random_uuid()) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.edit(n,rid,extra,token);
 RETURN false;
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM='Selected trip changed or is unavailable';
END $$;
CREATE FUNCTION pg_temp.prefill(n integer) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.actor(n);
 RETURN public.rmg_own_review_for_guide('OR','OG.0000001')->'equipmentTrip';
END $$;
CREATE FUNCTION pg_temp.stored_state(rid uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
  'review',(SELECT to_jsonb(r) FROM public.reviews r WHERE r.id=rid),
  'binding',(SELECT to_jsonb(b) FROM rmg_private.review_equipment_bindings_v1 b WHERE b.review_id=rid),
  'origin',(SELECT to_jsonb(o) FROM rmg_private.review_equipment_origins_v1 o WHERE o.review_id=rid),
  'revisions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM rmg_private.review_revisions v WHERE v.review_id=rid),
  'receipts',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.request_id) FROM rmg_private.instant_review_receipts_v1 i WHERE i.review_id=rid))
$$;
CREATE FUNCTION pg_temp.feed() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_public_trip_evidence_v1('OR',NULL,20,'[]')->'items'
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.sight(701,'OG.0000019') AS former \gset
RESET ROLE;
UPDATE rmg_private.guide_identity_map SET source_id='OG.0000001',review_reference='Synthetic current listing'
 WHERE jurisdiction='OR' AND source_id='OG.0000019';
SET LOCAL ROLE authenticated;
SELECT pg_temp.approve(1,true);
SELECT pg_temp.sight(702,'OG.0000001',pg_temp.pick(1,1)) AS first,
 pg_temp.sight(703,'OG.0000001',pg_temp.pick(1,1)) AS second,
 pg_temp.sight(704,'OG.0000001') AS unbound \gset
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=4 AND count(*) FILTER(WHERE source_id='OG.0000019')=1
 FROM rmg_private.review_equipment_origins_v1),'ordinary bound and unbound submissions record their verified sources');
SET LOCAL ROLE authenticated;
SELECT gen_random_uuid() AS rejected_request,gen_random_uuid() AS accepted_request \gset
SELECT public.fixture_assert(pg_temp.denied(701,:'former',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,1)),:'rejected_request')
 AND pg_temp.denied(701,:'former',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,1),'p_source_id','OG.0000001','p_jurisdiction','OR')),
 'the stored former listing cannot select a currently approved offering at another listing on the same guide');
RESET ROLE;
SELECT public.fixture_assert((SELECT body='Original review' FROM public.reviews WHERE id=:'former') AND
 NOT EXISTS(SELECT 1 FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'former') AND
 NOT EXISTS(SELECT 1 FROM rmg_private.instant_review_receipts_v1 WHERE request_id=:'rejected_request'),
 'denied revisions leave the original review, associations and idempotency receipts intact');
SET LOCAL ROLE authenticated;
SAVEPOINT ordinary_edits;
SELECT pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,1)),:'accepted_request') AS receipt \gset
SELECT public.fixture_assert(pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,1)),:'accepted_request')=:'receipt'::jsonb
 AND pg_temp.prefill(702)=pg_temp.pick(2,1),'ordinary route-less marked revision and retry resolve the original live listing');
SELECT pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,1)));
SELECT pg_temp.edit(702,:'first','{}');
SELECT public.fixture_assert(pg_temp.prefill(702)=pg_temp.pick(1,1),'omitting a live binding preserves it on an ordinary edit');
ROLLBACK TO ordinary_edits;
RESET ROLE;
-- Simulate an upgrade over rows that predate per-review origins, without modifying the review itself.
DELETE FROM rmg_private.review_equipment_origins_v1 WHERE review_id IN (:'second',:'unbound');
SET LOCAL ROLE authenticated;
SELECT pg_temp.edit(704,:'unbound',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,1)));
RESET ROLE;
SELECT public.fixture_assert((SELECT source_id='OG.0000001' AND jurisdiction='OR'
 FROM rmg_private.review_equipment_origins_v1 WHERE review_id=:'unbound'),'a unique reviewed legacy source supports and records a deliberate selection');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.feed()) item WHERE item#>'{trip,gearIds}' ? 'marine-radar'),
 'two independent later observers, including a uniquely proven legacy author, satisfy the removal threshold');
RESET ROLE;

-- A second independently reviewed listing for the guide need not publish trips or be enabled.
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('WA','wa-250','10000000-0000-0000-0000-000000000001',now(),'Synthetic independent second listing');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.unique_equipment_review_source_v1('10000000-0000-0000-0000-000000000001')),
 'a second identity without offerings makes legacy lookup ambiguous');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.prefill(703)='null' AND pg_temp.prefill(702)=pg_temp.pick(1,1),
 'readback hides an unproven historical link and preserves the recorded-source author’s verified selection');
SELECT public.fixture_assert(pg_temp.denied(703,:'second',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,1),
 'p_source_id','OG.0000001','p_jurisdiction','OR')) AND pg_temp.denied(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,1))),
 'neither a supplied route for legacy ambiguity nor a route-less local trip tuple on a shared guide establishes a new selection');
SELECT public.fixture_assert(pg_temp.denied(702,:'first','{"p_equipment_trip":null,"p_jurisdiction":"WA","p_source_id":"wa-250"}')
 AND pg_temp.prefill(702)=pg_temp.pick(1,1),'an explicitly mismatched route cannot clear a recorded association');
SAVEPOINT verified_route;
SELECT pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,1),'p_source_id','OG.0000001','p_jurisdiction','OR'));
SELECT public.fixture_assert(pg_temp.prefill(702)=pg_temp.pick(1,1),'a checked source on a marked revision agrees with its persisted origin and live scope');
SELECT pg_temp.edit(702,:'first','{"p_equipment_trip":null,"p_source_id":"OG.0000001","p_jurisdiction":"OR"}');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'first')
 AND (SELECT source_id='OG.0000001' AND jurisdiction='OR' FROM rmg_private.review_equipment_origins_v1 WHERE review_id=:'first'),
 'a verified matching route plus recorded origin can clear on a shared guide and preserves the original listing');
ROLLBACK TO verified_route;
SET LOCAL ROLE anon;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.feed()) item WHERE item#>'{trip,gearIds}' ? 'marine-radar'),
 'the ambiguous legacy author cannot count toward current corroboration');
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=1 FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'second')
 AND rmg_private.current_review_equipment_v1('10000000-0000-0000-0000-000000000001','OG.0000001',:'second','2021-05-01',true,
 '{"gearIds":["downriggers"],"electronicsIds":["simrad-halo24"],"boatLengthFt":22,"boat":{"brand":"Arima"},"beginnerFriendly":false}')
 ='{"gearIds":[],"beginnerFriendly":false}', 'an ambiguous prior binding retains its stored bytes and contributes no current hull, equipment or product');
SET LOCAL ROLE authenticated;
SELECT pg_temp.edit(703,:'second','{}');
RESET ROLE;
SELECT pg_temp.stored_state(:'first') AS recorded_state,pg_temp.stored_state(:'second') AS legacy_state \gset
SELECT public.fixture_assert(:'legacy_state'::jsonb#>>'{review,body}'='Edited review'
 AND :'legacy_state'::jsonb#>>'{binding,scope_id}' IS NOT NULL AND :'legacy_state'::jsonb->'origin'='null',
 'an ordinary edit on an ambiguous legacy review preserves its binding without choosing a listing');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.denied(702,:'first','{"p_equipment_trip":null,"p_body":"Rejected recorded clear"}')
 AND pg_temp.denied(703,:'second','{"p_equipment_trip":null,"p_body":"Rejected legacy clear"}')
 AND pg_temp.denied(703,:'second','{"p_equipment_trip":null,"p_body":"Unproven route","p_jurisdiction":"OR","p_source_id":"OG.0000001"}'),
 'ambiguous route-less clears are denied for both recorded and legacy reviews and a route hint cannot establish missing provenance');
RESET ROLE;
SELECT public.fixture_assert(pg_temp.stored_state(:'first')=:'recorded_state'::jsonb
 AND pg_temp.stored_state(:'second')=:'legacy_state'::jsonb,
 'each denied shared-guide clear preserves the entire review, binding, recorded or missing origin, revision history and receipt set');
DELETE FROM rmg_private.guide_identity_map WHERE jurisdiction='WA' AND source_id='wa-250';
SAVEPOINT remapped;
UPDATE rmg_private.guide_identity_map SET source_id='OG.0000077' WHERE jurisdiction='OR' AND source_id='OG.0000001';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(pg_temp.denied(702,:'first','{"p_equipment_trip":null,"p_body":"Rejected remapped clear"}'),
 'a single available listing that differs from the recorded origin cannot authorize a route-less clear');
RESET ROLE;
SELECT public.fixture_assert(pg_temp.stored_state(:'first')=:'recorded_state'::jsonb,
 'a mismatched single listing leaves the original review, binding, origin, revisions and receipts intact');
ROLLBACK TO remapped;
SELECT scope_id AS retired FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'first' \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.approve(2,false);
SELECT pg_temp.approve(3,true);
SELECT pg_temp.edit(702,:'first','{}');
SELECT public.fixture_assert(pg_temp.prefill(702)='null' AND pg_temp.denied(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,1))),
 'ordinary edit and stale marked selection cannot resurrect a retired association');
RESET ROLE;
SELECT public.fixture_assert((SELECT scope_id=:'retired' FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'first')
 AND NOT EXISTS(SELECT 1 FROM rmg_private.equipment_trip_scopes_v1 WHERE id=:'retired'),
 'retiring and recycling local IDs preserves the historical scope until the author makes a new selection');
SET LOCAL ROLE authenticated;
SAVEPOINT deliberate_reselect;
SELECT pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(2,3)));
SELECT public.fixture_assert(pg_temp.prefill(702)=pg_temp.pick(2,3),'an author may deliberately replace a retired link with a current trip on the same origin');
ROLLBACK TO deliberate_reselect;
SELECT pg_temp.edit(702,:'first','{"p_equipment_trip":null}');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.review_equipment_bindings_v1 WHERE review_id=:'first')
 AND (SELECT source_id='OG.0000001' FROM rmg_private.review_equipment_origins_v1 WHERE review_id=:'first'),
 'explicit clear of a retired association preserves the recorded listing');
SET LOCAL ROLE authenticated;
SELECT pg_temp.edit(702,:'first',jsonb_build_object('p_equipment_trip',pg_temp.pick(1,3)));
SELECT public.fixture_assert(pg_temp.prefill(702)=pg_temp.pick(1,3),'deliberate current selection on the originally verified listing works after retirement and clear');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(name)
 WHERE has_table_privilege(name,'rmg_private.review_equipment_origins_v1','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege(name,'rmg_private.equipment_review_source_v1(uuid,uuid)','EXECUTE')
 OR has_function_privilege(name,'rmg_private.unique_equipment_review_source_v1(uuid)','EXECUTE')),
 'anonymous, authenticated and service clients cannot read or write the attribution table or execute the private resolver');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.feed()::text !~ '(offeringId|vesselId|scopeId|reviewId|guideId|authorId|2021-|OG[.]0000019)',
 'public evidence returns equipment without exposing private origin, scope, date or author');
ROLLBACK;
