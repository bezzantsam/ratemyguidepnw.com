-- Depends on the exact verified claim and paid-period resolver in premium-booking-v1.
BEGIN;
ALTER TABLE rmg_private.premium_booking_control_v1 ADD COLUMN sponsored_search_enabled boolean NOT NULL DEFAULT false;
CREATE FUNCTION rmg_private.sponsored_search_matches_v1(p_sources text[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF cardinality(p_sources) > 100 OR array_ndims(p_sources) > 1 THEN
   RAISE EXCEPTION 'Invalid search batch' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM rmg_private.premium_booking_control_v1 WHERE singleton AND enabled AND sponsored_search_enabled) THEN
   RETURN ARRAY[]::text[];
 END IF;
 RETURN ARRAY(
   SELECT input FROM (SELECT DISTINCT unnest(p_sources) AS input) candidates
   WHERE length(input) <= 110
   AND CASE
     WHEN input ~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$' THEN rmg_private.active_premium_binding_v1('OR',input) IS NOT NULL
     WHEN input ~ '^wa-[0-9]{3,9}@claim:[a-f0-9]{64}$' THEN rmg_private.active_premium_binding_v1('WA',input) IS NOT NULL
     ELSE false END
 );
END $$;
CREATE FUNCTION public.rmg_sponsored_search_matches_v1(p_sources text[]) RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.sponsored_search_matches_v1(p_sources);
$$;
REVOKE ALL ON FUNCTION rmg_private.sponsored_search_matches_v1(text[]), public.rmg_sponsored_search_matches_v1(text[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.sponsored_search_matches_v1(text[]), public.rmg_sponsored_search_matches_v1(text[]) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
