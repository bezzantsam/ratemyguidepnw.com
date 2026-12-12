-- Add after the version-bound WA claim schema. Safe to rerun when enabling that lane.
BEGIN;
-- A concurrent claim decision must either precede this reconciliation or execute the new trigger resolver.
LOCK TABLE public.guide_claims IN SHARE ROW EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION rmg_private.alert_claim_listing_v1(c public.guide_claims)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE u.jurisdiction
  WHEN 'OR' THEN CASE WHEN rmg_private.oregon_claim_guide_v1('OR',u.source_id)=c.guide_id
   THEN jsonb_build_object('state','OR','source',u.source_id) END
  WHEN 'WA' THEN (
   SELECT jsonb_build_object('state','WA','source',b.source_id,'kind','catalog','version',b.listing_sha256)
   FROM rmg_private.wa_listed_claim_binding_v1(NULL,c.guide_id) b
   WHERE b.claim_id=c.id AND b.guide_id=c.guide_id AND b.source_id=u.source_id
  )
 END
 FROM rmg_private.unique_equipment_review_source_v1(c.guide_id) u WHERE c.status='approved'
$$;
REVOKE ALL ON FUNCTION rmg_private.alert_claim_listing_v1(public.guide_claims) FROM PUBLIC,anon,authenticated,service_role;

-- The bridge cannot prove the date on which alerts first recognized an older WA approval.
-- Its first verified reconciliation starts eligibility now. Replays preserve that date and the Oregon receipts.
INSERT INTO rmg_private.alert_approved_claims_v1(claim_id,actor_id,guide_id,listing,since)
 SELECT c.id,c.claimant_id,c.guide_id,scope.listing,statement_timestamp()
 FROM public.guide_claims c
 CROSS JOIN LATERAL (SELECT rmg_private.alert_claim_listing_v1(c) AS listing) scope
 WHERE c.status='approved' AND scope.listing->>'state'='WA'
 ON CONFLICT(claim_id) DO NOTHING;
COMMIT;
