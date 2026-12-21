-- Dry run for migration 39 (public claimed flag). Run as ONE batch on the hosted database (SQL editor or psql -f).
-- It opens a transaction, installs 39-public-claimed-flag.sql, runs the assertions, and always ends with ERROR XX999.
-- Success is exactly:
--   "DRY RUN OK: migration 39 assertions passed (rolled back)"
-- Any other XX999 message names the failed check; any other error code is an install problem.
-- Nothing persists either way (synthetic users, claims and the new function are all rolled back).
-- Generated: this header + BEGIN + prerequisite check + 39-public-claimed-flag.sql + assertions + ROLLBACK.
BEGIN;
DO $pre$
BEGIN
  IF to_regclass('public.guide_claims') IS NULL OR to_regclass('rmg_private.guide_identity_map') IS NULL
    OR to_regclass('rmg_private.wa_listed_claim_bindings_v1') IS NULL
    OR to_regprocedure('rmg_private.claim_listing_guide_v1(text,text)') IS NULL THEN
    RAISE EXCEPTION '39: claim foundation (guide_claims, identity map, WA claim bindings) required' USING ERRCODE = 'XX999';
  END IF;
  IF to_regprocedure('public.rmg_listings_claimed_v1(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '39: migration 39 is already installed' USING ERRCODE = 'XX999';
  END IF;
END $pre$;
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

DO $t$
DECLARE
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  g text[]; s text[]; input jsonb; v jsonb; big jsonb; def text; lst jsonb;
BEGIN
  def := pg_get_functiondef('public.rmg_listings_claimed_v1(jsonb)'::regprocedure);
  IF position('SECURITY DEFINER' IN def) = 0 OR position('STABLE' IN def) = 0 OR position($q$search_path TO ''$q$ IN def) = 0 THEN
    RAISE EXCEPTION 'function must be STABLE SECURITY DEFINER with an empty search_path' USING ERRCODE = 'XX999';
  END IF;
  -- Execute: anon and authenticated yes, PUBLIC no.
  IF NOT has_function_privilege('anon', 'public.rmg_listings_claimed_v1(jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.rmg_listings_claimed_v1(jsonb)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = 'public.rmg_listings_claimed_v1(jsonb)'::regprocedure AND a.grantee = 0) THEN
    RAISE EXCEPTION 'grants wrong: anon/authenticated must execute, PUBLIC must not' USING ERRCODE = 'XX999';
  END IF;

  -- Four unclaimed published Oregon listings and synthetic users (all rolled back).
  SELECT array_agg(guide_id::text ORDER BY source_id), array_agg(source_id ORDER BY source_id) INTO g, s FROM (
    SELECT m.guide_id, m.source_id FROM rmg_private.guide_identity_map m JOIN public.guides gd ON gd.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND gd.listing_status = 'published' AND m.source_id ~ '^OG[.][0-9]{7}$'
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 4) picked;
  IF coalesce(array_length(g, 1), 0) < 4 THEN RAISE EXCEPTION 'setup: need four unclaimed published Oregon listings' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun39-a@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun39-b@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun39-c@example.invalid', now(), 'authenticated', 'authenticated');
  -- s[1] approved (plus someone else's denied claim), s[2] pending, s[3] denied, s[4] no claim.
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES
    (g[1]::uuid, u1, 'approved'), (g[1]::uuid, u2, 'denied'), (g[2]::uuid, u1, 'pending'), (g[3]::uuid, u3, 'denied');
  input := jsonb_build_array(
    jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[1]), jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[2]),
    jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[3]), jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[4]),
    jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[1]),
    jsonb_build_object('jurisdiction', 'WA', 'sourceId', 'wa-999999999'), jsonb_build_object('jurisdiction', 'US', 'sourceId', 'zz-not-a-card'));

  -- 1. As anon (the publishable key): approved -> listed once; pending, denied, no claim, unknown ids -> not listed.
  SET LOCAL ROLE anon;
  v := public.rmg_listings_claimed_v1(input);
  RESET ROLE;
  IF v <> jsonb_build_object('claimed', jsonb_build_array(jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[1]))) THEN
    RAISE EXCEPTION 'claimed subset wrong: %', v USING ERRCODE = 'XX999';
  END IF;
  -- 2. No identity leaks: only the "claimed" key, each entry only the two ids the caller sent.
  IF (SELECT array_agg(k) FROM jsonb_object_keys(v) k) <> ARRAY['claimed']
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v->'claimed') e WHERE (e.value - ARRAY['jurisdiction','sourceId']) <> '{}'::jsonb)
    OR v::text ~* (u1::text || '|' || u2::text || '|dryrun39|' || g[1]) THEN
    RAISE EXCEPTION 'reply carries more than listing ids: %', v USING ERRCODE = 'XX999';
  END IF;
  SET LOCAL ROLE authenticated;
  IF public.rmg_listings_claimed_v1(input) <> v THEN RAISE EXCEPTION 'authenticated answer differs' USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  -- 3. An empty list is fine; when the approved claim is withdrawn the flag goes away.
  IF public.rmg_listings_claimed_v1('[]'::jsonb) <> '{"claimed":[]}'::jsonb THEN RAISE EXCEPTION 'empty list wrong' USING ERRCODE = 'XX999'; END IF;
  UPDATE public.guide_claims SET status = 'denied' WHERE guide_id = g[1]::uuid AND claimant_id = u1;
  IF public.rmg_listings_claimed_v1(input) <> '{"claimed":[]}'::jsonb THEN RAISE EXCEPTION 'denied listing still claimed' USING ERRCODE = 'XX999'; END IF;

  -- 4. 200 listings are accepted; 201 and malformed input are refused (22023).
  SELECT jsonb_agg(jsonb_build_object('jurisdiction', 'OR', 'sourceId', s[4])) INTO big FROM generate_series(1, 201);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.rmg_listings_claimed_v1(big);
    RAISE EXCEPTION '201 listings accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  PERFORM public.rmg_listings_claimed_v1(big - 0);
  FOREACH lst IN ARRAY ARRAY['{}'::jsonb, '"OR"'::jsonb, 'null'::jsonb, '[{"jurisdiction":"OR"}]'::jsonb,
      '[{"jurisdiction":"OR","sourceId":"OG.0000001","claimant":"x"}]'::jsonb, '[{"jurisdiction":"TX","sourceId":"tx-a"}]'::jsonb,
      '[{"jurisdiction":"WA","sourceId":"wa-1@claim:00"}]'::jsonb, '[{"jurisdiction":"US","sourceId":"Bad Id"}]'::jsonb] LOOP
    BEGIN
      PERFORM public.rmg_listings_claimed_v1(lst);
      RAISE EXCEPTION 'malformed input accepted: %', lst USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  RESET ROLE;

  RAISE EXCEPTION 'DRY RUN OK: migration 39 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
