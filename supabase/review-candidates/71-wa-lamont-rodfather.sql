-- NOT applied. Makes wa-163 (Jacob Lamont, Salmon Man Lamont) and wa-164 (Rodney, Rodfather Charters) claimable and
-- reviewable. Rows are copied from docs/research/identity-mapping/washington-unclaimed-review-catalog-v1.json.
-- The seed function requires the catalog lane to be paused; the pause and resume are one transaction, so nobody sees it.
-- Idempotent. Also hides the unreachable Dec 2 "jacob-lamont" row (no identity mapping, claims or reviews) so there is
-- one Jacob; it is kept as a draft, not deleted.
BEGIN;
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=false WHERE singleton;
SELECT rmg_private.seed_wa_review_catalog_v1('[
 {"sourceId":"wa-163","sourceKeySha256":"7490619b819c347401d2ddc5c3071e4b8e90b7aa1f57230cff4de9e0a4526220","listingSha256":"b8c97642a09e3987079734c2bbd523ff9afe31e2dbc49b2a4de451f924c6cf87","holdReason":null},
 {"sourceId":"wa-164","sourceKeySha256":"ebcb7d26caab83d6b04c595c77312ca9bb7576a9d6bc6da69e716b02274b5d38","listingSha256":"f0ac57a71b206c8fb28c812be951e4b3f44cfdea512714cb6545c722193b5b71","holdReason":null}
]'::jsonb);
UPDATE rmg_private.wa_catalog_review_control_v1 SET enabled=true WHERE singleton;
UPDATE public.guides g SET listing_status='draft' WHERE g.slug='jacob-lamont' AND g.listing_status='published'
 AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_identity_map m WHERE m.guide_id=g.id)
 AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id=g.id)
 AND NOT EXISTS (SELECT 1 FROM public.reviews r WHERE r.guide_id=g.id);
COMMIT;
