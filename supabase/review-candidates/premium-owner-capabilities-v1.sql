-- Install after Premium booking, website links, guide replies, and search placements.
BEGIN;
CREATE FUNCTION rmg_private.premium_owner_links_with_capabilities_v1(
 p_action text,p_jurisdiction text,p_source_id text,p_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account jsonb; review_source text; replies boolean:=false; search_enabled boolean;
BEGIN
 -- This call authenticates the current owner, locks the source, and handles any requested edit.
 account:=rmg_private.premium_owner_links_v1(p_action,p_jurisdiction,p_source_id,p_url);
 SELECT EXISTS(SELECT 1 FROM rmg_private.premium_booking_control_v1 WHERE singleton AND enabled AND sponsored_search_enabled)
 INTO search_enabled;
 IF EXISTS(SELECT 1 FROM rmg_private.premium_review_reply_control_v1 WHERE singleton AND enabled) THEN
  review_source:=CASE WHEN p_jurisdiction='WA' THEN replace(p_source_id,'@claim:','@catalog:') ELSE p_source_id END;
  BEGIN
   replies:=coalesce(rmg_private.review_read_target_v1(p_jurisdiction,review_source)
    =rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id),false);
  EXCEPTION WHEN SQLSTATE 'P5030' OR no_data_found THEN
   replies:=false;
  END;
 END IF;
 RETURN account || jsonb_build_object('repliesEnabled',replies,'searchEnabled',search_enabled);
END $$;

CREATE OR REPLACE FUNCTION public.rmg_premium_owner_links_v1(p_action text,p_jurisdiction text,p_source_id text,p_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.premium_owner_links_with_capabilities_v1($1,$2,$3,$4)
$$;
REVOKE ALL ON FUNCTION rmg_private.premium_owner_links_with_capabilities_v1(text,text,text,text),
 public.rmg_premium_owner_links_v1(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.premium_owner_links_with_capabilities_v1(text,text,text,text),
 public.rmg_premium_owner_links_v1(text,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
