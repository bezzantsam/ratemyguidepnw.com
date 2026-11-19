\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.expect_denial(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN IF SQLSTATE=expected THEN RETURN; ELSE RAISE; END IF; END;
 RAISE EXCEPTION 'Expected SQLSTATE %',expected;
END $$;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES ('OR','one','10000000-0000-0000-0000-000000000001',now(),'fixture'),
 ('OR','two','10000000-0000-0000-0000-000000000002',now(),'fixture'),
 ('WA','wa-one','10000000-0000-0000-0000-000000000001',now(),'fixture');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{}','{}',0)$q$,'P5030');
RESET ROLE;
UPDATE rmg_private.launch_control SET enabled=true;
SET ROLE authenticated;
SELECT pg_temp.expect_denial($q$SELECT public.rmg_own_captain_fishing_draft_v1('OR','one')$q$,'P5030');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{}','{}',0)$q$,'P5030');
RESET ROLE;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
SET ROLE anon;
SELECT pg_temp.expect_denial($q$SELECT public.rmg_own_captain_fishing_draft_v1('OR','one')$q$,'42501');
SET ROLE authenticated;
SELECT pg_temp.expect_denial($q$SELECT * FROM rmg_private.captain_fishing_drafts_v1$q$,'42501');
SELECT pg_temp.expect_denial($q$SELECT rmg_private.captain_fishing_claim_v1('OR','one',true)$q$,'42501');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_own_captain_fishing_draft_v1('WA','wa-one')$q$,'42501');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1(NULL,'one','{}','{}',0)$q$,'42501');
SELECT public.fixture_assert(public.rmg_own_captain_fishing_draft_v1('OR','one')='{"revision":0,"methodIds":[],"gearIds":[]}'::jsonb,'legacy owner has an empty private draft');
SELECT public.fixture_assert(public.rmg_save_captain_fishing_draft_v1('OR','one','{trolling,jigging}','{electric-pot-pullers}',0)='{"revision":1,"methodIds":["trolling","jigging"],"gearIds":["electric-pot-pullers"]}'::jsonb,'approved owner saves selections');
SELECT public.fixture_assert(public.rmg_save_captain_fishing_draft_v1('OR','one','{trolling,jigging}','{electric-pot-pullers}',0)->>'revision'='1','unchanged retry is idempotent');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{trolling}','{}',0)$q$,'P0001');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{trolling,trolling}','{}',1)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{electric-pot-pullers}','{}',1)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{trolling}','{bogus}',1)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{NULL}','{}',1)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','one','{{trolling}}','{}',1)$q$,'23514');
SELECT public.fixture_assert(public.rmg_own_captain_fishing_draft_v1('OR','one')->'gearIds'='["electric-pot-pullers"]'::jsonb,'rejected writes preserve stored draft');
SELECT public.fixture_assert(public.rmg_profile_details('OR','one') IS NULL,'saving draft does not publish or create legacy declarations');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT pg_temp.expect_denial($q$SELECT public.rmg_own_captain_fishing_draft_v1('OR','one')$q$,'42501');
SELECT pg_temp.expect_denial($q$SELECT public.rmg_save_captain_fishing_draft_v1('OR','two','{}','{}',0)$q$,'42501');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.fixture_assert(public.rmg_save_captain_fishing_draft_v1('OR','one','{}','{}',1)->>'revision'='2','owner can clear both optional lists');
RESET ROLE;
UPDATE rmg_private.claim_control_v1 SET enabled=false;
SELECT public.fixture_assert((SELECT revision=2 FROM rmg_private.captain_fishing_drafts_v1),'closing claims preserves stored draft');
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE public.guide_claims SET status='denied' WHERE id='20000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.expect_denial($q$SELECT public.rmg_own_captain_fishing_draft_v1('OR','one')$q$,'42501');
RESET ROLE;
ROLLBACK;
