-- Migration 39: public "has an approved owner" flag for listings (patch 39).
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires the claim foundation: public.guide_claims, rmg_private.claim_listing_guide_v1 (Oregon / national) and
-- rmg_private.wa_listed_claim_bindings_v1 (Washington, wa-listed-claims-v1).
--
-- The profile page hides "I'm <name> — claim this profile" once a listing has an approved owner. Until now the only
-- public signal was a published "From the captain" checklist, so an approved owner who never filled it in (for
-- example OG.0003297) still got the button. This function answers exactly that question for up to 200 listings:
--   rmg_listings_claimed_v1('[{"jurisdiction":"OR","sourceId":"OG.0003297"}, ...]')
--     -> {"claimed":[{"jurisdiction":"OR","sourceId":"OG.0003297"}]}   (the subset with an approved owner)
-- It returns only listing ids the caller sent. No claimant, claim id, status other than approved, date or count is
-- exposed. Washington listings are named by their public wa-NNN id: claimed when an approved claim is bound to that
-- directory listing. Oregon and national listings resolve through the published identity map (claim_listing_guide_v1).

CREATE FUNCTION public.rmg_listings_claimed_v1(p_listings jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE item jsonb; j text; s text; hit boolean; claimed jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_listings) IS DISTINCT FROM 'array' OR jsonb_array_length(p_listings) > 200 THEN
    RAISE EXCEPTION 'Send a list of at most 200 listings' USING ERRCODE = '22023';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_listings) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR (item - ARRAY['jurisdiction','sourceId']) <> '{}'::jsonb THEN
      RAISE EXCEPTION 'Invalid listing' USING ERRCODE = '22023';
    END IF;
    j := item ->> 'jurisdiction'; s := item ->> 'sourceId';
    IF NOT COALESCE(CASE j
        WHEN 'OR' THEN s ~ '^OG[.][0-9]{7}([.][A-Z0-9&]+)?$'
        WHEN 'WA' THEN s ~ '^wa-[0-9]{3,9}$'
        WHEN 'US' THEN char_length(s) <= 100 AND s ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        ELSE false END, false) THEN
      RAISE EXCEPTION 'Invalid listing' USING ERRCODE = '22023';
    END IF;
    -- Computed first: PL/pgSQL ends an IF condition at its first THEN, so no CASE inside the IF.
    IF j = 'WA' THEN
      hit := EXISTS (SELECT 1 FROM rmg_private.wa_listed_claim_bindings_v1 b
        JOIN public.guide_claims c ON c.id = b.claim_id AND c.guide_id = b.guide_id AND c.status = 'approved'
        WHERE b.source_id = s);
    ELSE
      hit := EXISTS (SELECT 1 FROM public.guide_claims c
        WHERE c.guide_id = rmg_private.claim_listing_guide_v1(j, s) AND c.status = 'approved');
    END IF;
    IF hit AND NOT claimed @> jsonb_build_array(jsonb_build_object('jurisdiction', j, 'sourceId', s)) THEN
      claimed := claimed || jsonb_build_array(jsonb_build_object('jurisdiction', j, 'sourceId', s));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('claimed', claimed);
END $f$;

REVOKE ALL ON FUNCTION public.rmg_listings_claimed_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_listings_claimed_v1(jsonb) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
