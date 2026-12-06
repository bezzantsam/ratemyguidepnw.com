-- Exercises structured-guide-offerings-amenities-v1-rollback.sql in the disposable
-- PostgreSQL 17 fixture. Run by automatic-review-publication-run.sh after every candidate
-- is installed, with psql variables:
--   rollback_sql    path of the rollback candidate
--   base_validator  validator fingerprint captured before the amenities candidate was installed
SELECT c.id AS claim,c.guide_id AS guide FROM public.guide_claims c ORDER BY c.id LIMIT 1 \gset
SELECT u.id AS moderator FROM auth.users u ORDER BY u.id LIMIT 1 \gset
SELECT enabled AS was_enabled FROM rmg_private.guide_offerings_control_v1 WHERE singleton \gset
SELECT '{"vessels":[],"offerings":[
 {"id":"p1","title":"Rollback fixture estuary","jurisdiction":"OR","waterway":"Columbia Estuary","launchArea":"Astoria","species":["Sturgeon"],"months":[6],"vesselId":null,"bookingStyle":"private_boat","duration":"full_day","methodIds":["plunking"],"gearIds":["baitcasting-tackle"],"amenityIds":["drinking-water","snacks"]},
 {"id":"p2","title":"Rollback fixture nearshore","jurisdiction":"WA","waterway":"Pacific nearshore","launchArea":"Ilwaco","species":[],"months":[7],"vesselId":null,"bookingStyle":"per_seat","duration":"half_day","methodIds":["bottom-fishing"],"gearIds":[],"amenityIds":[]}]}'::jsonb AS with_amenities \gset
SELECT jsonb_set(jsonb_set(:'with_amenities'::jsonb,'{offerings,0}',(:'with_amenities'::jsonb#>'{offerings,0}') - 'amenityIds'::text),
 '{offerings,1}',(:'with_amenities'::jsonb#>'{offerings,1}') - 'amenityIds'::text) AS without_amenities \gset
\echo Base validator fingerprint :base_validator
SELECT public.fixture_assert(
 rmg_private.valid_guide_offerings_v1(:'with_amenities'::jsonb,true)
 AND NOT rmg_private.valid_guide_offerings_v1(:'without_amenities'::jsonb,true)
 AND to_regprocedure('rmg_private.guide_offerings_with_amenities_v1(jsonb)') IS NOT NULL
 AND (SELECT md5(p.prosrc)||':'||md5(pg_get_functiondef(p.oid))||':'||COALESCE(p.proacl::text,'default') FROM pg_catalog.pg_proc p WHERE p.oid='rmg_private.valid_guide_offerings_v1(jsonb,boolean)'::regprocedure)<>:'base_validator',
 'amenities validator and backfill helper are installed before the rollback');

INSERT INTO rmg_private.guide_offerings_drafts_v1(claim_id,revision,payload)
 VALUES(:'claim',7,:'with_amenities'::jsonb)
 ON CONFLICT (claim_id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload;
INSERT INTO rmg_private.guide_offerings_proposals_v1
 (guide_id,claim_id,source_id,revision,payload,status,decided_at,decided_by,reason,published_version) VALUES
 (:'guide',:'claim','OG.0009001',9001,:'with_amenities'::jsonb,'pending',NULL,NULL,NULL,NULL),
 (:'guide',:'claim','OG.0009001',9002,:'with_amenities'::jsonb,'approved',now(),:'moderator','Synthetic rollback fixture approval',1),
 (:'guide',:'claim','OG.0009001',9003,:'with_amenities'::jsonb,'rejected',now(),:'moderator','Synthetic rollback fixture rejection',NULL);

-- Row versions change only when a run rewrites a row.
\i :rollback_sql
SELECT (SELECT d.xmin::text FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=:'claim')||':'||
 (SELECT string_agg(p.xmin::text,',' ORDER BY p.revision) FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.claim_id=:'claim' AND p.revision BETWEEN 9001 AND 9003) AS default_versions \gset
\i :rollback_sql

SELECT public.fixture_assert(
 (SELECT d.payload=:'without_amenities'::jsonb AND d.revision=7
  FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=:'claim')
 AND (SELECT count(*)=2 AND bool_and(p.payload=:'without_amenities'::jsonb)
   AND array_agg(p.status ORDER BY p.revision)=ARRAY['pending','rejected']
  FROM rmg_private.guide_offerings_proposals_v1 p WHERE p.claim_id=:'claim' AND p.revision IN (9001,9003))
 AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.payload::text LIKE '%amenityIds%')
 AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.status<>'approved' AND p.payload::text LIKE '%amenityIds%'),
 'default rollback strips amenityIds from drafts, pending and rejected proposals and keeps all other fields');
SELECT public.fixture_assert(
 (SELECT p.payload=:'with_amenities'::jsonb AND p.status='approved' AND p.published_version=1
  FROM rmg_private.guide_offerings_proposals_v1 p WHERE p.claim_id=:'claim' AND p.revision=9002),
 'default rollback leaves the approved proposal payload unchanged');
SELECT public.fixture_assert(
 (SELECT d.xmin::text FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=:'claim')||':'||
 (SELECT string_agg(p.xmin::text,',' ORDER BY p.revision) FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.claim_id=:'claim' AND p.revision BETWEEN 9001 AND 9003)=:'default_versions',
 'a second default rollback rewrites no row');
SELECT public.fixture_assert(
 (SELECT md5(p.prosrc)||':'||md5(pg_get_functiondef(p.oid))||':'||COALESCE(p.proacl::text,'default') FROM pg_catalog.pg_proc p WHERE p.oid='rmg_private.valid_guide_offerings_v1(jsonb,boolean)'::regprocedure)=:'base_validator',
 'rollback restores the base validator source, definition and privileges exactly');
SELECT public.fixture_assert(
 to_regprocedure('rmg_private.guide_offerings_with_amenities_v1(jsonb)') IS NULL
 AND rmg_private.valid_guide_offerings_v1(:'without_amenities'::jsonb,true)
 AND NOT rmg_private.valid_guide_offerings_v1(:'with_amenities'::jsonb,false)
 AND NOT has_function_privilege('anon','rmg_private.valid_guide_offerings_v1(jsonb,boolean)','EXECUTE')
 AND NOT has_function_privilege('authenticated','rmg_private.valid_guide_offerings_v1(jsonb,boolean)','EXECUTE')
 AND (SELECT enabled FROM rmg_private.guide_offerings_control_v1 WHERE singleton)=:'was_enabled'::boolean,
 'restored validator rejects amenityIds again, the helper is gone and the offerings gate is unchanged');

-- Explicit opt-in: approved proposals are stripped too.
SET rmg.amenities_rollback_strip_approved='on';
\i :rollback_sql
SELECT (SELECT d.xmin::text FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=:'claim')||':'||
 (SELECT string_agg(p.xmin::text,',' ORDER BY p.revision) FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.claim_id=:'claim' AND p.revision BETWEEN 9001 AND 9003) AS opt_in_versions \gset
\i :rollback_sql
RESET rmg.amenities_rollback_strip_approved;
SELECT public.fixture_assert(
 (SELECT count(*)=3 AND bool_and(p.payload=:'without_amenities'::jsonb)
   AND array_agg(p.status ORDER BY p.revision)=ARRAY['pending','approved','rejected']
  FROM rmg_private.guide_offerings_proposals_v1 p WHERE p.claim_id=:'claim' AND p.revision BETWEEN 9001 AND 9003)
 AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_offerings_proposals_v1 p WHERE p.payload::text LIKE '%amenityIds%')
 AND (SELECT md5(p.prosrc)||':'||md5(pg_get_functiondef(p.oid))||':'||COALESCE(p.proacl::text,'default') FROM pg_catalog.pg_proc p WHERE p.oid='rmg_private.valid_guide_offerings_v1(jsonb,boolean)'::regprocedure)=:'base_validator',
 'opt-in rollback also strips the approved proposal and keeps the restored validator');
SELECT public.fixture_assert(
 :'opt_in_versions'<>:'default_versions'
 AND split_part(:'opt_in_versions',':',1)=split_part(:'default_versions',':',1)
 AND (SELECT d.xmin::text FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=:'claim')||':'||
 (SELECT string_agg(p.xmin::text,',' ORDER BY p.revision) FROM rmg_private.guide_offerings_proposals_v1 p
  WHERE p.claim_id=:'claim' AND p.revision BETWEEN 9001 AND 9003)=:'opt_in_versions',
 'opt-in rollback rewrites only the approved row and a second opt-in run rewrites no row');
SET rmg.amenities_rollback_strip_approved='yes';
\set ON_ERROR_STOP off
\i :rollback_sql
\set ON_ERROR_STOP on
ROLLBACK;
RESET rmg.amenities_rollback_strip_approved;
SELECT public.fixture_assert(
 (SELECT md5(p.prosrc)||':'||md5(pg_get_functiondef(p.oid))||':'||COALESCE(p.proacl::text,'default') FROM pg_catalog.pg_proc p WHERE p.oid='rmg_private.valid_guide_offerings_v1(jsonb,boolean)'::regprocedure)=:'base_validator',
 'an unrecognised opt-in value aborts the rollback');

DELETE FROM rmg_private.guide_offerings_proposals_v1 WHERE claim_id=:'claim' AND revision BETWEEN 9001 AND 9003;
DELETE FROM rmg_private.guide_offerings_drafts_v1 WHERE claim_id=:'claim' AND revision=7;
