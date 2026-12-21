-- Dry run for migration 28 (guide amenities). Run as ONE batch on the hosted database (SQL editor or psql -f).
-- It opens a transaction, installs 28-guide-amenities.sql, runs the assertions, and always ends with
-- ERROR XX999. Success is exactly: "DRY RUN OK: migration 28 assertions passed (rolled back)". Any other XX999 message
-- names the failed check; any other error code is an install problem. Nothing persists either way.
-- Generated: this header + BEGIN + 28-guide-amenities.sql + 28-test-assertions.sql.
BEGIN;
-- Migration 28: captain-volunteered boat, safety, gear and comfort facts ("Boat & comfort" checklist).
-- A claimant (pending or approved claim on the listing) saves one flat payload per claim. Nothing is shown publicly
-- until that claim is approved: the public read joins the claim and returns rows only while the claim is the listing's
-- single approved claim (and, for Washington, its verified listing binding is current). Approval therefore publishes,
-- and a later denial/revocation unpublishes, with no copy step. Separate from the moderated trip offerings
-- (guide_offerings_*), which are per trip/boat, need an approved claim, and go through a moderator proposal.
-- Keys absent from the payload mean "not answered"; false is an answer. Values are pinned to
-- lib/guide-amenities/schema.mjs (tests/guide-amenities.test.mjs checks both lists agree).
-- Requires: claim_listing_guide_v1 (OR/WA, US since 22), wa_listed_claim_binding_v1, is_site_admin.

DO $pre$
BEGIN
  IF to_regprocedure('rmg_private.claim_listing_guide_v1(text,text)') IS NULL
    OR to_regprocedure('rmg_private.wa_listed_claim_binding_v1(text,uuid)') IS NULL
    OR to_regprocedure('public.is_site_admin()') IS NULL THEN
    RAISE EXCEPTION '28: claim foundation (claim_listing_guide_v1, wa_listed_claim_binding_v1, is_site_admin) required' USING ERRCODE = 'P5030';
  END IF;
  IF position('''US''' IN pg_get_functiondef('rmg_private.claim_listing_guide_v1(text,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '28: apply migration 22 (national claims) first' USING ERRCODE = 'P5030';
  END IF;
END $pre$;

CREATE TABLE rmg_private.guide_amenities_control_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
-- Installed on; the site stays dark until RMG_GUIDE_AMENITIES_ENABLED=true. Turning this off pauses writes (P5030)
-- and hides every public row at once.
INSERT INTO rmg_private.guide_amenities_control_v1(singleton, enabled) VALUES (true, true);

CREATE FUNCTION rmg_private.amenity_text_v1(v jsonb, max_length integer)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$
  SELECT COALESCE(jsonb_typeof(v) = 'string'
    AND char_length(v #>> '{}') BETWEEN 1 AND max_length
    AND (v #>> '{}') = btrim(v #>> '{}')
    AND (v #>> '{}') !~ '[[:cntrl:]\u0080-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff<>]'
    AND (v #>> '{}') !~* '([A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}|(https?://|www[.])|([0-9]{3}[-. ]?){2}[0-9]{4})', false)
$f$;

CREATE FUNCTION rmg_private.amenity_list_v1(v jsonb, allowed text[])
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $f$
BEGIN
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' OR jsonb_array_length(v) NOT BETWEEN 1 AND cardinality(allowed) THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e) <> 'string' OR NOT ((e #>> '{}') = ANY(allowed)))
    AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(v) e) = jsonb_array_length(v);
END $f$;

CREATE FUNCTION rmg_private.valid_guide_amenities_v1(p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $f$
DECLARE k text; v jsonb;
  bools CONSTANT text[] := ARRAY['heated','covered','restroom','shade','seating',
    'lifeJackets','kidsLifeJackets','firstAidKit','captainFirstAid','uscgLicensed','vhfRadio','epirb',
    'baitTackle','kidFriendly','beginnerFriendly','accessible','petsAllowed',
    'vacuumSealing','photos','foodDrinks','hotelPickup'];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 8000 THEN RETURN false; END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(p) e LOOP
    IF k = ANY(bools) THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RETURN false; END IF;
    ELSIF k = 'boatType' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('Sled / jet boat','Ocean charter boat','Drift boat','Raft',
        'Surf-launched dory','Catamaran','Other / varies') THEN RETURN false; END IF;
    ELSIF k = 'rodsProvided' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('provided','bring-own','either') THEN RETURN false; END IF;
    ELSIF k = 'licenses' THEN
      IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('sold-on-board','buy-before') THEN RETURN false; END IF;
    ELSIF k = 'lifeJacketTypes' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['auto-inflating','manual-inflating','foam']) THEN RETURN false; END IF;
    ELSIF k = 'rodTypes' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['spinning','baitcasting','conventional','fly','centerpin','spey']) THEN RETURN false; END IF;
    ELSIF k = 'electronics' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['forward-facing-sonar','fishfinders','gps-anchor','marine-radar',
        'thermal-camera','marine-autopilot']) THEN RETURN false; END IF;
    ELSIF k = 'languages' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['english','spanish','french','german','portuguese','italian','japanese',
        'korean','mandarin','cantonese','vietnamese','tagalog','russian','asl']) THEN RETURN false; END IF;
    ELSIF k = 'fishCare' THEN
      IF NOT rmg_private.amenity_list_v1(v, ARRAY['Bleeding','Icing','Filleting','Bagging']) THEN RETURN false; END IF;
    ELSIF k = 'maxParty' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[1-9][0-9]?$' OR (v #>> '{}')::integer > 60 THEN RETURN false; END IF;
    ELSIF k = 'minAge' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[1-9][0-9]?$' OR (v #>> '{}')::integer > 17 THEN RETURN false; END IF;
    ELSIF k = 'boatLengthFt' THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[0-9]{1,3}([.][0-9])?$'
        OR (v #>> '{}')::numeric NOT BETWEEN 4 AND 200 THEN RETURN false; END IF;
    ELSIF k = 'gearBrands' OR k = 'licenseWhere' THEN
      IF NOT rmg_private.amenity_text_v1(v, 120) THEN RETURN false; END IF;
    ELSIF k = 'languagesOther' THEN
      IF NOT rmg_private.amenity_text_v1(v, 60) THEN RETURN false; END IF;
    ELSIF k = 'note' THEN
      IF NOT rmg_private.amenity_text_v1(v, 280) THEN RETURN false; END IF;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  -- A minimum age belongs to a kid-friendly answer; life jacket details contradict "no life jackets".
  IF p ? 'minAge' AND p -> 'kidFriendly' IS DISTINCT FROM 'true'::jsonb THEN RETURN false; END IF;
  IF p -> 'lifeJackets' = 'false'::jsonb AND (p ? 'lifeJacketTypes' OR p -> 'kidsLifeJackets' = 'true'::jsonb) THEN RETURN false; END IF;
  RETURN true;
END $f$;

-- One row per claim. jurisdiction/source_id record the listing id the claimant wrote through (Washington: the
-- exact versioned claim source wa-NNN@claim:<sha256>); reads re-resolve it, so a changed listing detaches the row.
CREATE TABLE rmg_private.guide_amenities_v1 (
  claim_id uuid PRIMARY KEY REFERENCES public.guide_claims(id) ON DELETE CASCADE,
  guide_id uuid NOT NULL REFERENCES public.guides(id),
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR','WA','US')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 200),
  payload jsonb NOT NULL CHECK (rmg_private.valid_guide_amenities_v1(payload)),
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES auth.users(id)
);
CREATE INDEX guide_amenities_v1_guide ON rmg_private.guide_amenities_v1(guide_id);

-- Idempotency log and rate-limit window: one row per accepted write request.
CREATE TABLE rmg_private.guide_amenities_requests_v1 (
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  claim_id uuid NOT NULL REFERENCES public.guide_claims(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (operation IN ('save','clear')),
  expected_revision integer NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, request_id)
);
CREATE INDEX guide_amenities_requests_v1_window ON rmg_private.guide_amenities_requests_v1(actor_id, created_at);

ALTER TABLE rmg_private.guide_amenities_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.guide_amenities_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.guide_amenities_requests_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.guide_amenities_control_v1, rmg_private.guide_amenities_v1, rmg_private.guide_amenities_requests_v1
  FROM PUBLIC, anon, authenticated, service_role;

-- A confirmed, non-anonymous, live account. Writers also need the switch on (P5030); admins may read and clear while paused.
CREATE FUNCTION rmg_private.guide_amenities_actor_v1(needs_admin boolean)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = actor AND u.email_confirmed_at IS NOT NULL
    AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Verified account required' USING ERRCODE = '42501';
  END IF;
  IF needs_admin THEN
    IF public.is_site_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM rmg_private.guide_amenities_control_v1 WHERE singleton AND enabled) THEN
    RAISE EXCEPTION 'Boat details paused' USING ERRCODE = 'P5030';
  END IF;
  RETURN actor;
END $f$;

-- Published = the row's claim is the listing's single approved claim, the id still resolves to that guide
-- (Oregon/national: a published listing; Washington: the current verified listing binding), and the switch is on.
CREATE FUNCTION rmg_private.guide_amenities_published_v1()
RETURNS TABLE(claim_id uuid, guide_id uuid, jurisdiction text, source_id text, payload jsonb, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT a.claim_id, a.guide_id, a.jurisdiction,
    CASE WHEN a.jurisdiction = 'WA' THEN split_part(a.source_id, '@', 1) ELSE a.source_id END,
    a.payload, a.updated_at
  FROM rmg_private.guide_amenities_v1 a
  JOIN public.guide_claims c ON c.id = a.claim_id AND c.guide_id = a.guide_id AND c.status = 'approved'
  WHERE EXISTS (SELECT 1 FROM rmg_private.guide_amenities_control_v1 WHERE singleton AND enabled)
    AND a.payload <> '{}'::jsonb
    AND rmg_private.claim_listing_guide_v1(a.jurisdiction, a.source_id) = a.guide_id
    AND (SELECT count(*) FROM public.guide_claims o WHERE o.guide_id = a.guide_id AND o.status = 'approved') = 1
    AND (a.jurisdiction <> 'WA' OR EXISTS (SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(a.source_id, a.guide_id) b
      WHERE b.claim_id = a.claim_id))
$f$;

CREATE FUNCTION rmg_private.guide_amenities_owner_state_v1(p_claim uuid, p_status text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT jsonb_build_object('claimStatus', p_status,
    'revision', COALESCE((SELECT a.revision FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = p_claim), 0),
    'amenities', COALESCE((SELECT a.payload FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = p_claim), '{}'::jsonb),
    'updatedAt', (SELECT a.updated_at FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = p_claim),
    'published', EXISTS (SELECT 1 FROM rmg_private.guide_amenities_published_v1() p WHERE p.claim_id = p_claim))
$f$;

-- Claimant: read or save their own checklist, from the moment the claim is filed.
-- p_source_id is the claim source the site sends (Washington: wa-NNN@claim:<sha256>).
CREATE FUNCTION public.rmg_guide_amenities_owner_v1(p_operation text, p_jurisdiction text, p_source_id text,
  p_request_id uuid DEFAULT NULL, p_expected_revision integer DEFAULT NULL, p_amenities jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE actor uuid := rmg_private.guide_amenities_actor_v1(false); gid uuid; c public.guide_claims%ROWTYPE;
  prior rmg_private.guide_amenities_requests_v1%ROWTYPE; current_revision integer;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('get','save') OR p_jurisdiction IS NULL OR p_source_id IS NULL
    OR NOT (CASE p_jurisdiction
      WHEN 'OR' THEN p_source_id ~ '^OG[.][0-9]{7}([.][A-Z0-9&]+)?$'
      WHEN 'WA' THEN p_source_id ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$'
      WHEN 'US' THEN char_length(p_source_id) <= 100 AND p_source_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      ELSE false END)
    OR (p_operation = 'save' AND (p_request_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0 OR p_amenities IS NULL))
    OR (p_operation = 'get' AND (p_request_id IS NOT NULL OR p_expected_revision IS NOT NULL OR p_amenities IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invalid boat details input' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text, 728028));
  gid := rmg_private.claim_listing_guide_v1(p_jurisdiction, p_source_id);
  IF gid IS NULL THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE = 'P0002'; END IF;
  -- Same order as claim moderation: the claim row first, then this claim's checklist row.
  SELECT * INTO c FROM public.guide_claims WHERE guide_id = gid AND claimant_id = actor FOR SHARE;
  IF NOT FOUND OR c.status NOT IN ('pending','approved') THEN
    RAISE EXCEPTION 'Your pending or approved claim is required' USING ERRCODE = '42501';
  END IF;
  IF p_operation = 'get' THEN RETURN rmg_private.guide_amenities_owner_state_v1(c.id, c.status); END IF;

  SELECT * INTO prior FROM rmg_private.guide_amenities_requests_v1 WHERE actor_id = actor AND request_id = p_request_id;
  IF FOUND THEN
    IF prior.claim_id <> c.id OR prior.operation <> 'save' OR prior.expected_revision <> p_expected_revision
      OR prior.payload <> p_amenities THEN
      RAISE EXCEPTION 'Request already used for different content' USING ERRCODE = 'P4090';
    END IF;
    RETURN rmg_private.guide_amenities_owner_state_v1(c.id, c.status);
  END IF;
  IF NOT rmg_private.valid_guide_amenities_v1(p_amenities) THEN
    RAISE EXCEPTION 'Invalid boat details' USING ERRCODE = '22023';
  END IF;
  SELECT a.revision INTO current_revision FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = c.id FOR UPDATE;
  IF COALESCE(current_revision, 0) <> p_expected_revision THEN
    RAISE EXCEPTION 'Boat details changed; reload' USING ERRCODE = 'P4090';
  END IF;
  IF (SELECT count(*) FROM rmg_private.guide_amenities_requests_v1 WHERE actor_id = actor
    AND created_at >= statement_timestamp() - interval '24 hours') >= 60 THEN
    RAISE EXCEPTION 'Boat details save limit reached' USING ERRCODE = 'P4290';
  END IF;
  INSERT INTO rmg_private.guide_amenities_v1(claim_id, guide_id, jurisdiction, source_id, payload, revision, updated_by)
    VALUES (c.id, gid, p_jurisdiction, p_source_id, p_amenities, 1, actor)
    ON CONFLICT (claim_id) DO UPDATE SET guide_id = excluded.guide_id, jurisdiction = excluded.jurisdiction,
      source_id = excluded.source_id, payload = excluded.payload,
      revision = rmg_private.guide_amenities_v1.revision + 1, updated_at = now(), updated_by = actor;
  INSERT INTO rmg_private.guide_amenities_requests_v1(actor_id, request_id, claim_id, operation, expected_revision, payload)
    VALUES (actor, p_request_id, c.id, 'save', p_expected_revision, p_amenities);
  RETURN rmg_private.guide_amenities_owner_state_v1(c.id, c.status);
END $f$;

-- Admin: read any claim's checklist (e.g. while reviewing the claim) or clear it (e.g. an inappropriate note).
CREATE FUNCTION public.rmg_guide_amenities_admin_v1(p_operation text, p_claim_id uuid, p_request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE actor uuid := rmg_private.guide_amenities_actor_v1(true); c public.guide_claims%ROWTYPE;
  prior rmg_private.guide_amenities_requests_v1%ROWTYPE; current_revision integer;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('get','clear') OR p_claim_id IS NULL
    OR (p_operation = 'clear') <> (p_request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid admin input' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text, 728028));
  SELECT * INTO c FROM public.guide_claims WHERE id = p_claim_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim not found' USING ERRCODE = 'P0002'; END IF;
  IF p_operation = 'clear' THEN
    SELECT * INTO prior FROM rmg_private.guide_amenities_requests_v1 WHERE actor_id = actor AND request_id = p_request_id;
    IF FOUND THEN
      IF prior.claim_id <> c.id OR prior.operation <> 'clear' THEN
        RAISE EXCEPTION 'Request already used for different content' USING ERRCODE = 'P4090';
      END IF;
    ELSE
      SELECT a.revision INTO current_revision FROM rmg_private.guide_amenities_v1 a WHERE a.claim_id = c.id FOR UPDATE;
      IF current_revision IS NOT NULL THEN
        UPDATE rmg_private.guide_amenities_v1 SET payload = '{}'::jsonb, revision = revision + 1, updated_at = now(), updated_by = actor
          WHERE claim_id = c.id;
      END IF;
      INSERT INTO rmg_private.guide_amenities_requests_v1(actor_id, request_id, claim_id, operation, expected_revision, payload)
        VALUES (actor, p_request_id, c.id, 'clear', COALESCE(current_revision, 0), '{}'::jsonb);
    END IF;
  END IF;
  RETURN jsonb_build_object('claimId', c.id) || rmg_private.guide_amenities_owner_state_v1(c.id, c.status);
END $f$;

-- Public (anon): published checklists only.
--   'profile' {jurisdiction, sourceId}: one listing (Washington by its versioned claim source), {"amenities": {...}|null}.
--   'batch' {after, limit}: every published listing, keyed "J:sourceId" (Washington by its public wa-NNN id), for search/chat.
CREATE FUNCTION public.rmg_guide_amenities_public_v1(p_operation text, p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE j text; s text; gid uuid; after_key text; page_limit integer; response jsonb;
BEGIN
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid public input' USING ERRCODE = '22023'; END IF;
  IF p_operation = 'profile' THEN
    j := p_input ->> 'jurisdiction'; s := p_input ->> 'sourceId';
    IF (p_input - ARRAY['jurisdiction','sourceId']) <> '{}'::jsonb OR NOT COALESCE(CASE j
        WHEN 'OR' THEN s ~ '^OG[.][0-9]{7}([.][A-Z0-9&]+)?$'
        WHEN 'WA' THEN s ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$'
        WHEN 'US' THEN char_length(s) <= 100 AND s ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        ELSE false END, false) THEN
      RAISE EXCEPTION 'Invalid public input' USING ERRCODE = '22023';
    END IF;
    gid := rmg_private.claim_listing_guide_v1(j, s);
    SELECT jsonb_build_object('amenities', p.payload, 'updatedAt', p.updated_at) INTO response
      FROM rmg_private.guide_amenities_published_v1() p WHERE gid IS NOT NULL AND p.guide_id = gid;
    RETURN COALESCE(response, '{"amenities":null}'::jsonb);
  ELSIF p_operation = 'batch' THEN
    after_key := p_input ->> 'after';
    IF NOT (p_input ?& ARRAY['after','limit']) OR (p_input - ARRAY['after','limit']) <> '{}'::jsonb
      OR (p_input -> 'after' <> 'null'::jsonb AND NOT COALESCE(after_key ~ '^(OR|WA|US):[A-Za-z0-9.&-]{1,100}$', false))
      OR jsonb_typeof(p_input -> 'limit') IS DISTINCT FROM 'number'
      OR NOT COALESCE((p_input ->> 'limit') ~ '^([1-9][0-9]?|1[0-9][0-9]|200)$', false) THEN
      RAISE EXCEPTION 'Invalid public pagination' USING ERRCODE = '22023';
    END IF;
    page_limit := (p_input ->> 'limit')::integer;
    WITH rows AS (
      SELECT p.jurisdiction || ':' || p.source_id AS k, p.jurisdiction, p.source_id, p.payload, p.updated_at
      FROM rmg_private.guide_amenities_published_v1() p
      WHERE after_key IS NULL OR p.jurisdiction || ':' || p.source_id > after_key
      ORDER BY 1 LIMIT page_limit + 1
    ), numbered AS (SELECT r.*, row_number() OVER (ORDER BY r.k) AS n FROM rows r)
    SELECT jsonb_build_object(
      'items', COALESCE(jsonb_agg(jsonb_build_object('jurisdiction', x.jurisdiction, 'sourceId', x.source_id,
        'amenities', x.payload, 'updatedAt', x.updated_at) ORDER BY x.k) FILTER (WHERE x.n <= page_limit), '[]'::jsonb),
      'nextCursor', CASE WHEN count(*) > page_limit THEN max(x.k) FILTER (WHERE x.n = page_limit) END)
    INTO response FROM numbered x;
    RETURN response;
  END IF;
  RAISE EXCEPTION 'Invalid public operation' USING ERRCODE = '22023';
END $f$;

REVOKE ALL ON FUNCTION rmg_private.amenity_text_v1(jsonb,integer), rmg_private.amenity_list_v1(jsonb,text[]),
  rmg_private.valid_guide_amenities_v1(jsonb), rmg_private.guide_amenities_actor_v1(boolean),
  rmg_private.guide_amenities_published_v1(), rmg_private.guide_amenities_owner_state_v1(uuid,text),
  public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb),
  public.rmg_guide_amenities_admin_v1(text,uuid,uuid),
  public.rmg_guide_amenities_public_v1(text,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb),
  public.rmg_guide_amenities_admin_v1(text,uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_guide_amenities_public_v1(text,jsonb) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== Assertions (migration 28) =====
-- Throwaway users and one pending claim on a published Oregon listing that has no claims yet; all inside this transaction.
DO $t$
DECLARE u1 uuid := '00000000-0000-4000-8000-000000000281'; u2 uuid := '00000000-0000-4000-8000-000000000282';
  u3 uuid := '00000000-0000-4000-8000-000000000283'; gid uuid; src text; claim uuid; other_claim uuid;
  r1 uuid := '00000000-0000-4000-8000-0000000028a1'; r2 uuid := '00000000-0000-4000-8000-0000000028a2';
  r3 uuid := '00000000-0000-4000-8000-0000000028a3'; r4 uuid := '00000000-0000-4000-8000-0000000028a4';
  s jsonb; p jsonb; good jsonb := '{"heated":true,"covered":true,"restroom":false,"kidFriendly":true,"minAge":6,"maxParty":6,
    "boatType":"Surf-launched dory","lifeJackets":true,"lifeJacketTypes":["auto-inflating"],"note":"Bring layers."}';
  bad jsonb; i int;
BEGIN
  SELECT m.guide_id, m.source_id INTO gid, src FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND g.listing_status = 'published'
      AND rmg_private.claim_listing_guide_v1('OR', m.source_id) = m.guide_id
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published Oregon listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun28-owner@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun28-stranger@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun28-admin@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.site_admins(user_id) VALUES (u3);
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'pending') RETURNING id INTO claim;

  -- 1. Pending claimant volunteers the checklist with the claim.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('get', 'OR', src);
  IF s->>'claimStatus' <> 'pending' OR (s->>'revision')::int <> 0 OR s->'amenities' <> '{}'::jsonb OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'fresh state wrong: %', s USING ERRCODE = 'XX999'; END IF;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, good);
  IF (s->>'revision')::int <> 1 OR s->'amenities' <> good OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'pending save wrong: %', s USING ERRCODE = 'XX999'; END IF;
  -- Idempotent replay: same request, same content -> same state, no new revision.
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, good);
  IF (s->>'revision')::int <> 1 THEN RAISE EXCEPTION 'replay advanced revision: %', s USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, '{"heated":false}');
    RAISE EXCEPTION 'reused request id accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r2, 0, '{"heated":false}');
    RAISE EXCEPTION 'stale revision accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  FOREACH bad IN ARRAY ARRAY['{"wifi":true}', '{"maxParty":61}', '{"maxParty":0}', '{"maxParty":6.5}', '{"maxParty":"6"}',
    '{"minAge":6}', '{"lifeJackets":false,"lifeJacketTypes":["foam"]}', '{"lifeJacketTypes":[]}', '{"rodTypes":["fly","fly"]}',
    '{"boatType":"Yacht"}', '{"heated":"yes"}', '[]',
    jsonb_build_object('note', repeat('x', 281)), jsonb_build_object('note', 'two' || chr(10) || 'lines'),
    jsonb_build_object('note', 'bidi' || chr(8238) || 'x'), jsonb_build_object('note', 'zero' || chr(8203) || 'width'),
    jsonb_build_object('note', ' padded'), jsonb_build_object('note', 'call 503-555-0100'),
    jsonb_build_object('note', 'see www.example.com'), jsonb_build_object('gearBrands', repeat('x', 121))]::jsonb[] LOOP
    BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 1, bad);
      RAISE EXCEPTION 'invalid payload accepted: %', bad USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  BEGIN PERFORM count(*) FROM rmg_private.guide_amenities_v1; RAISE EXCEPTION 'table readable' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('get', claim); RAISE EXCEPTION 'owner used admin' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('note', repeat('x', 280), 'boatLengthFt', 24.5)) THEN
    RAISE EXCEPTION 'valid limits rejected' USING ERRCODE = 'XX999'; END IF;

  -- 2. Not published while the claim is pending.
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p <> '{"amenities":null}'::jsonb THEN RAISE EXCEPTION 'pending answers published: %', p USING ERRCODE = 'XX999'; END IF;
  p := public.rmg_guide_amenities_public_v1('batch', '{"after":null,"limit":200}');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'sourceId' = src) THEN
    RAISE EXCEPTION 'pending answers in batch' USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'anon owner call' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_public_v1('profile', '{"jurisdiction":"OR","sourceId":"bad id"}');
    RAISE EXCEPTION 'bad public input accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RESET ROLE;

  -- 3. A stranger (no claim) and an unverified account are refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'stranger read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r3, 1, good); RAISE EXCEPTION 'stranger save' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'ghost read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 4. Approval publishes what was volunteered with the claim, with no further step.
  UPDATE public.guide_claims SET status = 'approved' WHERE id = claim;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p->'amenities' IS DISTINCT FROM good THEN RAISE EXCEPTION 'approval did not publish: %', p USING ERRCODE = 'XX999'; END IF;
  p := public.rmg_guide_amenities_public_v1('batch', '{"after":null,"limit":200}');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'jurisdiction' = 'OR' AND e->>'sourceId' = src
    AND e->'amenities' = good) THEN RAISE EXCEPTION 'approved row missing from batch' USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;

  -- 5. Approved owner edits publish immediately; the save limit holds.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('get', 'OR', src);
  IF s->>'claimStatus' <> 'approved' OR NOT (s->>'published')::boolean THEN RAISE EXCEPTION 'owner not published: %', s USING ERRCODE = 'XX999'; END IF;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r3, 1, good || '{"heated":false}');
  IF (s->>'revision')::int <> 2 OR s->'amenities'->'heated' <> 'false'::jsonb THEN RAISE EXCEPTION 'approved edit wrong: %', s USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  INSERT INTO rmg_private.guide_amenities_requests_v1(actor_id, request_id, claim_id, operation, expected_revision, payload)
    SELECT u1, gen_random_uuid(), claim, 'save', 0, '{}' FROM generate_series(1, 58);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 2, good);
    RAISE EXCEPTION 'rate limit not applied' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4290' THEN NULL; END;
  RESET ROLE;
  DELETE FROM rmg_private.guide_amenities_requests_v1 WHERE actor_id = u1 AND request_id NOT IN (r1, r3);

  -- 6. Pause switch: writes P5030, public hidden, admins still read.
  UPDATE rmg_private.guide_amenities_control_v1 SET enabled = false WHERE singleton;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r4, 2, good); RAISE EXCEPTION 'paused save' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END;
  IF public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src)) <> '{"amenities":null}'::jsonb THEN
    RAISE EXCEPTION 'paused but public' USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_admin_v1('get', claim);
  IF s->>'claimId' <> claim::text OR (s->>'revision')::int <> 2 THEN RAISE EXCEPTION 'admin get wrong: %', s USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  UPDATE rmg_private.guide_amenities_control_v1 SET enabled = true WHERE singleton;

  -- 7. Ownership stays unambiguous: the database forbids a second approved claim on one guide
  --    (unique index one_approved_owner_per_guide), and a second, pending claim does not change
  --    what is published or whose answers are shown.
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'guide_claims'
                 AND indexname = 'one_approved_owner_per_guide') THEN
    RAISE EXCEPTION 'one_approved_owner_per_guide missing: ambiguous ownership possible' USING ERRCODE = 'XX999'; END IF;
  BEGIN
    INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u2, 'approved');
    RAISE EXCEPTION 'second approved claim was accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u2, 'pending') RETURNING id INTO other_claim;
  IF (SELECT count(*) FROM rmg_private.guide_amenities_published_v1() x WHERE x.guide_id = gid) <> 1 THEN
    RAISE EXCEPTION 'pending second claim changed what is published' USING ERRCODE = 'XX999'; END IF;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = other_claim;

  -- 8. Admin clear: idempotent by request id, removes the public line.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_admin_v1('clear', claim, r4);
  s := public.rmg_guide_amenities_admin_v1('clear', claim, r4);
  IF s->'amenities' <> '{}'::jsonb OR (s->>'revision')::int <> 3 OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'admin clear wrong: %', s USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('clear', claim); RAISE EXCEPTION 'clear without request id' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('get', gen_random_uuid()); RAISE EXCEPTION 'missing claim' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  RESET ROLE;

  -- 9. Republish, then denial/revocation unpublishes and locks the claimant out.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 3, good);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM rmg_private.guide_amenities_published_v1() x WHERE x.claim_id = claim) THEN
    RAISE EXCEPTION 'republish failed' USING ERRCODE = 'XX999'; END IF;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = claim;
  IF EXISTS (SELECT 1 FROM rmg_private.guide_amenities_published_v1() x WHERE x.guide_id = gid) THEN
    RAISE EXCEPTION 'denied claim still published' USING ERRCODE = 'XX999'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'denied claimant read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 10. Grants.
  IF has_function_privilege('anon', 'public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_guide_amenities_admin_v1(text,uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('anon', 'public.rmg_guide_amenities_public_v1(text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'rmg_private.guide_amenities_published_v1()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'rmg_private.valid_guide_amenities_v1(jsonb)', 'EXECUTE')
    OR has_table_privilege('authenticated', 'rmg_private.guide_amenities_v1', 'SELECT')
    OR has_table_privilege('service_role', 'rmg_private.guide_amenities_requests_v1', 'SELECT')
    OR has_table_privilege('anon', 'rmg_private.guide_amenities_control_v1', 'SELECT') THEN
    RAISE EXCEPTION 'grants wrong' USING ERRCODE = 'XX999';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
    WHERE (f.proname LIKE '%guide_amenities%' OR f.proname LIKE 'amenity_%')
      AND NOT ('search_path=""' = ANY(coalesce(f.proconfig, '{}')) OR 'search_path=' = ANY(coalesce(f.proconfig, '{}')))) THEN
    RAISE EXCEPTION 'function without empty search_path' USING ERRCODE = 'XX999';
  END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 28 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
