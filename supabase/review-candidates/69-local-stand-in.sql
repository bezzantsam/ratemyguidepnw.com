-- Migration 69, offline rehearsal only. NEVER run this on the real database.
-- Minimal stand-ins for the existing objects migration 69 reads, so 69-test.sql can run on an empty local Postgres:
--   createdb dry && psql -d dry -f 69-local-stand-in.sql && psql -d dry -f 69-test.sql   (expect: DRY RUN OK ... rolled back)
-- This does not replace the dry run on the real database, where the real grants and functions are.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth; CREATE SCHEMA rmg_private;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA rmg_private TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, aud text, role text, is_anonymous boolean NOT NULL DEFAULT false, deleted_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
CREATE TABLE public.guides(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), listing_status text NOT NULL DEFAULT 'published');
CREATE TABLE public.guide_claims(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guide_id uuid NOT NULL REFERENCES public.guides(id), claimant_id uuid NOT NULL REFERENCES auth.users(id), status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.site_admins(user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_site_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.site_admins WHERE user_id = auth.uid()) $$;
CREATE TABLE rmg_private.guide_identity_map(guide_id uuid, jurisdiction text, source_id text);
CREATE TABLE rmg_private.wa_listed_claim_control_v1(singleton boolean PRIMARY KEY, enabled boolean);
CREATE TABLE rmg_private.wa_listed_claim_bindings_v1(claim_id uuid, guide_id uuid, source_id text, listing_sha256 text, verified_at timestamptz);
CREATE FUNCTION rmg_private.wa_claim_catalog_anchor_v1(text, text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION rmg_private.oregon_claim_guide_v1(p_jurisdiction text, p_source_id text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT m.guide_id FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id=m.guide_id
  WHERE p_jurisdiction IN ('OR','US') AND m.jurisdiction=p_jurisdiction AND m.source_id=p_source_id AND g.listing_status='published';
$function$;
CREATE FUNCTION rmg_private.claim_listing_guide_v1(p_jurisdiction text, p_source text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
 SELECT CASE $1 WHEN 'OR' THEN rmg_private.oregon_claim_guide_v1($1,$2) WHEN 'US' THEN rmg_private.oregon_claim_guide_v1($1,$2)
  WHEN 'WA' THEN CASE WHEN $2 ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$' AND EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled)
   THEN rmg_private.wa_claim_catalog_anchor_v1(split_part($2,'@claim:',1),split_part($2,'@claim:',2)) END END
$function$;
CREATE FUNCTION rmg_private.wa_listed_claim_binding_v1(p_source text, p_guide uuid) RETURNS SETOF rmg_private.wa_listed_claim_bindings_v1 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
 SELECT b.* FROM rmg_private.wa_listed_claim_bindings_v1 b JOIN public.guide_claims c ON c.id=b.claim_id AND c.guide_id=b.guide_id AND c.status='approved'
 WHERE b.verified_at IS NOT NULL AND ($1 IS NOT NULL OR $2 IS NOT NULL) AND ($1 IS NULL OR (split_part($1,'@',1)=b.source_id AND $1=b.source_id||'@claim:'||b.listing_sha256)) AND ($2 IS NULL OR $2=b.guide_id)
$function$;
WITH g AS (INSERT INTO public.guides DEFAULT VALUES RETURNING id) INSERT INTO rmg_private.guide_identity_map SELECT id, 'US', 'fl-dry-run-guide' FROM g;
