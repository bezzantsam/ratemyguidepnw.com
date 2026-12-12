-- Migration 34: admin "People" list. Read-only; adds one function and changes no data.
-- rmg_admin_people_v1(p_limit, p_offset) returns every auth account, newest first, with what it did on the site.
-- Site admins only (42501 otherwise). Exposes the account email and timestamps only: never passwords, tokens,
-- phone numbers or raw user/app metadata.
-- Activity tables are optional: each is read only when it exists in this database (to_regclass), so the
-- function installs and runs whichever feature migrations are live. Counts for a missing table come back null.
--   public.reviews (author_id)                     -> reviews written (any status)
--   public.guide_claims + public.guides (claimant_id) -> claimed listings, and whether one is approved
--   rmg_private.guide_identity_map                 -> the claimed listing's Oregon/national source id
--   rmg_private.website_requests_v1 (submitter_id) -> website requests
--   rmg_private.account_saved_guides (user_id)     -> saved guides
--   rmg_private.listing_suggestions_v1 (submitter_id) -> missing-guide suggestions
--   public.site_admins (user_id)                   -> is a site admin

CREATE FUNCTION public.rmg_admin_people_v1(p_limit integer, p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE
  has_reviews boolean := to_regclass('public.reviews') IS NOT NULL;
  has_claims boolean := to_regclass('public.guide_claims') IS NOT NULL AND to_regclass('public.guides') IS NOT NULL;
  has_map boolean := to_regclass('rmg_private.guide_identity_map') IS NOT NULL;
  has_websites boolean := to_regclass('rmg_private.website_requests_v1') IS NOT NULL;
  has_saved boolean := to_regclass('rmg_private.account_saved_guides') IS NOT NULL;
  has_suggestions boolean := to_regclass('rmg_private.listing_suggestions_v1') IS NOT NULL;
  has_admins boolean := to_regclass('public.site_admins') IS NOT NULL;
  sql text; people jsonb; total bigint;
BEGIN
  IF auth.uid() IS NULL OR public.is_site_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid page' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO total FROM auth.users;
  sql := 'SELECT coalesce(jsonb_agg(p ORDER BY (p->>''createdAt'')::timestamptz DESC, p->>''id''), ''[]''::jsonb) FROM (
    SELECT jsonb_build_object(
      ''id'', u.id, ''email'', u.email::text, ''createdAt'', u.created_at, ''lastSignInAt'', u.last_sign_in_at,
      ''emailConfirmed'', u.email_confirmed_at IS NOT NULL, ''anonymous'', coalesce(u.is_anonymous, false),
      ''reviews'', ' || CASE WHEN has_reviews THEN '(SELECT count(*) FROM public.reviews r WHERE r.author_id = u.id)' ELSE 'NULL' END || ',
      ''claims'', ' || CASE WHEN has_claims THEN '(SELECT coalesce(jsonb_agg(jsonb_build_object(''status'', c.status, ''guide'', g.full_name,
          ''source'', ' || CASE WHEN has_map THEN '(SELECT m.source_id FROM rmg_private.guide_identity_map m WHERE m.guide_id = c.guide_id
            ORDER BY m.jurisdiction, m.source_id LIMIT 1)' ELSE 'NULL' END || ', ''createdAt'', c.created_at) ORDER BY c.created_at DESC), ''[]''::jsonb)
        FROM public.guide_claims c JOIN public.guides g ON g.id = c.guide_id WHERE c.claimant_id = u.id)' ELSE 'NULL' END || ',
      ''claimedGuide'', ' || CASE WHEN has_claims THEN 'EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.claimant_id = u.id AND c.status = ''approved'')' ELSE 'NULL' END || ',
      ''websiteRequests'', ' || CASE WHEN has_websites THEN '(SELECT count(*) FROM rmg_private.website_requests_v1 w WHERE w.submitter_id = u.id)' ELSE 'NULL' END || ',
      ''savedGuides'', ' || CASE WHEN has_saved THEN '(SELECT count(*) FROM rmg_private.account_saved_guides s WHERE s.user_id = u.id)' ELSE 'NULL' END || ',
      ''suggestions'', ' || CASE WHEN has_suggestions THEN '(SELECT count(*) FROM rmg_private.listing_suggestions_v1 l WHERE l.submitter_id = u.id)' ELSE 'NULL' END || ',
      ''siteAdmin'', ' || CASE WHEN has_admins THEN 'EXISTS (SELECT 1 FROM public.site_admins a WHERE a.user_id = u.id)' ELSE 'NULL' END || '
    ) AS p
    FROM auth.users u ORDER BY u.created_at DESC, u.id LIMIT $1 OFFSET $2) q';
  EXECUTE sql INTO people USING p_limit, p_offset;
  RETURN jsonb_build_object('total', total, 'offset', p_offset, 'limit', p_limit, 'people', people);
END $f$;

REVOKE ALL ON FUNCTION public.rmg_admin_people_v1(integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_admin_people_v1(integer, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
