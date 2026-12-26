-- Migration 72: read-only website billing snapshot for /admin.
-- Apply in ONE transaction. Does not change Stripe webhook logic or existing checkout tables.
-- Requires public.is_site_admin() and the website checkout tables/functions from migrations 24/26/29.
--
-- public.rmg_admin_website_billing_v1(p_live_mode): site-admin only (42501 otherwise).
-- Returns founding spots used/remaining and every stored website subscription for that Stripe mode.
-- Never returns Stripe customer or subscription ids. Granted to authenticated only; the function
-- itself refuses anyone who is not a site admin. rmg_private stays unreadable to anon/authenticated.

DO $pre$
BEGIN
  IF to_regprocedure('public.is_site_admin()') IS NULL
    OR to_regclass('rmg_private.website_requests_v1') IS NULL
    OR to_regclass('rmg_private.website_founding_slots_v1') IS NULL
    OR to_regprocedure('rmg_private.website_founding_cap_v1()') IS NULL
    OR to_regprocedure('rmg_private.website_founding_taken_v1(boolean)') IS NULL THEN
    RAISE EXCEPTION '72: website checkout tables or public.is_site_admin() is missing' USING ERRCODE = 'P5072';
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.rmg_admin_website_billing_v1(p_live_mode boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $f$
DECLARE
  cap integer;
  taken integer;
BEGIN
  IF auth.uid() IS NULL OR public.is_site_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Site admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_live_mode IS NULL THEN
    RAISE EXCEPTION 'Invalid billing mode' USING ERRCODE = '22023';
  END IF;
  cap := rmg_private.website_founding_cap_v1();
  taken := rmg_private.website_founding_taken_v1(p_live_mode);
  RETURN jsonb_build_object(
    'liveMode', p_live_mode,
    'founding', jsonb_build_object(
      'cap', cap,
      'used', taken,
      'left', greatest(cap - taken, 0)
    ),
    'subscriptions', (
      SELECT coalesce(jsonb_agg(listed.item ORDER BY listed.attention DESC, listed.period_end ASC NULLS LAST, listed.business_name, listed.id), '[]'::jsonb)
      FROM (
        SELECT
          r.id,
          r.business_name,
          r.current_period_end AS period_end,
          (r.subscription_status IN ('past_due', 'unpaid', 'paused', 'incomplete', 'incomplete_expired', 'canceled')
            OR NOT (coalesce(r.subscription_active, false) AND r.current_period_end > statement_timestamp())) AS attention,
          jsonb_build_object(
            'id', r.id,
            'businessName', r.business_name,
            'state', r.state,
            'requestStatus', r.status,
            'plan', r.subscription_plan,
            'billing', r.subscription_billing,
            'status', r.subscription_status,
            'active', coalesce(r.subscription_active, false) AND r.current_period_end > statement_timestamp(),
            'terminal', coalesce(r.subscription_terminal, false),
            'currentPeriodEnd', r.current_period_end,
            'paidAt', r.paid_at,
            'foundingGuide', EXISTS (
              SELECT 1 FROM rmg_private.website_founding_slots_v1 s
              WHERE s.attempt_id = r.subscription_attempt_id AND s.claimed_at IS NOT NULL
            ),
            'email', u.email::text
          ) AS item
        FROM rmg_private.website_requests_v1 r
        LEFT JOIN auth.users u ON u.id = r.submitter_id
        WHERE r.stripe_subscription_id IS NOT NULL
          AND r.live_mode = p_live_mode
        ORDER BY 4 DESC, r.current_period_end ASC NULLS LAST, r.business_name, r.id
        LIMIT 200
      ) listed
    )
  );
END
$f$;

REVOKE ALL ON FUNCTION public.rmg_admin_website_billing_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_admin_website_billing_v1(boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
