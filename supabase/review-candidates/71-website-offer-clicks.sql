-- Migration 71: clicks on the links to /guide-websites, counted per placement. Apply in ONE transaction.
-- A. rmg_private.website_offer_clicks_daily(day, placement, clicks): one row per Pacific day and placement, one integer.
--    No IP, user agent, page path, cookie or user id is ever stored.
-- B. public.rmg_website_offer_click_v1(p_placement): SECURITY DEFINER, search_path ''. service_role ONLY (the server's
--    /api/website-offer-click route). Adds one; an unknown placement is refused; a day is capped at 1,000,000.
-- C. public.rmg_website_offer_clicks_v1(): site-admin-only (else 42501), granted to authenticated only. Returns
--    {placement: {today, last7, last30}} for every placement, zeros included.
-- Requires: public.is_site_admin(), schema rmg_private.

DO $pre$
BEGIN
  IF to_regprocedure('public.is_site_admin()') IS NULL OR to_regnamespace('rmg_private') IS NULL THEN
    RAISE EXCEPTION '71: public.is_site_admin() or schema rmg_private is missing' USING ERRCODE = 'P5071';
  END IF;
END $pre$;

CREATE TABLE rmg_private.website_offer_clicks_daily (
  day date NOT NULL,
  placement text NOT NULL CHECK (placement IN ('header', 'home', 'for-guides', 'claim')),
  clicks integer NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  PRIMARY KEY (day, placement)
);
COMMENT ON TABLE rmg_private.website_offer_clicks_daily IS
  'Daily clicks per placement (Pacific day). Never store IP, user agent, path, cookie or user id here.';
ALTER TABLE rmg_private.website_offer_clicks_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.website_offer_clicks_daily FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rmg_website_offer_click_v1(p_placement text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF p_placement IS NULL OR p_placement NOT IN ('header', 'home', 'for-guides', 'claim') THEN
    RAISE EXCEPTION 'Unknown placement' USING ERRCODE = '22023';
  END IF;
  INSERT INTO rmg_private.website_offer_clicks_daily AS c (day, placement, clicks)
  VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date, p_placement, 1)
  ON CONFLICT (day, placement) DO UPDATE SET clicks = least(c.clicks + 1, 1000000);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_website_offer_click_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_website_offer_click_v1(text) TO service_role;

CREATE FUNCTION public.rmg_website_offer_clicks_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE today date := (now() AT TIME ZONE 'America/Los_Angeles')::date; result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_object_agg(p.placement, jsonb_build_object(
    'today', coalesce((SELECT c.clicks FROM rmg_private.website_offer_clicks_daily c WHERE c.placement = p.placement AND c.day = today), 0),
    'last7', coalesce((SELECT sum(c.clicks) FROM rmg_private.website_offer_clicks_daily c WHERE c.placement = p.placement AND c.day BETWEEN today - 6 AND today), 0),
    'last30', coalesce((SELECT sum(c.clicks) FROM rmg_private.website_offer_clicks_daily c WHERE c.placement = p.placement AND c.day BETWEEN today - 29 AND today), 0)))
  INTO result FROM unnest(ARRAY['header', 'home', 'for-guides', 'claim']) AS p(placement);
  RETURN result;
END $f$;
REVOKE ALL ON FUNCTION public.rmg_website_offer_clicks_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_website_offer_clicks_v1() TO authenticated;
