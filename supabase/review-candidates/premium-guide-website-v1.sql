-- Successor to premium-booking-v1. Existing booking-only clients keep their RPC contracts.
BEGIN;
ALTER TABLE rmg_private.premium_bindings_v1 ADD COLUMN website_url text
 CHECK (website_url IS NULL OR rmg_private.valid_premium_booking_url_v1(website_url) IS TRUE);

CREATE OR REPLACE FUNCTION rmg_private.revoke_premium_claim_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE rmg_private.premium_bindings_v1 SET revoked=true,booking_url=NULL,website_url=NULL
 WHERE claim_id=OLD.id AND NOT revoked;
 RETURN NULL;
END $$;

CREATE FUNCTION rmg_private.public_premium_links_v1(p_jurisdiction text,p_source_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('bookingUrl',b.booking_url,'websiteUrl',NULLIF(b.website_url,b.booking_url))
 FROM rmg_private.premium_bindings_v1 b
 WHERE b.id=rmg_private.active_premium_binding_v1(p_jurisdiction,p_source_id)
$$;

CREATE FUNCTION rmg_private.premium_owner_links_v1(p_action text,p_jurisdiction text,p_source_id text,p_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account jsonb; binding uuid; website text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('get','booking','website') OR (p_action='get' AND p_url IS NOT NULL) THEN
  RAISE EXCEPTION 'Unknown guide link operation' USING ERRCODE='22023';
 END IF;
 -- The booking owner operation authenticates and locks the exact claim and binding.
 account:=rmg_private.premium_owner_v1(CASE WHEN p_action='booking' THEN 'save' ELSE 'get' END,
  p_jurisdiction,p_source_id,CASE WHEN p_action='booking' THEN p_url END);
 IF (account->>'active')::boolean THEN
  binding:=rmg_private.active_premium_binding_v1(p_jurisdiction,p_source_id);
 END IF;
 IF p_action='website' THEN
  IF binding IS NULL THEN RAISE EXCEPTION 'Active Premium required' USING ERRCODE='42501'; END IF;
  IF p_url IS NOT NULL AND rmg_private.valid_premium_booking_url_v1(p_url) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Enter a public HTTPS website' USING ERRCODE='22023';
  END IF;
  UPDATE rmg_private.premium_bindings_v1 SET website_url=p_url WHERE id=binding RETURNING website_url INTO STRICT website;
 ELSE
  SELECT website_url INTO website FROM rmg_private.premium_bindings_v1 WHERE id=binding;
 END IF;
 RETURN account || jsonb_build_object('websiteUrl',website);
END $$;

CREATE FUNCTION public.rmg_public_premium_links_v1(p_jurisdiction text,p_source_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.public_premium_links_v1($1,$2)
$$;
CREATE FUNCTION public.rmg_premium_owner_links_v1(p_action text,p_jurisdiction text,p_source_id text,p_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.premium_owner_links_v1($1,$2,$3,$4)
$$;
REVOKE ALL ON FUNCTION rmg_private.public_premium_links_v1(text,text),public.rmg_public_premium_links_v1(text,text),
 rmg_private.premium_owner_links_v1(text,text,text,text),public.rmg_premium_owner_links_v1(text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.public_premium_links_v1(text,text),public.rmg_public_premium_links_v1(text,text)
 TO anon,authenticated;
GRANT EXECUTE ON FUNCTION rmg_private.premium_owner_links_v1(text,text,text,text),public.rmg_premium_owner_links_v1(text,text,text,text)
 TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
