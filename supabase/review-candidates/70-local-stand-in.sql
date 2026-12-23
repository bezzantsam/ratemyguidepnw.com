-- Migration 70, offline rehearsal only. NEVER run this on the real database.
-- Minimal stand-ins for the existing objects migration 70 reads, so 70-test.sql can run on an empty local Postgres:
--   createdb dry && psql -d dry -f 70-local-stand-in.sql && psql -d dry -f 70-test.sql   (expect: DRY RUN OK ... rolled back)
-- This does not replace the dry run on the real database, where the real grants, triggers and functions are.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth; CREATE SCHEMA rmg_private;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA rmg_private TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, aud text, role text, is_anonymous boolean NOT NULL DEFAULT false, deleted_at timestamptz);
CREATE TABLE public.guides(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, listing_status text NOT NULL DEFAULT 'published');
CREATE TABLE public.guide_claims(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guide_id uuid NOT NULL REFERENCES public.guides(id), claimant_id uuid NOT NULL REFERENCES auth.users(id),
  status text NOT NULL CHECK (status IN ('pending','approved','denied')), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (guide_id, claimant_id));
CREATE TABLE rmg_private.guide_identity_map(guide_id uuid, jurisdiction text, source_id text);
-- Migration 31's pause switch and worker key check, as installed.
CREATE TABLE rmg_private.claim_alert_control_v1 (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), enabled boolean NOT NULL DEFAULT false);
INSERT INTO rmg_private.claim_alert_control_v1(singleton, enabled) VALUES (true, true);
CREATE TABLE rmg_private.claim_alert_worker_v1 (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), key_digest bytea NOT NULL CHECK (octet_length(key_digest) = 32));
CREATE FUNCTION rmg_private.require_claim_alert_worker_v1(worker_key text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF worker_key IS NULL OR octet_length(worker_key) <> 64 OR NOT EXISTS (
    SELECT 1 FROM rmg_private.claim_alert_worker_v1 WHERE key_digest = sha256(convert_to(worker_key, 'UTF8'))
  ) THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
END $f$;
REVOKE ALL ON FUNCTION rmg_private.require_claim_alert_worker_v1(text) FROM PUBLIC, anon, authenticated, service_role;
WITH g AS (INSERT INTO public.guides(full_name) VALUES ('Dry Run One'), ('Dry Run Two'), ('Dry Run Three') RETURNING id)
  INSERT INTO rmg_private.guide_identity_map SELECT id, 'US', 'fl-dry-run-' || row_number() OVER () FROM g;
