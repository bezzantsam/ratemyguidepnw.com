-- Install transactionally. The intake uses authenticated accounts, independently of review/claim launch controls.
CREATE SCHEMA IF NOT EXISTS rmg_private;

CREATE TABLE rmg_private.listing_verifiers_v1 (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE rmg_private.suggested_listings_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
 state text NOT NULL CHECK (state IN ('OR','WA')),
 area text CHECK (char_length(area) BETWEEN 1 AND 100)
);
CREATE FUNCTION rmg_private.listing_key_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT lower(btrim(regexp_replace(normalize(value,NFKC),'[[:space:]]+',' ','g')))
$$;
CREATE UNIQUE INDEX suggested_listings_identity_v1 ON rmg_private.suggested_listings_v1
 (state,rmg_private.listing_key_v1(name),rmg_private.listing_key_v1(coalesce(area,'')));

CREATE TABLE rmg_private.listing_suggestions_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 submitter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 name text NOT NULL,
 state text NOT NULL CHECK (state IN ('OR','WA')),
 area text,
 website text,
 created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','linked','rejected')),
 decided_at timestamptz,
 decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 listing_id uuid REFERENCES rmg_private.suggested_listings_v1(id),
 existing_path text,
 UNIQUE(submitter_id,request_id),
 CHECK ((status='pending')=(decided_at IS NULL)),
 CHECK ((status='published')=(listing_id IS NOT NULL)),
 CHECK ((status='linked')=(existing_path IS NOT NULL))
);
CREATE INDEX listing_suggestions_actor_time_v1 ON rmg_private.listing_suggestions_v1(submitter_id,created_at);
CREATE INDEX listing_suggestions_pending_v1 ON rmg_private.listing_suggestions_v1(created_at,id) WHERE status='pending';
ALTER TABLE rmg_private.listing_verifiers_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.suggested_listings_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.listing_suggestions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.listing_verifiers_v1,rmg_private.suggested_listings_v1,rmg_private.listing_suggestions_v1
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.listing_actor_v1(needs_verifier boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL
  AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'Verified account required' USING ERRCODE='42501';
 END IF;
 IF needs_verifier AND (public.is_site_admin() IS DISTINCT FROM true OR NOT EXISTS(
  SELECT 1 FROM rmg_private.listing_verifiers_v1 v WHERE v.user_id=actor)) THEN
  RAISE EXCEPTION 'Verifier access required' USING ERRCODE='42501';
 END IF;
 RETURN actor;
END $$;
CREATE FUNCTION rmg_private.valid_listing_fields_v1(p_name text,p_state text,p_area text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(char_length(p_name) BETWEEN 2 AND 120 AND char_length(rmg_private.listing_key_v1(p_name))>=2
  AND p_name !~ '[[:cntrl:]]' AND p_state IN ('OR','WA')
  AND (p_area IS NULL OR (char_length(p_area) BETWEEN 1 AND 100 AND rmg_private.listing_key_v1(p_area)<>''
   AND p_area !~ '[[:cntrl:]]')),false)
$$;

CREATE FUNCTION public.rmg_listing_suggest_v1(p_request_id uuid,p_name text,p_state text,p_area text DEFAULT NULL,p_website text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.listing_actor_v1(false); prior rmg_private.listing_suggestions_v1%ROWTYPE; sid uuid;
BEGIN
 p_name:=btrim(p_name); p_area:=nullif(btrim(p_area),''); p_website:=nullif(btrim(p_website),'');
 IF p_request_id IS NULL OR NOT rmg_private.valid_listing_fields_v1(p_name,p_state,p_area)
  OR (p_website IS NOT NULL AND (char_length(p_website)>500 OR p_website ~ '[[:space:][:cntrl:]<>"]'
   OR p_website !~* '^https?://(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)(:[0-9]{1,5})?([/?#].*)?$'
   OR coalesce((regexp_match(p_website,'^https?://(?:\[[0-9a-f:.]+\]|[^:/?#]+):([0-9]{1,5})(?:[/?#]|$)','i'))[1]::integer,0)>65535)) THEN
  RAISE EXCEPTION 'Invalid listing suggestion' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,702843));
 SELECT * INTO prior FROM rmg_private.listing_suggestions_v1 WHERE submitter_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF (prior.name,prior.state,prior.area,prior.website) IS DISTINCT FROM (p_name,p_state,p_area,p_website) THEN
   RAISE EXCEPTION 'Request already used for different content' USING ERRCODE='P0001';
  END IF;
  sid:=prior.id;
 ELSE
  IF (SELECT count(*) FROM rmg_private.listing_suggestions_v1 WHERE submitter_id=actor
   AND created_at>=statement_timestamp()-interval '24 hours')>=5 THEN
   RAISE EXCEPTION 'Listing suggestion limit reached' USING ERRCODE='P4290';
  END IF;
  INSERT INTO rmg_private.listing_suggestions_v1(submitter_id,request_id,name,state,area,website)
   VALUES(actor,p_request_id,p_name,p_state,p_area,p_website) RETURNING id INTO sid;
 END IF;
 RETURN jsonb_build_object('id',sid,'status','pending');
END $$;

CREATE FUNCTION public.rmg_listing_queue_v1(p_limit integer DEFAULT 40,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM rmg_private.listing_actor_v1(true);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
  RAISE EXCEPTION 'Invalid listing queue page' USING ERRCODE='22023';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'state',s.state,
  'area',s.area,'website',s.website,'createdAt',s.created_at) ORDER BY s.created_at,s.id),'[]') FROM (
  SELECT id,name,state,area,website,created_at FROM rmg_private.listing_suggestions_v1
  WHERE status='pending' ORDER BY created_at,id LIMIT p_limit OFFSET p_offset) s);
END $$;

CREATE FUNCTION public.rmg_listing_decide_v1(p_id uuid,p_action text,p_name text DEFAULT NULL,p_state text DEFAULT NULL,
 p_area text DEFAULT NULL,p_existing_path text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.listing_actor_v1(true); s rmg_private.listing_suggestions_v1%ROWTYPE;
 public_id uuid; decision text; prior_public rmg_private.suggested_listings_v1%ROWTYPE;
BEGIN
 p_name:=btrim(p_name); p_area:=nullif(btrim(p_area),'');
 decision:=CASE p_action WHEN 'publish' THEN 'published' WHEN 'link' THEN 'linked' WHEN 'reject' THEN 'rejected' END;
 IF p_id IS NULL OR decision IS NULL THEN RAISE EXCEPTION 'Invalid listing decision' USING ERRCODE='22023'; END IF;
 IF p_action='publish' THEN
  IF NOT rmg_private.valid_listing_fields_v1(p_name,p_state,p_area) OR p_existing_path IS NOT NULL THEN
   RAISE EXCEPTION 'Reviewed listing fields required' USING ERRCODE='22023';
  END IF;
 ELSIF p_name IS NOT NULL OR p_state IS NOT NULL OR p_area IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected public listing fields' USING ERRCODE='22023';
 ELSIF p_action='link' THEN
  -- The verifier API checks exact registry membership with the same live catalog as the profile page.
  -- These pointers are private. Community links must also resolve to an admitted row in this database.
  IF p_existing_path IS NULL OR char_length(p_existing_path)>250 OR p_existing_path !~
   '^(/guides/[a-z0-9]+(-[a-z0-9]+)*|/washington/wa-[0-9]{3,9}|/listings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$' THEN
   RAISE EXCEPTION 'Invalid existing listing path' USING ERRCODE='22023';
  END IF;
  IF starts_with(p_existing_path,'/listings/') AND NOT EXISTS(SELECT 1 FROM rmg_private.suggested_listings_v1
   WHERE id=substring(p_existing_path FROM 11)::uuid) THEN
   RAISE EXCEPTION 'Existing community listing unavailable' USING ERRCODE='22023';
  END IF;
 ELSIF p_existing_path IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected existing listing path' USING ERRCODE='22023';
 END IF;
 SELECT * INTO s FROM rmg_private.listing_suggestions_v1 WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Listing suggestion unavailable' USING ERRCODE='P0001'; END IF;
 IF s.status='pending' THEN
  IF p_action='publish' THEN
   INSERT INTO rmg_private.suggested_listings_v1(name,state,area) VALUES(p_name,p_state,p_area)
    ON CONFLICT DO NOTHING RETURNING id INTO public_id;
   IF public_id IS NULL THEN RAISE EXCEPTION 'Matching community listing already published' USING ERRCODE='P0001'; END IF;
  END IF;
  UPDATE rmg_private.listing_suggestions_v1 SET status=decision,decided_at=statement_timestamp(),decided_by=actor,
   listing_id=public_id,existing_path=p_existing_path WHERE id=s.id RETURNING * INTO s;
 ELSE
  IF s.status IS DISTINCT FROM decision OR s.existing_path IS DISTINCT FROM p_existing_path THEN
   RAISE EXCEPTION 'Listing suggestion already decided' USING ERRCODE='P0001';
  END IF;
  IF p_action='publish' THEN
   SELECT * INTO prior_public FROM rmg_private.suggested_listings_v1 WHERE id=s.listing_id;
   IF (prior_public.name,prior_public.state,prior_public.area) IS DISTINCT FROM (p_name,p_state,p_area) THEN
    RAISE EXCEPTION 'Listing suggestion already decided' USING ERRCODE='P0001';
   END IF;
  END IF;
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',s.id,'status',s.status,'listingId',s.listing_id,'existingPath',s.existing_path));
END $$;

CREATE FUNCTION public.rmg_public_suggested_listings_v1(p_after uuid DEFAULT NULL,p_limit integer DEFAULT 40)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid listing page' USING ERRCODE='22023'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]') FROM (
  SELECT id,name,state,area FROM rmg_private.suggested_listings_v1
  WHERE p_after IS NULL OR id>p_after ORDER BY id LIMIT p_limit) p);
END $$;
CREATE FUNCTION public.rmg_public_suggested_listing_v1(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',id,'name',name,'state',state,'area',area) FROM rmg_private.suggested_listings_v1 WHERE id=p_id
$$;

REVOKE ALL ON FUNCTION rmg_private.listing_actor_v1(boolean),rmg_private.listing_key_v1(text),
 rmg_private.valid_listing_fields_v1(text,text,text),
 public.rmg_listing_suggest_v1(uuid,text,text,text,text),public.rmg_listing_queue_v1(integer,integer),
 public.rmg_listing_decide_v1(uuid,text,text,text,text,text),public.rmg_public_suggested_listings_v1(uuid,integer),
 public.rmg_public_suggested_listing_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_listing_suggest_v1(uuid,text,text,text,text),public.rmg_listing_queue_v1(integer,integer),
 public.rmg_listing_decide_v1(uuid,text,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_public_suggested_listings_v1(uuid,integer),public.rmg_public_suggested_listing_v1(uuid)
 TO anon,authenticated;
NOTIFY pgrst,'reload schema';
