-- Migration 73: two more daily totals beside the website offer clicks (migration 71). Apply in ONE transaction.
--    'ad' = visits that arrive from the paid ad; 'ad-request' = website requests sent after such a visit.
--    Same table, same two functions, same privileges; existing counts are kept. Safe with the previous app version.
-- Requires: migration 71.

DO $pre$
BEGIN
  IF to_regclass('rmg_private.website_offer_clicks_daily') IS NULL THEN
    RAISE EXCEPTION '73: migration 71 is missing' USING ERRCODE = 'P5073';
  END IF;
END $pre$;

ALTER TABLE rmg_private.website_offer_clicks_daily DROP CONSTRAINT website_offer_clicks_daily_placement_check;
ALTER TABLE rmg_private.website_offer_clicks_daily ADD CONSTRAINT website_offer_clicks_daily_placement_check
  CHECK (placement IN ('header', 'home', 'for-guides', 'claim', 'ad', 'ad-request'));

CREATE OR REPLACE FUNCTION public.rmg_website_offer_click_v1(p_placement text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF p_placement IS NULL OR p_placement NOT IN ('header', 'home', 'for-guides', 'claim', 'ad', 'ad-request') THEN
    RAISE EXCEPTION 'Unknown placement' USING ERRCODE = '22023';
  END IF;
  INSERT INTO rmg_private.website_offer_clicks_daily AS c (day, placement, clicks)
  VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date, p_placement, 1)
  ON CONFLICT (day, placement) DO UPDATE SET clicks = least(c.clicks + 1, 1000000);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_website_offer_click_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_website_offer_click_v1(text) TO service_role;

CREATE OR REPLACE FUNCTION public.rmg_website_offer_clicks_v1()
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
  INTO result FROM unnest(ARRAY['header', 'home', 'for-guides', 'claim', 'ad', 'ad-request']) AS p(placement);
  RETURN result;
END $f$;
REVOKE ALL ON FUNCTION public.rmg_website_offer_clicks_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_website_offer_clicks_v1() TO authenticated;
