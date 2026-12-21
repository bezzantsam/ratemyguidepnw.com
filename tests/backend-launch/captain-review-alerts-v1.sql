-- Disposable catalog and auth accounts only. Submit, edit and retry through the authenticated writer.
\set ON_ERROR_STOP on
BEGIN;
UPDATE rmg_private.launch_control SET enabled=true;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(
 jsonb_build_object('sourceId','wa-910','sourceKeySha256',md5('k1')||md5('k2'),'listingSha256',md5('v1')||md5('v2'),'holdReason',null)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
UPDATE rmg_private.instant_review_control_v1 SET enabled=true;
INSERT INTO auth.users(id,email_confirmed_at) SELECT ('55550000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,now() FROM generate_series(1,6)n;
INSERT INTO public.guides(id,slug,full_name,listing_status)
 SELECT ('66660000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'alert-fixture-'||n,'Synthetic guide '||n,'published' FROM generate_series(1,4)n;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 SELECT 'OR','OG.999900'||n,('66660000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,now(),'Synthetic source proof' FROM generate_series(1,4)n;
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES
 ('66660000-0000-0000-0000-000000000001','55550000-0000-0000-0000-000000000001','approved'),
 ('66660000-0000-0000-0000-000000000002','55550000-0000-0000-0000-000000000002','pending');
SELECT review_identity AS wa_gid,listing_sha256 AS version,source_id||'@catalog:'||listing_sha256 AS versioned
 FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-910' \gset
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES(:'wa_gid','55550000-0000-0000-0000-000000000003','pending') RETURNING id AS claim_wa \gset
INSERT INTO rmg_private.wa_listed_claim_bindings_v1(source_id,listing_sha256,guide_id,verification_kind,verification_reference,verified_at,claim_id)
 VALUES('wa-910',:'version',:'wa_gid','verified-first-party','Verified synthetic listing owner',now(),:'claim_wa');
\i :alerts_sql
COMMIT;
\ir ../../supabase/review-candidates/captain-review-alerts-wa-claims-v1.sql
BEGIN;
SELECT encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex') AS db_key \gset
INSERT INTO rmg_private.review_alert_worker_v1(key_digest) VALUES(sha256(convert_to(:'db_key','UTF8')));
UPDATE public.guide_claims SET status='approved' WHERE id=:'claim_wa';
COMMIT;

CREATE FUNCTION pg_temp.post(n integer,st text,src text,token uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claim.sub','55550000-0000-0000-0000-'||lpad(n::text,12,'0'),true);
 RETURN public.rmg_instant_review_v1('submit_review',token,jsonb_build_object('p_jurisdiction',st,'p_source_id',src,
 'p_quality',4,'p_body','Private alert fixture','p_firsthand',true,'p_relationship','none'));
END $$;
SELECT gen_random_uuid() AS token \gset
SET ROLE authenticated;
SELECT pg_temp.post(1,'WA',:'versioned',:'token') AS wa_receipt \gset
SELECT public.fixture_assert(pg_temp.post(1,'WA',:'versioned',:'token')=:'wa_receipt'::jsonb AND
 :'wa_receipt'::jsonb->>'status'='published','approved Oregon captain publishes immediately to Washington and retries once');
SELECT pg_temp.post(3,'OR','OG.9999003',gen_random_uuid()) AS or_receipt \gset
SELECT pg_temp.post(2,'OR','OG.9999003',gen_random_uuid()) AS pending_receipt \gset
SELECT pg_temp.post(4,'OR','OG.9999003',gen_random_uuid()) AS ordinary_receipt \gset
SELECT pg_temp.post(1,'OR','OG.9999004',gen_random_uuid()) AS stale_receipt \gset
SELECT set_config('request.jwt.claim.sub','55550000-0000-0000-0000-000000000001',false);
SELECT public.rmg_instant_review_v1('submit_revision',gen_random_uuid(),jsonb_build_object('p_review_id',:'wa_receipt'::jsonb->>'id',
 'p_quality',5,'p_body','Edited fixture','p_firsthand',true,'p_relationship','none','p_trip_month_specified',false));
RESET ROLE;
UPDATE public.guide_claims SET status='approved' WHERE claimant_id='55550000-0000-0000-0000-000000000002';
UPDATE rmg_private.guide_identity_map SET source_id='OG.9999999' WHERE source_id='OG.9999004';
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.captain_review_alerts_v1) AND
 EXISTS(SELECT 1 FROM public.reviews WHERE id=(:'or_receipt'::jsonb->>'id')::uuid AND status='published'),
 'posting persists before the first worker call, Washington captain can review an unclaimed Oregon listing');
SELECT public.fixture_assert(NOT has_function_privilege('authenticated','public.rmg_lease_review_alert_v1(text)','EXECUTE') AND
 NOT has_function_privilege('authenticated','public.rmg_finish_review_alert_v1(text,uuid,uuid,text,uuid)','EXECUTE') AND
 NOT has_function_privilege('authenticated','rmg_private.alert_context_v1(public.reviews)','EXECUTE') AND
 NOT has_table_privilege('service_role','rmg_private.captain_review_alerts_v1','SELECT') AND
 NOT has_table_privilege('authenticated','rmg_private.alert_approved_claims_v1','SELECT'),
 'worker reads and acknowledgements are restricted; private associations, queue and recipients absent from public roles');
BEGIN;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM public.rmg_lease_review_alert_v1(repeat('x',64)); RAISE EXCEPTION 'Unexpected authorization';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.rmg_finish_review_alert_v1(NULL,gen_random_uuid(),gen_random_uuid(),'retry',NULL); RAISE EXCEPTION 'Unexpected authorization';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.rmg_lease_review_alert_v1(:'db_key') AS first \gset
SELECT public.rmg_lease_review_alert_v1(:'db_key') AS second \gset
SELECT public.rmg_lease_review_alert_v1(:'db_key') AS third \gset
RESET ROLE;
CREATE TEMP TABLE leased AS SELECT j FROM (VALUES(:'first'::jsonb),(:'second'::jsonb),(:'third'::jsonb)) f(j) WHERE j?'review';
SELECT public.fixture_assert((SELECT count(*)=2 FROM leased) AND
 EXISTS(SELECT 1 FROM leased WHERE j->>'review'=:'wa_receipt'::jsonb->>'id' AND j#>>'{authors,0,state}'='OR' AND j#>>'{target,version}'=:'version') AND
 EXISTS(SELECT 1 FROM leased WHERE j->>'review'=:'or_receipt'::jsonb->>'id' AND j#>>'{authors,0,version}'=:'version' AND j#>>'{target,source}'='OG.9999003') AND
 (SELECT state='suppressed' FROM rmg_private.captain_review_alerts_v1 WHERE review_id=(:'stale_receipt'::jsonb->>'id')::uuid) AND
 NOT EXISTS(SELECT 1 FROM rmg_private.captain_review_alerts_v1 WHERE review_id IN
 ((:'pending_receipt'::jsonb->>'id')::uuid,(:'ordinary_receipt'::jsonb->>'id')::uuid)),
 'exact OR and WA authority; retired source, angler, and approval after posting all excluded');
SELECT j->>'review' AS rid,j->>'lease' AS ticket FROM leased WHERE j#>>'{target,state}'='WA' \gset
SAVEPOINT rejection;
SELECT public.fixture_assert(public.rmg_finish_review_alert_v1(:'db_key',:'rid',:'ticket','rejected',NULL)
 AND (SELECT count(*)=1 FROM rmg_private.captain_review_alerts_v1 WHERE review_id=:'rid'),
 'definitive provider rejection is retriable');
SELECT public.fixture_assert((SELECT first_attempt IS NULL AND state='ready' FROM rmg_private.captain_review_alerts_v1 WHERE review_id=:'rid'),
 'known rejected requests remain eligible even following a long outage');
ROLLBACK TO rejection;
SELECT public.fixture_assert(public.rmg_lease_review_alert_v1(:'db_key') IS NULL AND
 NOT public.rmg_finish_review_alert_v1(:'db_key',:'rid',gen_random_uuid(),'sent',gen_random_uuid()) AND
 public.rmg_finish_review_alert_v1(:'db_key',:'rid',:'ticket','retry',NULL),'retry and lease fence protect overlapping workers');
UPDATE rmg_private.captain_review_alerts_v1 SET next_attempt=now() WHERE review_id=:'rid';
SELECT public.rmg_lease_review_alert_v1(:'db_key') AS retry \gset
SELECT public.fixture_assert(:'retry'::jsonb->>'review'=:'rid' AND :'retry'::jsonb->>'lease'<>:'ticket' AND
 public.rmg_finish_review_alert_v1(:'db_key',:'rid',(:'retry'::jsonb->>'lease')::uuid,'sent',gen_random_uuid()) AND
 NOT public.rmg_finish_review_alert_v1(:'db_key',:'rid',:'ticket','retry',NULL),'retry records one provider receipt and stale acknowledgements cannot undo it');
UPDATE rmg_private.captain_review_alerts_v1 SET next_attempt=now(),first_attempt=now()-interval '25 hours' WHERE state='ready';
SELECT public.fixture_assert(public.rmg_lease_review_alert_v1(:'db_key')='{"outcome":"uncertain"}' AND public.rmg_lease_review_alert_v1(:'db_key') IS NULL,
 'expired ambiguous deliveries require reconciliation without a duplicate email');
SELECT public.fixture_assert((SELECT count(*)=1 FROM rmg_private.captain_review_alerts_v1 WHERE review_id=:'rid' AND state='sent') AND
 NOT EXISTS(SELECT 1 FROM public.review_flags WHERE review_id=:'rid') AND
 EXISTS(SELECT 1 FROM public.reviews WHERE id=:'rid' AND status='published'),'retry, revision, and delivery leave a single event and a published unflagged review');
ROLLBACK;

-- Independently recheck the identity on every attempt.
BEGIN;
UPDATE public.guide_claims SET status='denied' WHERE id=:'claim_wa';
SELECT public.fixture_assert((SELECT rmg_private.alert_context_v1(r) IS NULL FROM public.reviews r
 WHERE r.id=(:'or_receipt'::jsonb->>'id')::uuid),'revoked WA proof cannot alert');
UPDATE public.guide_claims SET status='approved' WHERE id=:'claim_wa';
SELECT public.fixture_assert((SELECT rmg_private.alert_context_v1(r) IS NULL FROM public.reviews r
 WHERE r.id=(:'or_receipt'::jsonb->>'id')::uuid),'a later reapproval cannot qualify an earlier review');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('WA','wa-998','66660000-0000-0000-0000-000000000001',now(),'Synthetic ambiguous alternate mapping');
SELECT public.fixture_assert((SELECT rmg_private.alert_context_v1(r) IS NULL FROM public.reviews r
 WHERE r.id=(:'wa_receipt'::jsonb->>'id')::uuid),'ambiguous cross-listing mapped author is held');
ROLLBACK;
