INSERT INTO rmg_private.guide_identity_map(jurisdiction,source_id,guide_id,reviewed_at,review_reference)
 VALUES('OR','OG.0000001','10000000-0000-0000-0000-000000000001',now(),'Synthetic Premium fixture'),
       ('OR','OG.0000002','10000000-0000-0000-0000-000000000002',now(),'Synthetic Premium fixture');
SELECT rmg_private.seed_wa_review_catalog_v1(jsonb_build_array(jsonb_build_object('sourceId','wa-021','sourceKeySha256',repeat('a',64),
 'listingSha256',repeat('b',64),'holdReason',NULL)));
UPDATE rmg_private.claim_control_v1 SET enabled=true;
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=true;
SELECT review_identity AS anchor FROM rmg_private.wa_catalog_review_targets_v1 WHERE source_id='wa-021' \gset
INSERT INTO public.guide_claims(id,guide_id,claimant_id,status)
 VALUES('20000000-0000-0000-0000-000000000021',:'anchor','00000000-0000-0000-0000-000000000005','approved');
INSERT INTO rmg_private.wa_listed_claim_bindings_v1(claim_id,source_id,guide_id,listing_sha256,verification_kind,verification_reference,verified_at)
 VALUES('20000000-0000-0000-0000-000000000021','wa-021',:'anchor',repeat('b',64),'verified-first-party','offline synthetic operator fixture',now());
SELECT public.fixture_assert((SELECT NOT enabled AND live_mode FROM rmg_private.premium_booking_control_v1 WHERE singleton),'new billing gate defaults closed in live mode');
UPDATE rmg_private.premium_booking_control_v1 SET enabled=true,live_mode=false;
\ir premium-booking-helpers-v1.sql
