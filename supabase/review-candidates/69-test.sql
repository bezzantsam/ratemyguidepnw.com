-- Dry run for migration 69 (trip requests, the guide's opt-in switch, saved Guide Finder conversations). Run as ONE
-- batch on the hosted database. It opens a transaction, installs 69-trip-requests.sql, runs the assertions, and always
-- ends with ERROR XX999. Success is exactly: "DRY RUN OK: migration 69 assertions passed (rolled back)".
-- Nothing persists (tables, functions, throwaway users, admin row, claim and requests are all rolled back).
-- Generated: this header + BEGIN + 69-trip-requests.sql + assertions.
BEGIN;
-- Migration 69: trip requests from Guide Finder, the guide's opt-in switch, and saved Guide Finder conversations.
-- Apply in ONE transaction (SQL editor runs a batch as one; with psql use -1 / --single-transaction).
-- Requires the claim foundation (public.guide_claims, public.guides, rmg_private.claim_listing_guide_v1,
-- rmg_private.wa_listed_claim_binding_v1) and public.is_site_admin().
--
-- A. rmg_private.trip_request_settings_v1: one row per claim. accepts = the approved owner switched on
--    "Receive trip requests". Default: no row = off.
--    public.rmg_trip_request_settings_v1(operation, jurisdiction, source_id, accepts): the claimant reads or sets
--    their own switch (set needs an APPROVED claim). Returns the address requests will be sent to (their own sign-in
--    email), so the owner sees where mail goes. Nobody else can read it.
--    public.rmg_trip_request_listings_v1(): anon-readable list of listing ids whose approved owner accepts requests.
--    Only listing ids: no claimant, email, claim id or date.
-- B. rmg_private.trip_inquiries_v1: one row per trip request a visitor chose to send to ONE guide. Holds the trip
--    details and the visitor's name and email. Written only by the server (service_role):
--    public.rmg_trip_inquiry_submit_v1(...): refuses (P0002) unless that listing's approved owner accepts requests,
--      so nothing is ever stored for or sent to a guide who has not opted in. Caps: 3 per visitor email and 20 per
--      guide per 24 hours (P4290). Idempotent on request_id. Returns the owner's email TO THE SERVER ONLY.
--    public.rmg_trip_inquiry_mark_v1(id, status, email_id): the server records the delivery outcome.
--    public.rmg_trip_inquiries_due_v1(): the scheduled job. Expires requests 72 hours after sending, returns the ones
--      due their single 24-hour reminder (and stamps them), and deletes requests older than 180 days.
--    public.rmg_admin_trip_inquiries_v1(limit): site admins only. Never returns the guide's email.
-- C. rmg_private.guide_finder_conversations_v1: Guide Finder questions and answers, so answer quality can be reviewed.
--    No IP address, cookie, user id or user agent is stored. Rows are deleted 30 days after their last turn.
--    public.rmg_guide_finder_conversation_add_v1(id, path, turn): service_role only, appends one turn (max 40).
--    public.rmg_admin_guide_finder_conversations_v1(limit): site admins only.

DO $pre$
BEGIN
  IF to_regprocedure('public.is_site_admin()') IS NULL OR to_regclass('public.guide_claims') IS NULL
    OR to_regclass('public.guides') IS NULL
    OR to_regprocedure('rmg_private.claim_listing_guide_v1(text,text)') IS NULL
    OR to_regprocedure('rmg_private.wa_listed_claim_binding_v1(text,uuid)') IS NULL THEN
    RAISE EXCEPTION '69: claim foundation or public.is_site_admin() is missing' USING ERRCODE = 'P5069';
  END IF;
END $pre$;

-- A. The owner's switch.
CREATE TABLE rmg_private.trip_request_settings_v1 (
  claim_id uuid PRIMARY KEY REFERENCES public.guide_claims(id) ON DELETE CASCADE,
  guide_id uuid NOT NULL REFERENCES public.guides(id),
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR','WA','US')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 200),
  accepts boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES auth.users(id)
);
CREATE INDEX trip_request_settings_v1_guide ON rmg_private.trip_request_settings_v1(guide_id);
ALTER TABLE rmg_private.trip_request_settings_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.trip_request_settings_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION rmg_private.valid_listing_id_v1(j text, s text, claim_form boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$
  SELECT COALESCE(CASE j
    WHEN 'OR' THEN s ~ '^OG[.][0-9]{7}([.][A-Z0-9&]+)?$'
    WHEN 'WA' THEN CASE WHEN claim_form THEN s ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$' ELSE s ~ '^wa-[0-9]{3,9}$' END
    WHEN 'US' THEN char_length(s) <= 100 AND s ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ELSE false END, false)
$f$;

REVOKE ALL ON FUNCTION rmg_private.valid_listing_id_v1(text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Listings whose single approved owner accepts trip requests, by PUBLIC listing id (Washington: wa-NNN).
-- Same publication rule as "From the captain" (migration 28): the claim is the listing's only approved claim and the
-- id still resolves to that guide.
CREATE FUNCTION rmg_private.trip_request_accepting_v1()
RETURNS TABLE(claim_id uuid, guide_id uuid, jurisdiction text, source_id text, claimant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT s.claim_id, s.guide_id, s.jurisdiction,
    CASE WHEN s.jurisdiction = 'WA' THEN split_part(s.source_id, '@', 1) ELSE s.source_id END, c.claimant_id
  FROM rmg_private.trip_request_settings_v1 s
  JOIN public.guide_claims c ON c.id = s.claim_id AND c.guide_id = s.guide_id AND c.status = 'approved'
  WHERE s.accepts
    AND rmg_private.claim_listing_guide_v1(s.jurisdiction, s.source_id) = s.guide_id
    AND (SELECT count(*) FROM public.guide_claims o WHERE o.guide_id = s.guide_id AND o.status = 'approved') = 1
    AND (s.jurisdiction <> 'WA' OR EXISTS (SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(s.source_id, s.guide_id) b
      WHERE b.claim_id = s.claim_id))
$f$;

REVOKE ALL ON FUNCTION rmg_private.trip_request_accepting_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.rmg_trip_request_settings_v1(p_operation text, p_jurisdiction text, p_source_id text,
  p_accepts boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE actor uuid := auth.uid(); mail text; gid uuid; c public.guide_claims%ROWTYPE; on_now boolean;
BEGIN
  SELECT u.email INTO mail FROM auth.users u WHERE u.id = actor AND u.email_confirmed_at IS NOT NULL
    AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL;
  IF actor IS NULL OR mail IS NULL THEN RAISE EXCEPTION 'Verified account required' USING ERRCODE = '42501'; END IF;
  IF p_operation IS NULL OR p_operation NOT IN ('get','set')
    OR NOT rmg_private.valid_listing_id_v1(p_jurisdiction, p_source_id, true)
    OR (p_operation = 'set') <> (p_accepts IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid trip request settings input' USING ERRCODE = '22023';
  END IF;
  gid := rmg_private.claim_listing_guide_v1(p_jurisdiction, p_source_id);
  IF gid IS NULL THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO c FROM public.guide_claims WHERE guide_id = gid AND claimant_id = actor FOR SHARE;
  IF NOT FOUND OR c.status <> 'approved' THEN
    RAISE EXCEPTION 'Your approved claim is required' USING ERRCODE = '42501';
  END IF;
  IF p_operation = 'set' THEN
    INSERT INTO rmg_private.trip_request_settings_v1(claim_id, guide_id, jurisdiction, source_id, accepts, updated_by)
      VALUES (c.id, gid, p_jurisdiction, p_source_id, p_accepts, actor)
      ON CONFLICT (claim_id) DO UPDATE SET guide_id = excluded.guide_id, jurisdiction = excluded.jurisdiction,
        source_id = excluded.source_id, accepts = excluded.accepts, updated_at = now(), updated_by = actor;
  END IF;
  SELECT s.accepts INTO on_now FROM rmg_private.trip_request_settings_v1 s WHERE s.claim_id = c.id;
  RETURN jsonb_build_object('accepts', COALESCE(on_now, false), 'deliverTo', mail,
    'live', EXISTS (SELECT 1 FROM rmg_private.trip_request_accepting_v1() a WHERE a.claim_id = c.id));
END $f$;
REVOKE ALL ON FUNCTION public.rmg_trip_request_settings_v1(text, text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_trip_request_settings_v1(text, text, text, boolean) TO authenticated;

CREATE FUNCTION public.rmg_trip_request_listings_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT jsonb_build_object('listings', COALESCE(jsonb_agg(DISTINCT jsonb_build_object('jurisdiction', a.jurisdiction, 'sourceId', a.source_id)), '[]'::jsonb))
  FROM rmg_private.trip_request_accepting_v1() a
$f$;
REVOKE ALL ON FUNCTION public.rmg_trip_request_listings_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_trip_request_listings_v1() TO anon, authenticated, service_role;

-- C (before B: inquiries point at a conversation). Saved conversations.
CREATE TABLE rmg_private.guide_finder_conversations_v1 (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  page_path text CHECK (page_path IS NULL OR char_length(page_path) <= 200),
  turns jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(turns) = 'array' AND jsonb_array_length(turns) <= 40)
);
COMMENT ON TABLE rmg_private.guide_finder_conversations_v1 IS
  'Guide Finder questions and answers. Never store IP, cookie, user id or user agent here. Deleted 30 days after the last turn.';
CREATE INDEX guide_finder_conversations_v1_updated ON rmg_private.guide_finder_conversations_v1(updated_at);
ALTER TABLE rmg_private.guide_finder_conversations_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.guide_finder_conversations_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.rmg_guide_finder_conversation_add_v1(p_id uuid, p_path text, p_turn jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF p_id IS NULL OR jsonb_typeof(p_turn) IS DISTINCT FROM 'object' OR char_length(p_turn::text) > 8000
    OR (p_turn - ARRAY['at','question','answer','mode','outcome','cards']) <> '{}'::jsonb
    OR jsonb_typeof(p_turn -> 'question') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid conversation turn' USING ERRCODE = '22023';
  END IF;
  DELETE FROM rmg_private.guide_finder_conversations_v1 WHERE updated_at < now() - interval '30 days';
  INSERT INTO rmg_private.guide_finder_conversations_v1 AS t (id, page_path, turns)
    VALUES (p_id, left(p_path, 200), jsonb_build_array(p_turn))
  ON CONFLICT (id) DO UPDATE SET updated_at = now(),
    turns = CASE WHEN jsonb_array_length(t.turns) >= 40 THEN t.turns ELSE t.turns || jsonb_build_array(p_turn) END;
END $f$;
REVOKE ALL ON FUNCTION public.rmg_guide_finder_conversation_add_v1(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_guide_finder_conversation_add_v1(uuid, text, jsonb) TO service_role;

CREATE FUNCTION public.rmg_admin_guide_finder_conversations_v1(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF public.is_site_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('conversations', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'updatedAt', r.updated_at, 'path', r.page_path, 'turns', r.turns) ORDER BY r.updated_at DESC)
    FROM (SELECT * FROM rmg_private.guide_finder_conversations_v1 ORDER BY updated_at DESC
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.rmg_admin_guide_finder_conversations_v1(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_admin_guide_finder_conversations_v1(integer) TO authenticated;

-- B. Trip requests.
CREATE TABLE rmg_private.trip_inquiries_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  claim_id uuid REFERENCES public.guide_claims(id) ON DELETE SET NULL,
  guide_id uuid NOT NULL REFERENCES public.guides(id),
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR','WA','US')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 200),
  guide_name text NOT NULL CHECK (char_length(guide_name) BETWEEN 1 AND 160),
  profile_path text NOT NULL CHECK (profile_path ~ '^/[a-z0-9/_.&%-]{1,200}$'),
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND char_length(details::text) <= 4000),
  customer_name text NOT NULL CHECK (char_length(customer_name) BETWEEN 1 AND 100),
  customer_email text NOT NULL CHECK (char_length(customer_email) <= 254 AND customer_email ~ '^[^@\s]+@[^@\s]+[.][^@\s]+$'),
  -- The moment the visitor pressed "Send to <guide>". A request without it cannot exist.
  consent_at timestamptz NOT NULL,
  conversation_id uuid,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','sent','held','failed','expired')),
  sent_at timestamptz,
  reminded_at timestamptz,
  email_id text CHECK (email_id IS NULL OR char_length(email_id) <= 100)
);
CREATE INDEX trip_inquiries_v1_created ON rmg_private.trip_inquiries_v1(created_at);
CREATE INDEX trip_inquiries_v1_guide ON rmg_private.trip_inquiries_v1(guide_id, created_at);
CREATE INDEX trip_inquiries_v1_customer ON rmg_private.trip_inquiries_v1(lower(customer_email), created_at);
ALTER TABLE rmg_private.trip_inquiries_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.trip_inquiries_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION rmg_private.trip_request_owner_email_v1(p_claimant uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT u.email::text FROM auth.users u WHERE u.id = p_claimant AND u.email_confirmed_at IS NOT NULL
    AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL
$f$;
REVOKE ALL ON FUNCTION rmg_private.trip_request_owner_email_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.rmg_trip_inquiry_submit_v1(p_request_id uuid, p_jurisdiction text, p_source_id text,
  p_guide_name text, p_profile_path text, p_details jsonb, p_customer_name text, p_customer_email text,
  p_conversation_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE a record; mail text; prior rmg_private.trip_inquiries_v1%ROWTYPE; new_id uuid; cust text := lower(btrim(p_customer_email));
BEGIN
  IF p_request_id IS NULL OR NOT rmg_private.valid_listing_id_v1(p_jurisdiction, p_source_id, false)
    OR jsonb_typeof(p_details) IS DISTINCT FROM 'object'
    OR (p_details - ARRAY['dates','partySize','experience','species','tripType','budget','notes']) <> '{}'::jsonb
    OR jsonb_typeof(p_details -> 'dates') IS DISTINCT FROM 'string' OR btrim(p_details ->> 'dates') = ''
    OR jsonb_typeof(p_details -> 'partySize') IS DISTINCT FROM 'number'
    OR NOT ((p_details ->> 'partySize')::numeric BETWEEN 1 AND 60)
    OR jsonb_typeof(p_details -> 'experience') IS DISTINCT FROM 'string'
    OR p_customer_name IS NULL OR btrim(p_customer_name) = '' OR cust IS NULL THEN
    RAISE EXCEPTION 'Invalid trip request' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO prior FROM rmg_private.trip_inquiries_v1 WHERE request_id = p_request_id;
  IF FOUND THEN
    -- The same press again (a retry after a failed send): hand the address back only while delivery is still owed
    -- and the owner still accepts requests.
    IF prior.status IN ('received','failed') THEN
      SELECT rmg_private.trip_request_owner_email_v1(t.claimant_id) INTO mail
        FROM rmg_private.trip_request_accepting_v1() t WHERE t.claim_id = prior.claim_id;
    END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('id', prior.id, 'created', false, 'status', prior.status, 'guideEmail', mail));
  END IF;
  SELECT * INTO a FROM rmg_private.trip_request_accepting_v1() t
    WHERE t.jurisdiction = p_jurisdiction AND t.source_id = p_source_id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'This guide does not accept trip requests' USING ERRCODE = 'P0002'; END IF;
  mail := rmg_private.trip_request_owner_email_v1(a.claimant_id);
  IF mail IS NULL THEN RAISE EXCEPTION 'This guide does not accept trip requests' USING ERRCODE = 'P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(cust, 690069));
  IF (SELECT count(*) FROM rmg_private.trip_inquiries_v1 i WHERE lower(i.customer_email) = cust
      AND i.created_at >= statement_timestamp() - interval '24 hours') >= 3
    OR (SELECT count(*) FROM rmg_private.trip_inquiries_v1 i WHERE i.guide_id = a.guide_id
      AND i.created_at >= statement_timestamp() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'Trip request limit reached' USING ERRCODE = 'P4290';
  END IF;
  INSERT INTO rmg_private.trip_inquiries_v1(request_id, claim_id, guide_id, jurisdiction, source_id, guide_name, profile_path,
      details, customer_name, customer_email, consent_at, conversation_id)
    VALUES (p_request_id, a.claim_id, a.guide_id, p_jurisdiction, p_source_id, left(btrim(p_guide_name), 160), p_profile_path,
      p_details, left(btrim(p_customer_name), 100), cust, now(), p_conversation_id)
    RETURNING id INTO new_id;
  RETURN jsonb_build_object('id', new_id, 'created', true, 'status', 'received', 'guideEmail', mail);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_trip_inquiry_submit_v1(uuid, text, text, text, text, jsonb, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_trip_inquiry_submit_v1(uuid, text, text, text, text, jsonb, text, text, uuid) TO service_role;

CREATE FUNCTION public.rmg_trip_inquiry_mark_v1(p_id uuid, p_status text, p_email_id text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF p_id IS NULL OR p_status IS NULL OR p_status NOT IN ('sent','held','failed') THEN
    RAISE EXCEPTION 'Invalid trip request status' USING ERRCODE = '22023';
  END IF;
  UPDATE rmg_private.trip_inquiries_v1 SET status = p_status, email_id = left(p_email_id, 100),
    sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE sent_at END
  WHERE id = p_id AND status IN ('received','failed','held');
END $f$;
REVOKE ALL ON FUNCTION public.rmg_trip_inquiry_mark_v1(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_trip_inquiry_mark_v1(uuid, text, text) TO service_role;

CREATE FUNCTION public.rmg_trip_inquiries_due_v1()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE due jsonb;
BEGIN
  DELETE FROM rmg_private.trip_inquiries_v1 WHERE created_at < now() - interval '180 days';
  UPDATE rmg_private.trip_inquiries_v1 SET status = 'expired' WHERE status = 'sent' AND sent_at < now() - interval '72 hours';
  WITH picked AS (
    UPDATE rmg_private.trip_inquiries_v1 i SET reminded_at = now()
    WHERE i.id IN (SELECT id FROM rmg_private.trip_inquiries_v1 WHERE status = 'sent' AND reminded_at IS NULL
      AND sent_at < now() - interval '24 hours' ORDER BY sent_at LIMIT 25 FOR UPDATE SKIP LOCKED)
    RETURNING i.*)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'guideName', p.guide_name, 'profilePath', p.profile_path,
      'details', p.details, 'customerName', p.customer_name, 'customerEmail', p.customer_email, 'sentAt', p.sent_at,
      'guideEmail', rmg_private.trip_request_owner_email_v1(c.claimant_id))), '[]'::jsonb) INTO due
  FROM picked p JOIN public.guide_claims c ON c.id = p.claim_id AND c.status = 'approved'
  -- Only while the owner still accepts requests.
  WHERE EXISTS (SELECT 1 FROM rmg_private.trip_request_accepting_v1() a WHERE a.claim_id = p.claim_id);
  RETURN jsonb_build_object('reminders', due);
END $f$;
REVOKE ALL ON FUNCTION public.rmg_trip_inquiries_due_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_trip_inquiries_due_v1() TO service_role;

CREATE FUNCTION public.rmg_admin_trip_inquiries_v1(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  IF public.is_site_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'accepting', (SELECT count(*) FROM rmg_private.trip_request_accepting_v1()),
    'inquiries', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'status', r.status,
        'guideName', r.guide_name, 'profilePath', r.profile_path, 'details', r.details, 'customerName', r.customer_name,
        'customerEmail', r.customer_email, 'sentAt', r.sent_at, 'remindedAt', r.reminded_at,
        'conversationId', r.conversation_id) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM rmg_private.trip_inquiries_v1 ORDER BY created_at DESC
        LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)) r), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.rmg_admin_trip_inquiries_v1(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_admin_trip_inquiries_v1(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

DO $t$
DECLARE
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  gid uuid; jur text; src text; claim uuid; j jsonb; r record; n int;
  req1 uuid := gen_random_uuid(); req2 uuid := gen_random_uuid(); conv uuid := gen_random_uuid(); inq uuid;
  owner_mail text := 'dryrun69-owner@example.invalid';
  good jsonb := '{"dates":"July 12 to 14","partySize":3,"experience":"first-time","species":"steelhead"}';
BEGIN
  -- Setup: a published Oregon or national listing nobody has claimed, an approved owner, an admin, a bystander.
  SELECT m.guide_id, m.jurisdiction, m.source_id INTO gid, jur, src FROM rmg_private.guide_identity_map m
    JOIN public.guides g ON g.id = m.guide_id AND g.listing_status = 'published'
    WHERE m.jurisdiction IN ('OR','US') AND rmg_private.valid_listing_id_v1(m.jurisdiction, m.source_id, false)
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.guide_id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, owner_mail, now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun69-admin@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun69-other@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'approved') RETURNING id INTO claim;
  INSERT INTO public.site_admins(user_id) VALUES (u2);

  -- 1. Tables are closed to every API role.
  FOR r IN SELECT t.tbl, ro.rol FROM (VALUES ('rmg_private.trip_request_settings_v1'), ('rmg_private.trip_inquiries_v1'), ('rmg_private.guide_finder_conversations_v1')) t(tbl)
      CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) ro(rol) LOOP
    IF has_table_privilege(r.rol, r.tbl, 'SELECT') OR has_table_privilege(r.rol, r.tbl, 'INSERT') OR has_table_privilege(r.rol, r.tbl, 'UPDATE') OR has_table_privilege(r.rol, r.tbl, 'DELETE') THEN
      RAISE EXCEPTION '% can touch %', r.rol, r.tbl USING ERRCODE = 'XX999'; END IF;
  END LOOP;
  -- 2. Function grants: exactly the intended roles.
  IF has_function_privilege('anon', 'public.rmg_trip_request_settings_v1(text,text,text,boolean)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.rmg_trip_request_settings_v1(text,text,text,boolean)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.rmg_trip_request_settings_v1(text,text,text,boolean)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_trip_inquiry_submit_v1(uuid,text,text,text,text,jsonb,text,text,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.rmg_trip_inquiry_submit_v1(uuid,text,text,text,text,jsonb,text,text,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.rmg_trip_inquiry_submit_v1(uuid,text,text,text,text,jsonb,text,text,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.rmg_trip_inquiry_mark_v1(uuid,text,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_trip_inquiries_due_v1()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.rmg_trip_inquiries_due_v1()', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_admin_trip_inquiries_v1(integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_admin_guide_finder_conversations_v1(integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_guide_finder_conversation_add_v1(uuid,text,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.rmg_guide_finder_conversation_add_v1(uuid,text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('anon', 'public.rmg_trip_request_listings_v1()', 'EXECUTE')
    OR has_function_privilege('anon', 'rmg_private.trip_request_accepting_v1()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'rmg_private.trip_request_owner_email_v1(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'function grants are wrong' USING ERRCODE = 'XX999'; END IF;

  -- 3. Before the owner opts in: the listing is not offered, and a request is refused with nothing stored.
  SET LOCAL ROLE anon;
  j := public.rmg_trip_request_listings_v1();
  RESET ROLE;
  IF j->'listings' @> jsonb_build_array(jsonb_build_object('jurisdiction', jur, 'sourceId', src)) THEN
    RAISE EXCEPTION 'listed before opt-in' USING ERRCODE = 'XX999'; END IF;
  SET LOCAL ROLE service_role;
  BEGIN
    j := public.rmg_trip_inquiry_submit_v1(req1, jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'Angler@Example.invalid');
    RAISE EXCEPTION 'request accepted before opt-in' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM rmg_private.trip_inquiries_v1) THEN RAISE EXCEPTION 'a refused request was stored' USING ERRCODE = 'XX999'; END IF;

  -- 4. Only the approved owner can read or change the switch.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    j := public.rmg_trip_request_settings_v1('set', jur, src, true);
    RAISE EXCEPTION 'a bystander changed the switch' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.rmg_trip_request_settings_v1('get', jur, src);
  IF (j->>'accepts')::boolean OR (j->>'live')::boolean OR j->>'deliverTo' <> owner_mail THEN RAISE EXCEPTION 'default is not off: %', j USING ERRCODE = 'XX999'; END IF;
  BEGIN
    j := public.rmg_trip_request_settings_v1('set', jur, src, NULL);
    RAISE EXCEPTION 'set without a value accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  j := public.rmg_trip_request_settings_v1('set', jur, src, true);
  RESET ROLE;
  IF NOT (j->>'accepts')::boolean OR NOT (j->>'live')::boolean THEN RAISE EXCEPTION 'opt-in not live: %', j USING ERRCODE = 'XX999'; END IF;

  -- 5. The public list carries listing ids only.
  SET LOCAL ROLE anon;
  j := public.rmg_trip_request_listings_v1();
  RESET ROLE;
  IF NOT j->'listings' @> jsonb_build_array(jsonb_build_object('jurisdiction', jur, 'sourceId', src)) OR j::text ~* 'example[.]invalid'
    OR j::text LIKE '%' || claim::text || '%' OR j::text LIKE '%' || u1::text || '%' THEN
    RAISE EXCEPTION 'public list wrong or leaking: %', j USING ERRCODE = 'XX999'; END IF;

  -- 6. A request: stored once with consent time, owner address returned to the server only, idempotent.
  SET LOCAL ROLE service_role;
  BEGIN
    j := public.rmg_trip_inquiry_submit_v1(gen_random_uuid(), jur, src, 'Dry Run Guide', '/dry-run/path', good || '{"phone":"x"}', 'Dana Angler', 'angler@example.invalid');
    RAISE EXCEPTION 'unknown detail key accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  j := public.rmg_trip_inquiry_submit_v1(req1, jur, src, 'Dry Run Guide', '/dry-run/path', good, ' Dana Angler ', 'Angler@Example.invalid', conv);
  RESET ROLE;
  inq := (j->>'id')::uuid;
  IF NOT (j->>'created')::boolean OR j->>'guideEmail' <> owner_mail OR j->>'status' <> 'received' THEN RAISE EXCEPTION 'submit wrong: %', j USING ERRCODE = 'XX999'; END IF;
  SELECT * INTO r FROM rmg_private.trip_inquiries_v1 WHERE id = inq;
  IF r.consent_at IS NULL OR r.customer_email <> 'angler@example.invalid' OR r.customer_name <> 'Dana Angler' OR r.claim_id <> claim OR r.guide_id <> gid
    OR r.conversation_id <> conv THEN RAISE EXCEPTION 'stored row wrong' USING ERRCODE = 'XX999'; END IF;
  SET LOCAL ROLE service_role;
  j := public.rmg_trip_inquiry_submit_v1(req1, jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'angler@example.invalid');
  IF (j->>'created')::boolean OR j->>'guideEmail' <> owner_mail OR (j->>'id')::uuid <> inq THEN RAISE EXCEPTION 'retry before delivery wrong: %', j USING ERRCODE = 'XX999'; END IF;
  PERFORM public.rmg_trip_inquiry_mark_v1(inq, 'sent', 'email-1');
  j := public.rmg_trip_inquiry_submit_v1(req1, jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'angler@example.invalid');
  RESET ROLE;
  IF j ? 'guideEmail' OR j->>'status' <> 'sent' THEN RAISE EXCEPTION 'a delivered request could be sent again: %', j USING ERRCODE = 'XX999'; END IF;
  SELECT count(*) INTO n FROM rmg_private.trip_inquiries_v1;
  IF n <> 1 THEN RAISE EXCEPTION 'expected one stored request, found %', n USING ERRCODE = 'XX999'; END IF;

  -- 7. Caps: the fourth request from one email address in a day is refused.
  SET LOCAL ROLE service_role;
  PERFORM public.rmg_trip_inquiry_submit_v1(gen_random_uuid(), jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'ANGLER@example.invalid');
  PERFORM public.rmg_trip_inquiry_submit_v1(gen_random_uuid(), jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'angler@example.invalid');
  BEGIN
    PERFORM public.rmg_trip_inquiry_submit_v1(gen_random_uuid(), jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Dana Angler', 'angler@example.invalid');
    RAISE EXCEPTION 'fourth request in a day accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'P4290' THEN NULL; END;
  RESET ROLE;

  -- 8. The scheduled job: one reminder after 24 hours, expiry after 72, deletion after 180 days.
  UPDATE rmg_private.trip_inquiries_v1 SET sent_at = now() - interval '25 hours' WHERE id = inq;
  SET LOCAL ROLE service_role;
  j := public.rmg_trip_inquiries_due_v1();
  RESET ROLE;
  IF jsonb_array_length(j->'reminders') <> 1 OR j->'reminders'->0->>'guideEmail' <> owner_mail OR (j->'reminders'->0->>'id')::uuid <> inq THEN
    RAISE EXCEPTION 'reminder wrong: %', j USING ERRCODE = 'XX999'; END IF;
  SET LOCAL ROLE service_role;
  j := public.rmg_trip_inquiries_due_v1();
  RESET ROLE;
  IF jsonb_array_length(j->'reminders') <> 0 THEN RAISE EXCEPTION 'a second reminder was issued' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.trip_inquiries_v1 SET sent_at = now() - interval '73 hours' WHERE id = inq;
  UPDATE rmg_private.trip_inquiries_v1 SET created_at = now() - interval '181 days' WHERE id <> inq;
  SET LOCAL ROLE service_role;
  PERFORM public.rmg_trip_inquiries_due_v1();
  RESET ROLE;
  SELECT count(*) INTO n FROM rmg_private.trip_inquiries_v1;
  IF n <> 1 OR (SELECT status FROM rmg_private.trip_inquiries_v1 WHERE id = inq) <> 'expired' THEN
    RAISE EXCEPTION 'expiry or 180-day deletion wrong (% rows)', n USING ERRCODE = 'XX999'; END IF;

  -- 9. Admin read: admins only, and never the guide's address.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    j := public.rmg_admin_trip_inquiries_v1(10);
    RAISE EXCEPTION 'non-admin read trip requests' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    j := public.rmg_admin_guide_finder_conversations_v1(10);
    RAISE EXCEPTION 'non-admin read conversations' USING ERRCODE = 'XX999';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.rmg_admin_trip_inquiries_v1(10);
  RESET ROLE;
  IF (j->>'accepting')::int < 1 OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j->'inquiries') e WHERE (e->>'id')::uuid = inq AND e->>'customerEmail' = 'angler@example.invalid')
    OR j::text LIKE '%' || owner_mail || '%' THEN RAISE EXCEPTION 'admin read wrong or leaking the guide address' USING ERRCODE = 'XX999'; END IF;

  -- 10. Saved conversations: appended by the server, validated, readable by admins, deleted after 30 days.
  SET LOCAL ROLE service_role;
  PERFORM public.rmg_guide_finder_conversation_add_v1(conv, '/oregon', '{"at":"2026-12-20T00:00:00Z","question":"steelhead guides near Tillamook","answer":"Here are two.","mode":"assistant","outcome":"ok","cards":["A (directory/x)"]}');
  PERFORM public.rmg_guide_finder_conversation_add_v1(conv, '/oregon', '{"question":"book the first one","answer":"Use the form.","mode":"assistant","outcome":"ok","cards":[]}');
  BEGIN
    PERFORM public.rmg_guide_finder_conversation_add_v1(conv, NULL, '{"question":"x","ip":"203.0.113.9"}');
    RAISE EXCEPTION 'a turn with an unknown key was saved' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  j := public.rmg_admin_guide_finder_conversations_v1(200);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j->'conversations') e WHERE (e->>'id')::uuid = conv AND jsonb_array_length(e->'turns') = 2 AND e->>'path' = '/oregon') THEN
    RAISE EXCEPTION 'conversation not saved as two turns' USING ERRCODE = 'XX999'; END IF;
  UPDATE rmg_private.guide_finder_conversations_v1 SET updated_at = now() - interval '31 days' WHERE id = conv;
  SET LOCAL ROLE service_role;
  PERFORM public.rmg_guide_finder_conversation_add_v1(gen_random_uuid(), NULL, '{"question":"later"}');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM rmg_private.guide_finder_conversations_v1 WHERE id = conv) THEN RAISE EXCEPTION '30-day deletion did not run' USING ERRCODE = 'XX999'; END IF;

  -- 11. The owner switches off: not offered, new requests refused, no reminders. A second approved claim also stops it.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.rmg_trip_request_settings_v1('set', jur, src, false);
  RESET ROLE;
  IF (j->>'accepts')::boolean OR (j->>'live')::boolean THEN RAISE EXCEPTION 'switch off failed: %', j USING ERRCODE = 'XX999'; END IF;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.rmg_trip_inquiry_submit_v1(req2, jur, src, 'Dry Run Guide', '/dry-run/path', good, 'Sam Other', 'other@example.invalid');
    RAISE EXCEPTION 'request accepted after opt-out' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  RESET ROLE;
  SET LOCAL ROLE anon;
  j := public.rmg_trip_request_listings_v1();
  RESET ROLE;
  IF j->'listings' @> jsonb_build_array(jsonb_build_object('jurisdiction', jur, 'sourceId', src)) THEN RAISE EXCEPTION 'still listed after opt-out' USING ERRCODE = 'XX999'; END IF;

  -- 12. A claim that stops being approved stops requests even with the switch on.
  UPDATE rmg_private.trip_request_settings_v1 SET accepts = true WHERE claim_id = claim;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = claim;
  IF EXISTS (SELECT 1 FROM rmg_private.trip_request_accepting_v1() a WHERE a.claim_id = claim) THEN
    RAISE EXCEPTION 'a denied claim still accepts requests' USING ERRCODE = 'XX999'; END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 69 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
