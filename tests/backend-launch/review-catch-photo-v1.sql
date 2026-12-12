-- Disposable role and publication fixture; never use hosted accounts.
BEGIN;
CREATE FUNCTION pg_temp.expect_denied(stmt text,wanted text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM wanted THEN RAISE EXCEPTION 'Expected %, got %',wanted,actual; END IF;
END $$;
CREATE TEMP TABLE photo_fixture(review_id uuid,photo_id uuid,old_id uuid,image bytea,source_id text);
GRANT SELECT,UPDATE,INSERT ON photo_fixture TO authenticated;
GRANT SELECT ON photo_fixture TO anon;
INSERT INTO photo_fixture VALUES('30000000-0000-0000-0000-000000000001',NULL,NULL,
 decode('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64'),'OG.0000001');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'synthetic catch fixture');
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
INSERT INTO rmg_private.catch_photo_processor(key_digest) VALUES(sha256(convert_to(repeat('a',64),'UTF8')));
SELECT public.fixture_assert(NOT has_column_privilege('anon','rmg_private.review_catch_photos','webp','SELECT')
 AND NOT has_table_privilege('authenticated','rmg_private.review_catch_photos','INSERT')
 AND NOT has_table_privilege('authenticated','rmg_private.catch_photo_processor','SELECT')
 AND NOT has_function_privilege('anon','public.rmg_set_catch_photo_v1(text,text,uuid,uuid,bytea,text)','EXECUTE'),
 'only sanitized owner writes; original bytes, keys and authors have no public grant');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image,repeat('a',64)) FROM photo_fixture$q$,'P0002');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image,'untrusted') FROM photo_fixture$q$,'42501');
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image||decode(repeat('00',196608),'hex'),repeat('a',64)) FROM photo_fixture$q$,'23514');
UPDATE photo_fixture SET photo_id=(public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image,repeat('a',64))->>'photoId')::uuid;
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT public.rmg_public_catch_photo_v1('OR',source_id,review_id,photo_id)=encode(image,'base64')
 AND (SELECT photo_id FROM public.rmg_public_review_catch_photo_ids_v1 p WHERE p.review_id=photo_fixture.review_id)=photo_id FROM photo_fixture),
 'anonymous visitor sees only the published derivative and its opaque ID');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,photo_id,NULL,NULL) FROM photo_fixture$q$,'P0002');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
UPDATE photo_fixture SET old_id=photo_id,photo_id=(public.rmg_set_catch_photo_v1('OR',source_id,review_id,photo_id,image,repeat('a',64))->>'photoId')::uuid;
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,old_id,NULL,NULL) FROM photo_fixture$q$,'P0001');
SELECT public.fixture_assert((SELECT old_id<>photo_id AND public.rmg_public_catch_photo_v1('OR',source_id,review_id,old_id) IS NULL FROM photo_fixture),
 'old version cannot fetch or remove its replacement');
SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,photo_id,NULL,NULL) FROM photo_fixture;
SELECT public.fixture_assert((SELECT public.rmg_public_catch_photo_v1('OR',source_id,review_id,photo_id) IS NULL FROM photo_fixture)
 AND EXISTS(SELECT 1 FROM public.public_angler_reviews WHERE id=(SELECT review_id FROM photo_fixture))
 AND NOT EXISTS(SELECT 1 FROM public.rmg_public_review_catch_photo_ids_v1 WHERE review_id=(SELECT review_id FROM photo_fixture)),
 'owner removal preserves the published review');
UPDATE photo_fixture SET photo_id=(public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image,repeat('a',64))->>'photoId')::uuid;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.rmg_report_review('OR',source_id,review_id,'other') FROM photo_fixture;
RESET ROLE;
UPDATE rmg_private.launch_control SET enabled=false WHERE singleton;
SELECT public.fixture_assert((SELECT public.rmg_public_catch_photo_v1('OR',source_id,review_id,photo_id) IS NULL FROM photo_fixture),'paused launch hides existing photo');
UPDATE rmg_private.launch_control SET enabled=true WHERE singleton;
SELECT id AS flag_id FROM public.review_flags WHERE review_id=(SELECT review_id FROM photo_fixture) \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.rmg_resolve_report_v2(:'flag_id','remove','synthetic moderator removal');
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT public.rmg_public_catch_photo_v1('OR',source_id,review_id,photo_id) IS NULL FROM photo_fixture)
 AND NOT EXISTS(SELECT 1 FROM public.public_angler_reviews WHERE id=(SELECT review_id FROM photo_fixture)),
 'moderator removal makes both the photo and the review unavailable immediately');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT pg_temp.expect_denied($q$SELECT public.rmg_set_catch_photo_v1('OR',source_id,review_id,NULL,image,repeat('a',64)) FROM photo_fixture$q$,'P0002');
RESET ROLE;
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.review_catch_photos),'moderation discards stored bytes');
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-150','sourceKeySha256',repeat('a1',32),'listingSha256',repeat('b1',32),'holdReason',NULL)));
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
UPDATE photo_fixture SET source_id='wa-150@catalog:'||repeat('b1',32);
UPDATE photo_fixture SET review_id=(public.rmg_submit_review_v2('WA',source_id,5::smallint,NULL,true,'Synthetic WA review',true,'none',NULL,NULL)->>'id')::uuid;
UPDATE photo_fixture SET photo_id=(public.rmg_set_catch_photo_v1('WA',source_id,review_id,NULL,image,repeat('a',64))->>'photoId')::uuid;
SET LOCAL ROLE anon;
SELECT public.fixture_assert((SELECT public.rmg_public_catch_photo_v1('WA',source_id,review_id,photo_id) IS NOT NULL FROM photo_fixture),
 'exact versioned Washington catalog listing can show its photo');
RESET ROLE;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false WHERE singleton;
SELECT pg_temp.expect_denied($q$SELECT public.rmg_public_catch_photo_v1('WA',source_id,review_id,photo_id) FROM photo_fixture$q$,'P5030');
DELETE FROM public.reviews WHERE id=(SELECT review_id FROM photo_fixture);
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.review_catch_photos),'parent deletion cascades without an orphan');
ROLLBACK;
