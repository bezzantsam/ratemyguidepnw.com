BEGIN;
CREATE FUNCTION pg_temp.deny(stmt text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE stmt;
 EXCEPTION WHEN OTHERS THEN IF SQLSTATE=expected THEN RETURN; ELSE RAISE; END IF; END;
 RAISE EXCEPTION 'Expected denial %',expected;
END $$;
CREATE FUNCTION pg_temp.photo(n int) RETURNS uuid LANGUAGE sql AS $$
 SELECT ('f0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.upload(n int,slot int,previous int DEFAULT NULL,j text DEFAULT 'OR',s text DEFAULT 'OG.0000001',
 permission boolean DEFAULT true,k text DEFAULT repeat('a',64)) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_manage_guide_photo_v1('publish',j,s,pg_temp.photo(n),slot,pg_temp.photo(previous),
  decode('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64'),k,permission)
$$;
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic portrait fixture');
UPDATE rmg_private.claim_control_v1 SET enabled=true;
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('OR','OG.0000001') IS NULL,'control defaults closed');
INSERT INTO rmg_private.guide_photo_control_v1(enabled,key_digest) VALUES(true,sha256(convert_to(repeat('a',64),'UTF8')));
SELECT public.fixture_assert(NOT has_table_privilege('anon','rmg_private.guide_photos_v1','SELECT')
 AND NOT has_table_privilege('authenticated','rmg_private.guide_photos_v1','INSERT')
 AND NOT has_table_privilege('authenticated','rmg_private.guide_photo_reports_v1','SELECT')
 AND NOT has_table_privilege('authenticated','rmg_private.guide_photo_control_v1','SELECT'),'raw bytes, report identities and key inaccessible');
SET LOCAL ROLE anon;
SELECT pg_temp.deny($q$SELECT pg_temp.upload(1,0)$q$,'42501');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT pg_temp.deny($q$SELECT pg_temp.upload(1,0)$q$,'42501');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT pg_temp.deny($q$SELECT pg_temp.upload(1,0,NULL,'OR','OG.0000001',false)$q$,'42501');
SELECT pg_temp.deny($q$SELECT pg_temp.upload(1,0,NULL,'OR','OG.0000001',true,'bad')$q$,'42501');
SELECT pg_temp.deny($q$SELECT pg_temp.upload(1,9)$q$,'22023');
SELECT pg_temp.upload(1,0),pg_temp.upload(2,1);
SELECT pg_temp.upload(2,1);
SELECT pg_temp.deny($q$SELECT pg_temp.upload(9,0)$q$,'P0001');
SELECT pg_temp.upload(3,0,1);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(jsonb_array_length(public.rmg_read_guide_photos_v1('OR','OG.0000001'))=2
 AND public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(3)) IS NOT NULL
 AND public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(1)) IS NULL
 AND public.rmg_read_guide_photos_v1('OR','OG.0000002',pg_temp.photo(3)) IS NULL,
 'portrait and trip derivatives published, replaced or other-listing URL unavailable');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.rmg_manage_guide_photo_v1('report','OR','OG.0000001',pg_temp.photo(3),p_reason=>'permission');
SELECT public.rmg_manage_guide_photo_v1('report','OR','OG.0000001',pg_temp.photo(3),p_reason=>'permission');
SELECT pg_temp.deny($q$SELECT public.rmg_manage_guide_photo_v1('queue')$q$,'42501');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT public.fixture_assert(public.rmg_manage_guide_photo_v1('queue')='[]'::jsonb,'self-conflicted reports are reserved for another operator');
SELECT pg_temp.deny($q$SELECT public.rmg_manage_guide_photo_v1('dismiss','OR','OG.0000001',pg_temp.photo(3))$q$,'42501');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.fixture_assert(jsonb_array_length(public.rmg_manage_guide_photo_v1('queue'))=1,'one report entry, operator only');
SELECT public.rmg_manage_guide_photo_v1('dismiss','OR','OG.0000001',pg_temp.photo(3));
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.fixture_assert(public.rmg_manage_guide_photo_v1('report','OR','OG.0000001',pg_temp.photo(3),p_reason=>'permission')->>'status'='reviewed',
 'repeat receipt accurately states the same reason has been reviewed');
SELECT public.fixture_assert(public.rmg_manage_guide_photo_v1('report','OR','OG.0000001',pg_temp.photo(3),p_reason=>'privacy')->>'status'='received',
 'different reason reopens a dismissed photo report');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',true);
SELECT public.fixture_assert(public.rmg_manage_guide_photo_v1('queue','WA')='[]'::jsonb,'queue scoped before limiting');
SELECT public.rmg_manage_guide_photo_v1('remove','OR','OG.0000001',pg_temp.photo(3));
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(3)) IS NULL,'takedown invalidates direct URL');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
SELECT pg_temp.deny($q$SELECT pg_temp.upload(3,0)$q$,'23505');
SELECT public.rmg_manage_guide_photo_v1('delete','OR','OG.0000001',pg_temp.photo(2),1);
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(2)) IS NULL,'owner removal invalidates direct URL');
SELECT pg_temp.upload(4,0);
RESET ROLE;
UPDATE auth.users SET deleted_at=now() WHERE id='00000000-0000-0000-0000-000000000005';
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(4)) IS NULL,
 'soft-deleted owner loses public photo visibility immediately');
UPDATE auth.users SET deleted_at=NULL WHERE id='00000000-0000-0000-0000-000000000005';
UPDATE rmg_private.guide_photo_control_v1 SET enabled=false;
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(4)) IS NULL,'paused feature hides direct image');
UPDATE rmg_private.guide_photo_control_v1 SET enabled=true;
UPDATE public.guide_claims SET status='denied' WHERE id='20000000-0000-0000-0000-000000000001';
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM rmg_private.guide_photos_v1) AND EXISTS(SELECT 1 FROM public.reviews),'claim loss purges photos and preserves reviews');

SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object('sourceId','wa-021','sourceKeySha256',repeat('a',64),
 'listingSha256',repeat('b',64),'holdReason',NULL)));
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
SELECT review_identity AS anchor FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
INSERT INTO public.guide_claims(id,guide_id,claimant_id,status) VALUES(pg_temp.photo(11),:'anchor','00000000-0000-0000-0000-000000000005','approved');
SET LOCAL ROLE authenticated;
SELECT pg_temp.deny($q$SELECT pg_temp.upload(6,0,NULL,'WA','wa-021@claim:'||repeat('b',64))$q$,'42501');
RESET ROLE;
INSERT INTO rmg_private.wa_listed_claim_bindings_v1(claim_id,source_id,guide_id,listing_sha256,verification_kind,verification_reference,verified_at)
 VALUES(pg_temp.photo(11),'wa-021',:'anchor',repeat('b',64),'verified-first-party','offline synthetic operator fixture',now());
SET LOCAL ROLE authenticated;
SELECT pg_temp.upload(6,0,NULL,'WA','wa-021@claim:'||repeat('b',64));
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('WA','wa-021@claim:'||repeat('b',64),pg_temp.photo(6)) IS NOT NULL
 AND public.rmg_read_guide_photos_v1('OR','OG.0000001',pg_temp.photo(6)) IS NULL
 AND public.rmg_read_guide_photos_v1('WA','wa-021@claim:'||repeat('c',64),pg_temp.photo(6)) IS NULL,'WA requires exact versioned verified binding');
RESET ROLE;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false;
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('WA','wa-021@claim:'||repeat('b',64),pg_temp.photo(6)) IS NULL,
 'jurisdiction gate closes direct WA photo reads');
ROLLBACK;
