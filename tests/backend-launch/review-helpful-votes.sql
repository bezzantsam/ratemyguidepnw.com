\set ON_ERROR_STOP on
BEGIN;
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000091','10000000-0000-0000-0000-000000000001',now(),'synthetic helpful votes'),
 ('OR','OG.0000092','10000000-0000-0000-0000-000000000002',now(),'synthetic alternate target');
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object('sourceId','wa-089','sourceKeySha256',repeat('db',32),'listingSha256',repeat('eb',32),'holdReason',NULL)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true WHERE singleton;
SELECT 'wa-089@catalog:'||repeat('eb',32) AS wa_source \gset
SELECT rmg_private.rating_breakdown_target_v1('WA',:'wa_source') AS wa_gid \gset
INSERT INTO public.reviews(guide_id,author_id,quality,body,status,published_at) VALUES(:'wa_gid','00000000-0000-0000-0000-000000000001',4,'WA fixture','published',now()) RETURNING id AS wa_review \gset
\set rid '30000000-0000-0000-0000-000000000001'
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_review_helpful_read_v1('OR','OG.0000091',ARRAY[:'rid'::uuid])=jsonb_build_array(jsonb_build_object('id',:'rid','count',0,'voted',false,'own',false)),'guest sees exact public fields and a zero count');
SELECT public.fixture_assert(NOT has_table_privilege('anon','rmg_private.review_helpful_votes','SELECT') AND NOT has_table_privilege('authenticated','rmg_private.review_helpful_votes','INSERT') AND NOT has_function_privilege('anon','public.rmg_review_helpful_set_v1(text,text,uuid,boolean)','EXECUTE'),'ballots private; anonymous writes denied');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('OR','OG.0000091',:'rid',true) @> '{"count":1,"voted":true}','first vote stored');
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('OR','OG.0000091',:'rid',true) @> '{"count":1,"voted":true}','duplicate request has exactly one vote');
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('WA',:'wa_source',:'wa_review',true) @> '{"count":1,"voted":true}','Washington independent count');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('OR','OG.0000091',:'rid',true) @> '{"count":2,"voted":true}','second account counted independently');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('OR','OG.0000091',:'rid',false) @> '{"count":1,"voted":false}','undo removes only caller vote');
SELECT public.fixture_assert(public.rmg_review_helpful_set_v1('OR','OG.0000091',:'rid',false) @> '{"count":1,"voted":false}','undo retry has no further effect');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
DO $$BEGIN BEGIN PERFORM public.rmg_review_helpful_set_v1('OR','OG.0000091','30000000-0000-0000-0000-000000000001',true); RAISE EXCEPTION 'self vote accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN PERFORM public.rmg_review_helpful_set_v1('OR','OG.0000092','30000000-0000-0000-0000-000000000001',true); RAISE EXCEPTION 'wrong guide accepted'; EXCEPTION WHEN no_data_found THEN NULL; END; END$$;
SELECT public.fixture_assert(public.rmg_review_helpful_read_v1('OR','OG.0000092',ARRAY[:'rid'::uuid,'30000000-0000-0000-0000-000000000002'::uuid])='[]','wrong guide and pending review omitted');
SELECT public.fixture_assert(public.rmg_review_summary('OR','OG.0000091')->>'averageQuality'='5.00' OR (public.rmg_review_summary('OR','OG.0000091')->>'averageQuality')::numeric=5,'guide star rating retained');
RESET ROLE;
UPDATE public.reviews SET status='removed' WHERE id=:'rid';
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(public.rmg_review_helpful_read_v1('OR','OG.0000091',ARRAY[:'rid'::uuid])='[]','removed review count hidden');
DO $$BEGIN BEGIN PERFORM public.rmg_review_helpful_set_v1('OR','OG.0000091','30000000-0000-0000-0000-000000000001',false); RAISE EXCEPTION 'removed review accepted'; EXCEPTION WHEN no_data_found THEN NULL; END; END$$;
ROLLBACK;
