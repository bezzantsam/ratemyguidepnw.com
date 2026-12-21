-- Apply once, in one transaction, after the verified Washington ownership and Premium migration.
DO $preflight$
DECLARE predecessor text;
BEGIN
 SELECT md5(prosrc) INTO STRICT predecessor FROM pg_proc
 WHERE oid='rmg_private.guide_photo_claim_v1(text,text)'::regprocedure;
 IF predecessor NOT IN ('c377fbf609578c92ff821824c42af52a','f48db771e2cf22779ca691b4449dcdce')
 OR to_regprocedure('rmg_private.wa_listed_claim_binding_v1(text,uuid)') IS NULL
 OR to_regprocedure('rmg_private.premium_verified_claim_v1(text,text)') IS NULL THEN
  RAISE EXCEPTION 'Unexpected gallery or verified ownership predecessor';
 END IF;
END $preflight$;

-- An independent Washington pause also closes direct image reads. Uploads already
-- lock this same row FOR SHARE before validating ownership and processing the write.
ALTER TABLE rmg_private.guide_photo_control_v1
 ADD COLUMN washington_enabled boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION rmg_private.guide_photo_claim_v1(j text,s text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id FROM public.guide_claims c
 JOIN auth.users u ON u.id=c.claimant_id AND u.email_confirmed_at IS NOT NULL
  AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
 WHERE c.guide_id=rmg_private.claim_listing_guide_v1(j,s) AND c.status='approved'
  AND EXISTS(SELECT FROM rmg_private.claim_control_v1 WHERE singleton AND enabled)
  AND NOT EXISTS(SELECT FROM public.guide_claims other
   WHERE other.guide_id=c.guide_id AND other.status='approved' AND other.id<>c.id)
  AND (j='OR' OR (j='WA'
   AND EXISTS(SELECT FROM rmg_private.guide_photo_control_v1 WHERE singleton AND washington_enabled)
   AND EXISTS(SELECT FROM rmg_private.wa_listed_claim_binding_v1(s,c.guide_id) b WHERE b.claim_id=c.id)))
$$;
