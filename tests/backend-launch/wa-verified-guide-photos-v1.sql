-- Disposable PG17. All actors, publications and evidence below are synthetic.
BEGIN;
\ir premium-booking-helpers-v1.sql
CREATE FUNCTION pg_temp.wa_source() RETURNS text LANGUAGE sql AS $$ SELECT 'wa-901@claim:'||repeat('8',64) $$;
CREATE FUNCTION pg_temp.photo(n integer) RETURNS uuid LANGUAGE sql AS $$
 SELECT ('f0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.upload(n integer,slot integer,permission boolean DEFAULT true,j text DEFAULT 'WA',s text DEFAULT pg_temp.wa_source())
 RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_manage_guide_photo_v1('publish',j,s,pg_temp.photo(n),slot,NULL,
  decode('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64'),repeat('b',64),permission)
$$;
CREATE FUNCTION pg_temp.read_photo(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.rmg_read_guide_photos_v1('WA',pg_temp.wa_source(),pg_temp.photo(n))
$$;
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false;
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object(
 'sourceId','wa-901','sourceKeySha256',repeat('7',64),'listingSha256',repeat('8',64),'holdReason',NULL)));
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
INSERT INTO auth.users(id,email_confirmed_at) VALUES('00000000-0000-0000-0000-000000000906',now());
INSERT INTO rmg_private.guide_photo_control_v1(singleton,enabled,key_digest) VALUES(true,true,sha256(convert_to(repeat('b',64),'UTF8')))
 ON CONFLICT(singleton) DO UPDATE SET enabled=true,key_digest=excluded.key_digest;
SELECT public.fixture_assert((SELECT NOT washington_enabled FROM rmg_private.guide_photo_control_v1 WHERE singleton),
 'WA photo install defaults closed independently of open WA claims and Oregon photos');
INSERT INTO public.guides(id,slug,full_name,listing_status) VALUES('10000000-0000-0000-0000-000000000901','synthetic-oregon-photo-control','Synthetic studio portrait','published');
INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000901','10000000-0000-0000-0000-000000000901',now(),'Offline Oregon control');
INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES('10000000-0000-0000-0000-000000000901','00000000-0000-0000-0000-000000000005','approved');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';
SELECT pg_temp.upload(940,0,true,'OR','OG.0000901');
RESET ROLE;
UPDATE rmg_private.guide_photo_control_v1 SET washington_enabled=true;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000906';
SELECT (public.rmg_submit_claim_v1('WA',pg_temp.wa_source(),'Test owner','Fixture charter','Proof for a strictly local fixture.')->>'id')::uuid AS claim \gset
SELECT pg_temp.premium_deny('SELECT pg_temp.upload(941,0)','42501');
SELECT pg_temp.premium_deny('SELECT pg_temp.upload(942,1)','42501');
SET LOCAL ROLE anon;
SELECT public.fixture_assert(public.rmg_read_guide_photos_v1('WA',pg_temp.wa_source())='[]'::jsonb AND pg_temp.read_photo(941) IS NULL,'pending WA owner cannot publish; guest has no image');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000004';
SELECT pg_temp.premium_deny(format($q$SELECT public.rmg_decide_claim_v1(%L,true,'Independent local approval attempt')$q$,:'claim'),'P0001');
RESET ROLE;
SELECT rmg_private.verify_wa_listed_claim_v1(:'claim','wa-901',repeat('8',64),'verified-first-party','Disposable business control evidence');
SET LOCAL ROLE authenticated;
SELECT public.fixture_assert(public.rmg_decide_claim_v1(:'claim',true,'Independent moderator verified the local claim')->>'status'='approved','independent operator approves the exact claim');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000006';
SELECT pg_temp.premium_deny('SELECT pg_temp.upload(941,0)','42501');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000906';
SELECT pg_temp.premium_deny('SELECT pg_temp.upload(942,1,false)','42501');
SELECT pg_temp.premium_deny($q$SELECT pg_temp.upload(941,0,true,'WA','wa-901@claim:'||repeat('9',64))$q$,'P0002');
SELECT pg_temp.upload(941,0),pg_temp.upload(942,1);
SET LOCAL ROLE anon;
SELECT public.fixture_assert(jsonb_array_length(public.rmg_read_guide_photos_v1('WA',pg_temp.wa_source()))=2
 AND pg_temp.read_photo(941) IS NOT NULL AND pg_temp.read_photo(942) IS NOT NULL
 AND public.rmg_read_guide_photos_v1('WA','wa-901@claim:'||repeat('9',64),pg_temp.photo(941)) IS NULL
 AND public.rmg_read_guide_photos_v1('OR','OG.0000901',pg_temp.photo(941)) IS NULL,
 'guest sees only the approved owner portrait and trip image at the exact WA version');
RESET ROLE;
UPDATE rmg_private.premium_booking_control_v1 SET enabled=true,live_mode=false;
SELECT public.fixture_assert(public.rmg_public_premium_links_v1('WA',pg_temp.wa_source()) IS NULL,'owner photos publish without Premium');
SELECT pg_temp.activate_premium('WA',pg_temp.wa_source(),'photoindependent','00000000-0000-0000-0000-000000000906');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000906';
SELECT public.rmg_premium_owner_links_v1('booking','WA',pg_temp.wa_source(),'https://fixture.example.com/wa');
RESET ROLE;
UPDATE rmg_private.guide_photo_control_v1 SET washington_enabled=false;
SELECT public.fixture_assert(pg_temp.read_photo(941) IS NULL AND pg_temp.read_photo(942) IS NULL
 AND public.rmg_read_guide_photos_v1('OR','OG.0000901',pg_temp.photo(940)) IS NOT NULL
 AND public.rmg_public_premium_links_v1('WA',pg_temp.wa_source())->>'bookingUrl'='https://fixture.example.com/wa',
 'WA-only photo rollback closes direct image URLs and preserves Oregon photos and Washington Premium');
UPDATE rmg_private.guide_photo_control_v1 SET washington_enabled=true;
SET LOCAL ROLE authenticated;
SELECT public.rmg_manage_guide_photo_v1('delete','WA',pg_temp.wa_source(),pg_temp.photo(941),0);
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000006';
SELECT public.rmg_manage_guide_photo_v1('report','WA',pg_temp.wa_source(),pg_temp.photo(942),p_reason=>'permission');
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000004';
SELECT public.rmg_manage_guide_photo_v1('remove','WA',pg_temp.wa_source(),pg_temp.photo(942));
SET LOCAL ROLE anon;
SELECT public.fixture_assert(pg_temp.read_photo(941) IS NULL AND pg_temp.read_photo(942) IS NULL,'owner withdrawal and moderator takedown invalidate old guest URLs');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000906';
SELECT pg_temp.upload(943,0);
RESET ROLE;
UPDATE public.guide_claims SET status='denied' WHERE id=:'claim';
SELECT public.fixture_assert(pg_temp.read_photo(943) IS NULL
 AND NOT EXISTS(SELECT FROM rmg_private.guide_photos_v1 WHERE id=pg_temp.photo(943)),'revoked ownership withdraws the last WA photo');
ROLLBACK;
