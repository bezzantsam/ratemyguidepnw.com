-- Run after Washington private intake and Premium, with Washington intake paused.
-- Premium resolves a verified applicant independently of gallery rollout.
DO $preflight$
BEGIN
 PERFORM 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pause Washington claims before installing the Premium owner adapter'; END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION rmg_private.premium_verified_claim_v1(j text,s text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE
 WHEN j='OR' THEN rmg_private.guide_photo_claim_v1(j,s)
 WHEN j='WA' THEN (
  SELECT c.id FROM rmg_private.wa_listed_claim_binding_v1(s,NULL) b
  JOIN public.guide_claims c ON c.id=b.claim_id AND c.status='approved' AND c.guide_id=b.guide_id
  JOIN auth.users u ON u.id=c.claimant_id AND u.email_confirmed_at IS NOT NULL
    AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
  WHERE s IS NOT NULL AND EXISTS (SELECT 1 FROM rmg_private.claim_control_v1 WHERE singleton AND enabled)
    AND NOT EXISTS (SELECT 1 FROM public.guide_claims other
      WHERE other.guide_id=c.guide_id AND other.status='approved' AND other.id<>c.id)
 ) END
$$;
REVOKE ALL ON FUNCTION rmg_private.premium_verified_claim_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the exact current payment-mode switches, routine identities and grants.
DO $forward$
DECLARE
 item record; def text; old_call text; new_call text; body_hash text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('rmg_private.active_premium_binding_v1(text,text)', '78e28e38add8b4b4a9c6af3bfbbfb317'),
  ('rmg_private.premium_owner_v1(text,text,text,text)', '4cc7f9ef77ab607dde94b7d713cdd500'),
  ('public.rmg_pin_premium_price_v1(uuid,uuid,text,boolean)', '3f280ae241c0138dc0748993bccc1be0'),
  ('rmg_private.premium_owner_links_with_capabilities_v1(text,text,text,text)', '8a7ed0927b8db354afd07f4a4b21c3f7')
 ) AS target(signature,expected_hash)
 LOOP
  SELECT pg_get_functiondef(oid),md5(prosrc) INTO STRICT def,body_hash FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure(item.signature);
  IF item.signature='rmg_private.premium_owner_links_with_capabilities_v1(text,text,text,text)'
     AND body_hash='32df922a706117271dc45657d77c8906' THEN
    -- Managed QA installed the same capabilities routine with its full Washington predecessor.
    -- Normalize to the exact production predecessor before applying the shared ownership check.
    def:=replace(def,'rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id)',
      $call$(SELECT c.guide_id FROM public.guide_claims c WHERE c.id=rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id) AND c.claimant_id=auth.uid() AND c.status='approved')$call$);
    body_hash:=md5(split_part(def,'$function$',2));
  END IF;
  old_call:='rmg_private.guide_photo_claim_v1(';
  new_call:='rmg_private.premium_verified_claim_v1(';
  IF position(new_call IN def)>0 AND position(old_call IN def)=0 THEN
    SELECT md5(replace(prosrc,new_call,old_call)) INTO body_hash FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure(item.signature);
    IF body_hash=item.expected_hash THEN CONTINUE; END IF;
  END IF;
  IF body_hash<>item.expected_hash OR position(old_call IN def)=0 THEN
    RAISE EXCEPTION 'Unexpected predecessor for %',item.signature;
  END IF;
  EXECUTE replace(def,old_call,new_call);
 END LOOP;
END $forward$;
