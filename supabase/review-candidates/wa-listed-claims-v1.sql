-- Install after Oregon claims, structured offerings, and the WA catalog review adapter.
-- The separate WA proof ledger starts empty and its lane starts closed.
CREATE TABLE rmg_private.wa_listed_claim_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.wa_listed_claim_control_v1 DEFAULT VALUES;

CREATE TABLE rmg_private.wa_listed_claim_bindings_v1 (
 source_id text NOT NULL REFERENCES rmg_private.wa_catalog_review_targets_v1(source_id),
 listing_sha256 text NOT NULL CHECK (listing_sha256 ~ '^[0-9a-f]{64}$'),
 guide_id uuid NOT NULL REFERENCES rmg_private.wa_catalog_review_targets_v1(review_identity),
 verification_kind text CHECK (verification_kind IN ('authoritative-listing','verified-first-party')),
 verification_reference text CHECK (char_length(btrim(verification_reference)) BETWEEN 20 AND 400),
 verified_at timestamptz,
 claim_id uuid PRIMARY KEY REFERENCES public.guide_claims(id),
 CHECK ((verification_kind IS NULL)=(verified_at IS NULL)
  AND (verification_reference IS NULL)=(verified_at IS NULL))
);
CREATE INDEX wa_listed_claim_bindings_guide_v1 ON rmg_private.wa_listed_claim_bindings_v1(guide_id);
ALTER TABLE rmg_private.wa_listed_claim_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.wa_listed_claim_bindings_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.wa_listed_claim_control_v1,rmg_private.wa_listed_claim_bindings_v1
 FROM PUBLIC,anon,authenticated,service_role;

-- This catalog lookup supplies storage for a separately verified claim binding.
-- It deliberately has no dependence on either review gate.
CREATE FUNCTION rmg_private.wa_claim_catalog_anchor_v1(p_source text,p_digest text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.review_identity
 FROM rmg_private.wa_catalog_review_targets_v1 w
 JOIN public.guides g ON g.id=w.review_identity AND g.listing_status='draft'
  AND g.slug='wa-catalog-review-anchor-'||w.review_identity
  AND g.full_name='Washington catalog review target' AND g.verification_status='listed'
  AND g.outfit_name IS NULL AND g.license_number IS NULL AND g.jurisdiction_id IS NULL AND g.website_url IS NULL
 WHERE w.source_id=$1 AND w.listing_sha256=$2 AND w.hold_reason IS NULL
  AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_identity_map m
     WHERE (m.jurisdiction='WA' AND m.source_id=w.source_id) OR m.guide_id=w.review_identity)
  AND NOT EXISTS (SELECT 1 FROM rmg_private.wa_listed_review_identity_v1 p
     WHERE p.source_id=w.source_id OR p.review_identity=w.review_identity)
  AND NOT EXISTS (SELECT 1 FROM rmg_private.wa_review_pilot_v1 p
     WHERE p.source_id=w.source_id OR p.guide_id=w.review_identity)
$$;

-- Receipt scope can be resolved before proof; it must match the live exact catalog binding.
CREATE FUNCTION rmg_private.wa_current_claim_application_v1(p_claim uuid)
RETURNS SETOF rmg_private.wa_listed_claim_bindings_v1
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.* FROM rmg_private.wa_listed_claim_bindings_v1 b
 JOIN public.guide_claims c ON c.id=b.claim_id AND c.guide_id=b.guide_id
 WHERE b.claim_id=$1 AND b.guide_id=rmg_private.wa_claim_catalog_anchor_v1(b.source_id,b.listing_sha256)
  AND EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled)
$$;

CREATE FUNCTION rmg_private.wa_listed_claim_binding_v1(p_source text,p_guide uuid)
RETURNS SETOF rmg_private.wa_listed_claim_bindings_v1
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.* FROM rmg_private.wa_listed_claim_bindings_v1 b
 JOIN public.guide_claims c ON c.id=b.claim_id AND c.guide_id=b.guide_id AND c.status='approved'
 WHERE b.verified_at IS NOT NULL AND ($1 IS NOT NULL OR $2 IS NOT NULL)
  AND ($1 IS NULL OR (split_part($1,'@',1)=b.source_id AND $1=b.source_id||'@claim:'||b.listing_sha256))
  AND ($2 IS NULL OR $2=b.guide_id)
  AND b.guide_id=rmg_private.wa_claim_catalog_anchor_v1(b.source_id,b.listing_sha256)
  AND EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled)
$$;

CREATE FUNCTION rmg_private.claim_listing_guide_v1(p_jurisdiction text,p_source text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE $1 WHEN 'OR' THEN rmg_private.oregon_claim_guide_v1($1,$2)
  WHEN 'WA' THEN CASE
   WHEN $2 ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$'
    AND EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled)
   THEN rmg_private.wa_claim_catalog_anchor_v1(split_part($2,'@claim:',1),split_part($2,'@claim:',2))
  END END
$$;

CREATE FUNCTION rmg_private.lock_wa_listed_claim_v1() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Washington claims unavailable' USING ERRCODE='P5030'; END IF;
END $$;

-- Lock the current version before the guide/claim rows. Re-check any supplied receipt or input under this lock.
CREATE FUNCTION rmg_private.lock_wa_claim_target_v1(p_guide uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM rmg_private.wa_catalog_review_targets_v1 w
 WHERE w.review_identity=p_guide FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Washington claim listing unavailable' USING ERRCODE='P0002'; END IF;
END $$;

-- Owner-only verification of an existing pending applicant against an independently reviewed record.
-- A verified receipt cannot be moved to another applicant, profile, or version.
CREATE FUNCTION rmg_private.verify_wa_listed_claim_v1(
 p_claim uuid,p_source text,p_digest text,p_kind text,p_reference text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE anchor uuid;
BEGIN
 PERFORM rmg_private.lock_claims_for_write_v1();
 PERFORM rmg_private.lock_wa_listed_claim_v1();
 anchor:=rmg_private.wa_claim_catalog_anchor_v1(p_source,p_digest);
 PERFORM rmg_private.lock_wa_claim_target_v1(anchor);
 PERFORM 1 FROM public.guides WHERE id=anchor FOR UPDATE;
 UPDATE rmg_private.wa_listed_claim_bindings_v1 b
 SET verification_kind=p_kind,verification_reference=btrim(p_reference),verified_at=now()
 FROM public.guide_claims c
 WHERE b.claim_id=p_claim AND c.id=b.claim_id AND c.guide_id=b.guide_id AND c.status='pending'
  AND b.source_id=p_source AND b.listing_sha256=p_digest AND b.guide_id=anchor AND b.verified_at IS NULL
  AND b.guide_id=rmg_private.wa_claim_catalog_anchor_v1(p_source,p_digest);
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact current pending Washington claim unavailable' USING ERRCODE='P0002'; END IF;
END $$;

REVOKE ALL ON FUNCTION rmg_private.wa_claim_catalog_anchor_v1(text,text),
 rmg_private.verify_wa_listed_claim_v1(uuid,text,text,text,text),rmg_private.wa_current_claim_application_v1(uuid),
 rmg_private.wa_listed_claim_binding_v1(text,uuid),
 rmg_private.claim_listing_guide_v1(text,text),rmg_private.lock_wa_listed_claim_v1(),rmg_private.lock_wa_claim_target_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Source IDs are disjoint. Existing rows keep the identical source and guide IDs.
ALTER TABLE rmg_private.guide_offerings_proposals_v1 DROP CONSTRAINT guide_offerings_proposals_v1_source_id_check,
 ADD CONSTRAINT guide_offerings_proposals_v1_source_id_check CHECK (source_id ~ '^(OG\.[0-9]{7}(\.[A-Z0-9&]+)?|wa-[0-9]{3,9})$');
ALTER TABLE rmg_private.guide_offerings_publications_v1 DROP CONSTRAINT guide_offerings_publications_v1_source_id_check,
 ADD CONSTRAINT guide_offerings_publications_v1_source_id_check CHECK (source_id ~ '^(OG\.[0-9]{7}(\.[A-Z0-9&]+)?|wa-[0-9]{3,9})$');

CREATE OR REPLACE FUNCTION rmg_private.approved_owner_claim_for_source_v1(p_jurisdiction text,p_source_id text,p_write boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := rmg_private.require_claim_actor_v1(); gid uuid; claim uuid;
BEGIN
  PERFORM rmg_private.lock_claims_for_write_v1();
  IF p_jurisdiction='WA' THEN PERFORM rmg_private.lock_wa_listed_claim_v1(); END IF;
  gid := rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id);
  IF p_jurisdiction='WA' THEN PERFORM rmg_private.lock_wa_claim_target_v1(gid); END IF;
  IF p_write THEN
    PERFORM 1 FROM public.guides WHERE id=gid AND (p_jurisdiction='WA' OR listing_status='published') FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.guides WHERE id=gid AND (p_jurisdiction='WA' OR listing_status='published') FOR SHARE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Approved owner required' USING ERRCODE='42501'; END IF;
  SELECT id INTO claim FROM public.guide_claims WHERE guide_id=gid AND claimant_id=actor AND status='approved' FOR SHARE;
  IF claim IS NULL OR (p_jurisdiction='WA' AND NOT EXISTS (
    SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(p_source_id,gid) b WHERE b.claim_id=claim
  )) THEN RAISE EXCEPTION 'Approved owner required' USING ERRCODE='42501'; END IF;
  RETURN claim;
END $$;

CREATE OR REPLACE FUNCTION public.rmg_claim_availability_v1(p_jurisdiction text, p_source_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('available',
    COALESCE((SELECT enabled FROM rmg_private.claim_control_v1 WHERE singleton),false)
    AND rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id) IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.rmg_claim_status_v1(p_jurisdiction text, p_source_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := rmg_private.require_claim_actor_v1(); gid uuid; own_status text;
BEGIN
  PERFORM rmg_private.lock_claims_for_write_v1();
  IF p_jurisdiction='WA' THEN PERFORM rmg_private.lock_wa_listed_claim_v1(); END IF;
  gid := rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id);
  IF gid IS NULL THEN RAISE EXCEPTION 'Claim listing unavailable' USING ERRCODE='P0002'; END IF;
  SELECT CASE WHEN p_jurisdiction='WA' AND NOT EXISTS (
    SELECT 1 FROM rmg_private.wa_current_claim_application_v1(c.id) a
    WHERE p_source_id=a.source_id||'@claim:'||a.listing_sha256
  ) THEN 'unavailable' ELSE c.status END
  INTO own_status FROM public.guide_claims c WHERE guide_id=gid AND claimant_id=actor;
  IF own_status IS NULL THEN
    own_status := CASE WHEN EXISTS (SELECT 1 FROM public.guide_claims WHERE guide_id=gid AND status='approved')
      THEN 'unavailable' ELSE 'none' END;
  END IF;
  RETURN jsonb_build_object('status',own_status);
END $$;

CREATE OR REPLACE FUNCTION public.rmg_submit_claim_v1(p_jurisdiction text,p_source_id text,p_name text,p_business text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := rmg_private.require_claim_actor_v1(); gid uuid; prior public.guide_claims%ROWTYPE; cid uuid;
BEGIN
  PERFORM rmg_private.lock_claims_for_write_v1();
  IF p_jurisdiction='WA' THEN PERFORM rmg_private.lock_wa_listed_claim_v1(); END IF;
  IF length(btrim(coalesce(p_name,''))) NOT BETWEEN 2 AND 120 OR length(coalesce(p_business,''))>160
    OR length(btrim(coalesce(p_evidence,''))) NOT BETWEEN 20 AND 1200 THEN
    RAISE EXCEPTION 'Invalid claim' USING ERRCODE='22023';
  END IF;
  gid := rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id);
  IF p_jurisdiction='WA' THEN PERFORM rmg_private.lock_wa_claim_target_v1(gid); END IF;
  PERFORM 1 FROM public.guides WHERE id=gid AND (p_jurisdiction='WA' OR listing_status='published') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim listing unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO prior FROM public.guide_claims WHERE guide_id=gid AND claimant_id=actor;
  IF p_jurisdiction='WA' AND (
    rmg_private.claim_listing_guide_v1(p_jurisdiction,p_source_id) IS DISTINCT FROM gid OR
    (prior.id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM rmg_private.wa_current_claim_application_v1(prior.id) a
      WHERE p_source_id=a.source_id||'@claim:'||a.listing_sha256
    ))
  ) THEN RAISE EXCEPTION 'Washington claim listing unavailable' USING ERRCODE='P0002'; END IF;
  IF prior.status='pending' THEN RETURN jsonb_build_object('id',prior.id,'status','pending','existing',true); END IF;
  IF prior.id IS NOT NULL OR EXISTS (SELECT 1 FROM public.guide_claims WHERE guide_id=gid AND status='approved') THEN
    RAISE EXCEPTION 'Claim unavailable for this account';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,84012));
  IF (SELECT count(*) FROM public.guide_claims WHERE claimant_id=actor AND created_at>now()-interval '24 hours')>=3 THEN
    RAISE EXCEPTION 'Claim limit reached' USING ERRCODE='P4290';
  END IF;
  INSERT INTO public.guide_claims(guide_id,claimant_id,status) VALUES (gid,actor,'pending') RETURNING id INTO cid;
  INSERT INTO public.claim_evidence(claim_id,claimant_name,business_name,public_evidence)
    VALUES (cid,btrim(p_name),btrim(coalesce(p_business,'')),btrim(p_evidence));
  IF p_jurisdiction='WA' THEN
    INSERT INTO rmg_private.wa_listed_claim_bindings_v1(claim_id,source_id,listing_sha256,guide_id)
    VALUES(cid,split_part(p_source_id,'@claim:',1),split_part(p_source_id,'@claim:',2),gid);
  END IF;
  RETURN jsonb_build_object('id',cid,'status','pending','existing',false);
END $$;

CREATE OR REPLACE FUNCTION public.rmg_claim_queue_v1(p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM rmg_private.require_claim_actor_v1();
  IF public.is_site_admin() IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
  PERFORM rmg_private.lock_claims_for_write_v1();
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
    SELECT c.id,q.guide_name,q.source_id,q.jurisdiction,q.catalog_source_id,q.catalog_listing_sha256,q.ownership_verified,
     c.claimant_id=auth.uid() AS is_own_submission,c.created_at,e.claimant_name,e.business_name,e.public_evidence
    FROM public.guide_claims c JOIN public.guides g ON g.id=c.guide_id
    JOIN LATERAL (
     SELECT g.full_name AS guide_name,m.source_id,'OR' AS jurisdiction,NULL::text AS catalog_source_id,NULL::text AS catalog_listing_sha256,true AS ownership_verified
     FROM rmg_private.guide_identity_map m
     WHERE m.guide_id=g.id AND m.jurisdiction='OR' AND g.listing_status='published'
     UNION ALL
     SELECT NULL,b.source_id,'WA',b.source_id,b.listing_sha256,b.verified_at IS NOT NULL
     FROM rmg_private.wa_current_claim_application_v1(c.id) b
    ) q ON true
    LEFT JOIN public.claim_evidence e ON e.claim_id=c.id
    WHERE c.status='pending' ORDER BY c.created_at,c.id OFFSET p_offset LIMIT p_limit
  ) q),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.rmg_decide_claim_v1(p_id uuid,p_approve boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := rmg_private.require_claim_actor_v1(); gid uuid; target public.guide_claims%ROWTYPE; result text; is_wa boolean;
BEGIN
  IF public.is_site_admin() IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
  PERFORM rmg_private.lock_claims_for_write_v1();
  IF p_approve IS NULL OR length(coalesce(p_reason,''))>500 OR (p_approve AND length(btrim(coalesce(p_reason,'')))<20) THEN
    RAISE EXCEPTION 'Invalid decision or verification note' USING ERRCODE='22023';
  END IF;
  SELECT guide_id INTO gid FROM public.guide_claims WHERE id=p_id;
  is_wa := EXISTS (SELECT 1 FROM rmg_private.wa_listed_claim_bindings_v1 b WHERE b.claim_id=p_id);
  IF is_wa THEN
    PERFORM rmg_private.lock_wa_listed_claim_v1();
    PERFORM rmg_private.lock_wa_claim_target_v1(gid);
    PERFORM 1 FROM public.guides g WHERE g.id=gid AND EXISTS (
      SELECT 1 FROM rmg_private.wa_current_claim_application_v1(p_id) b WHERE b.guide_id=g.id
    ) FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.guides g WHERE g.id=gid AND g.listing_status='published' AND EXISTS (
      SELECT 1 FROM rmg_private.guide_identity_map m WHERE m.guide_id=g.id AND m.jurisdiction='OR'
    ) FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim listing unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO target FROM public.guide_claims WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR target.guide_id IS DISTINCT FROM gid OR target.status<>'pending' THEN RAISE EXCEPTION 'Claim is no longer pending'; END IF;
  IF target.claimant_id=actor THEN RAISE EXCEPTION 'Cannot decide your own claim' USING ERRCODE='42501'; END IF;
  IF p_approve THEN
    IF is_wa AND NOT EXISTS (
      SELECT 1 FROM rmg_private.wa_current_claim_application_v1(p_id) b WHERE b.verified_at IS NOT NULL
    ) THEN RAISE EXCEPTION 'Independent applicant verification required' USING ERRCODE='P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.claim_evidence e WHERE e.claim_id=p_id AND length(btrim(e.public_evidence))>=20) THEN
      RAISE EXCEPTION 'Claim evidence required' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.guide_claims WHERE guide_id=gid AND status='approved') THEN RAISE EXCEPTION 'Already approved'; END IF;
    IF EXISTS (SELECT 1 FROM public.reviews WHERE guide_id=gid AND author_id=target.claimant_id AND status IN ('pending','published')) THEN
      RAISE EXCEPTION 'Resolve claimant review conflict before approval';
    END IF;
  END IF;
  result := CASE WHEN p_approve THEN 'approved' ELSE 'denied' END;
  UPDATE public.guide_claims SET status=result WHERE id=p_id;
  INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
    VALUES (actor,'claim',p_id,target.status,result,btrim(p_reason));
  RETURN jsonb_build_object('id',p_id,'status',result);
END $$;

CREATE OR REPLACE FUNCTION rmg_private.edit_guide_offerings_v1(action text,input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claim uuid; gid uuid; source text:=input->>'sourceId'; expected integer;
 current_revision integer; saved jsonb; proposal uuid; expected_keys text[]; jurisdiction text:=input->>'jurisdiction';
BEGIN
 expected_keys:=CASE action
  WHEN 'owner_get' THEN ARRAY['jurisdiction','sourceId']
  WHEN 'owner_save' THEN ARRAY['jurisdiction','sourceId','expectedRevision','draft']
  WHEN 'owner_submit' THEN ARRAY['jurisdiction','sourceId','expectedRevision'] END;
 IF expected_keys IS NULL OR jsonb_typeof(input) IS DISTINCT FROM 'object'
  OR NOT (input ?& expected_keys) OR (input-expected_keys)<>'{}'
  OR COALESCE(jurisdiction,'') NOT IN ('OR','WA')
  OR NOT COALESCE(CASE WHEN jurisdiction='OR' THEN source ~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$'
   ELSE source ~ '^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$' END,false)
 THEN RAISE EXCEPTION 'Invalid owner input' USING ERRCODE='22023'; END IF;
 claim:=rmg_private.approved_owner_claim_for_source_v1(jurisdiction,source,action<>'owner_get');
 IF jurisdiction='WA' THEN source:=split_part(source,'@',1); END IF;
 SELECT c.guide_id INTO STRICT gid FROM public.guide_claims c WHERE c.id=claim;
 IF (SELECT count(*) FROM public.guide_claims c WHERE c.guide_id=gid AND c.status='approved')<>1
 THEN RAISE EXCEPTION 'Unambiguous approved ownership required' USING ERRCODE='42501'; END IF;
 IF action='owner_get' THEN RETURN rmg_private.guide_offerings_owner_state_v1(claim,gid,source); END IF;
 IF jsonb_typeof(input->'expectedRevision')<>'number'
  OR NOT COALESCE((input->>'expectedRevision') ~ '^(0|[1-9][0-9]{0,8})$',false)
 THEN RAISE EXCEPTION 'Invalid draft revision' USING ERRCODE='22023'; END IF;
 expected:=(input->>'expectedRevision')::integer;
 SELECT d.revision,d.payload INTO current_revision,saved FROM rmg_private.guide_offerings_drafts_v1 d WHERE d.claim_id=claim;
 IF expected<>COALESCE(current_revision,0) THEN RAISE EXCEPTION 'Draft changed' USING ERRCODE='P0001'; END IF;
 IF action='owner_save' THEN
  IF NOT rmg_private.valid_guide_offerings_v1(input->'draft',false) OR expected>=999999999
   THEN RAISE EXCEPTION 'Invalid draft' USING ERRCODE='22023'; END IF;
  INSERT INTO rmg_private.guide_offerings_drafts_v1(claim_id,revision,payload)
  VALUES(claim,expected+1,input->'draft') ON CONFLICT (claim_id)
  DO UPDATE SET revision=excluded.revision,payload=excluded.payload;
 ELSE
  IF current_revision IS NULL OR NOT rmg_private.valid_guide_offerings_v1(saved,true)
   THEN RAISE EXCEPTION 'Save complete offerings before submission' USING ERRCODE='22023'; END IF;
  SELECT p.id INTO proposal FROM rmg_private.guide_offerings_proposals_v1 p WHERE p.claim_id=claim AND p.revision=expected;
  IF proposal IS NULL THEN
   INSERT INTO rmg_private.guide_offerings_proposals_v1(guide_id,claim_id,source_id,revision,payload)
   VALUES(gid,claim,source,expected,saved);
  END IF;
 END IF;
 RETURN rmg_private.guide_offerings_owner_state_v1(claim,gid,source);
END $$;

CREATE OR REPLACE FUNCTION rmg_private.moderate_guide_offerings_v1(action text,input jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p rmg_private.guide_offerings_proposals_v1%ROWTYPE; gid uuid; claimant uuid; proposal uuid;
 approve boolean; decision text; message text; page_offset integer; page_limit integer;
 items jsonb; next_version integer; is_wa boolean;
BEGIN
 IF public.is_site_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Moderator required' USING ERRCODE='42501'; END IF;
 PERFORM rmg_private.lock_claims_for_write_v1();
 IF action='moderator_list' THEN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' OR (input-ARRAY['offset','limit'])<>'{}'
   OR jsonb_typeof(input->'offset') IS DISTINCT FROM 'number' OR jsonb_typeof(input->'limit') IS DISTINCT FROM 'number'
   OR NOT COALESCE((input->>'offset') ~ '^(0|[1-9][0-9]{0,4}|100000)$',false)
   OR NOT COALESCE((input->>'limit') ~ '^([1-9]|[1-4][0-9]|50)$',false)
   THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
  page_offset:=(input->>'offset')::integer; page_limit:=(input->>'limit')::integer;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',q.id,'jurisdiction',CASE WHEN q.source_id LIKE 'wa-%' THEN 'WA' ELSE 'OR' END,'sourceId',q.source_id,
   'revision',q.revision,'draft',q.payload) ORDER BY q.created_at,q.id),'[]') INTO items
  FROM (SELECT t.id,t.source_id,t.revision,t.payload,t.created_at FROM rmg_private.guide_offerings_proposals_v1 t
   WHERE t.status='pending' AND (t.source_id NOT LIKE 'wa-%' OR EXISTS (
    SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(NULL,t.guide_id) b WHERE b.source_id=t.source_id
   )) ORDER BY t.created_at,t.id OFFSET page_offset LIMIT page_limit) q;
  RETURN jsonb_build_object('items',items,'offset',page_offset,'limit',page_limit);
 END IF;
 IF action IS DISTINCT FROM 'moderator_decide' OR jsonb_typeof(input) IS DISTINCT FROM 'object'
  OR (input-ARRAY['proposalId','approve','reason'])<>'{}'
  OR jsonb_typeof(input->'approve') IS DISTINCT FROM 'boolean' OR jsonb_typeof(input->'reason') IS DISTINCT FROM 'string'
  OR NOT COALESCE((input->>'proposalId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
 THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 proposal:=(input->>'proposalId')::uuid; approve:=(input->>'approve')::boolean; message:=btrim(input->>'reason');
 IF length(message) NOT BETWEEN (CASE WHEN approve THEN 20 ELSE 1 END) AND 500
  THEN RAISE EXCEPTION 'Invalid decision reason' USING ERRCODE='22023'; END IF;
 decision:=CASE WHEN approve THEN 'approved' ELSE 'rejected' END;
 SELECT t.guide_id,t.source_id LIKE 'wa-%' INTO gid,is_wa FROM rmg_private.guide_offerings_proposals_v1 t WHERE t.id=proposal;
 IF is_wa THEN
  PERFORM rmg_private.lock_wa_listed_claim_v1();
  PERFORM rmg_private.lock_wa_claim_target_v1(gid);
 END IF;
 IF gid IS NULL THEN RAISE EXCEPTION 'Proposal unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM public.guides g WHERE g.id=gid FOR UPDATE;
 SELECT * INTO STRICT p FROM rmg_private.guide_offerings_proposals_v1 t WHERE t.id=proposal FOR UPDATE;
 SELECT c.claimant_id INTO STRICT claimant FROM public.guide_claims c WHERE c.id=p.claim_id;
 IF is_wa AND NOT EXISTS (
  SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(NULL,gid) b WHERE b.source_id=p.source_id
 ) THEN RAISE EXCEPTION 'Washington claim listing unavailable' USING ERRCODE='P0002'; END IF;
 IF claimant=actor THEN RAISE EXCEPTION 'Conflicting moderator' USING ERRCODE='42501'; END IF;
 IF p.status<>'pending' THEN
  IF p.status<>decision OR p.reason<>message THEN RAISE EXCEPTION 'Proposal already decided' USING ERRCODE='P0001'; END IF;
  RETURN jsonb_build_object('proposalId',p.id,'status',p.status,'publishedVersion',p.published_version);
 END IF;
 IF approve THEN
  IF (NOT is_wa AND NOT EXISTS (SELECT 1 FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id=m.guide_id
   WHERE m.jurisdiction='OR' AND m.source_id=p.source_id AND m.guide_id=gid AND g.listing_status='published'))
   OR NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.id=p.claim_id AND c.guide_id=gid AND c.status='approved')
   OR (SELECT count(*) FROM public.guide_claims c WHERE c.guide_id=gid AND c.status='approved')<>1
   OR NOT rmg_private.valid_guide_offerings_v1(p.payload,true)
  THEN RAISE EXCEPTION 'Current approval and mapping required' USING ERRCODE='P0001'; END IF;
  INSERT INTO rmg_private.guide_offerings_publications_v1 AS a(guide_id,source_id,proposal_id,version)
   VALUES(gid,p.source_id,p.id,1)
   ON CONFLICT(guide_id) DO UPDATE SET source_id=excluded.source_id,proposal_id=excluded.proposal_id,version=a.version+1
   RETURNING version INTO next_version;
 END IF;
 UPDATE rmg_private.guide_offerings_proposals_v1
  SET status=decision,decided_at=now(),decided_by=actor,reason=message,published_version=next_version WHERE id=p.id;
 RETURN jsonb_build_object('proposalId',p.id,'status',decision,'publishedVersion',next_version);
END $$;

CREATE OR REPLACE FUNCTION rmg_private.guide_offerings_public_v1(p_operation text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE requested_source text; cursor_source text; page_limit integer; response jsonb;
 active boolean:=COALESCE((SELECT enabled FROM rmg_private.guide_offerings_control_v1 WHERE singleton),false);
BEGIN
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'Invalid public operation' USING ERRCODE='22023'; END IF;
 IF p_operation='public_profile' THEN
  requested_source:=p_input->>'sourceId';
  IF (p_input-ARRAY['jurisdiction','sourceId'])<>'{}'
   OR COALESCE(p_input->>'jurisdiction','') NOT IN ('OR','WA')
   OR NOT COALESCE(CASE WHEN p_input->>'jurisdiction'='OR' THEN requested_source ~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$'
    ELSE requested_source ~ '^wa-[0-9]{3,9}(@claim:[0-9a-f]{64})?$' END,false)
   THEN RAISE EXCEPTION 'Invalid profile source' USING ERRCODE='22023'; END IF;
  IF active AND p_input->>'jurisdiction'='OR' THEN
   SELECT p.profile INTO response FROM rmg_private.guide_offerings_projection_v1(requested_source,NULL,1) p;
  ELSIF active AND EXISTS(SELECT 1 FROM rmg_private.claim_control_v1 WHERE singleton AND enabled) THEN
   SELECT jsonb_build_object('jurisdiction','WA','sourceId',a.source_id,'publishedVersion',a.version,
    'attribution','captain_declared')||p.payload INTO response
   FROM rmg_private.wa_listed_claim_binding_v1(requested_source,NULL) b
   JOIN rmg_private.guide_offerings_publications_v1 a ON a.guide_id=b.guide_id AND a.source_id=b.source_id
   JOIN rmg_private.guide_offerings_proposals_v1 p ON p.id=a.proposal_id AND p.guide_id=a.guide_id
    AND p.source_id=a.source_id AND p.status='approved' AND p.published_version=a.version
   JOIN public.guide_claims c ON c.id=p.claim_id AND c.guide_id=b.guide_id AND c.status='approved';
  END IF;
  RETURN jsonb_build_object('profile',response);
 ELSIF p_operation='public_batch' THEN
  cursor_source:=p_input->>'afterSourceId';
  IF NOT (p_input ?& ARRAY['limit','afterSourceId']) OR (p_input-ARRAY['limit','afterSourceId'])<>'{}'
   OR (p_input->'afterSourceId'<>'null' AND NOT COALESCE(cursor_source ~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$',false))
   OR jsonb_typeof(p_input->'limit') IS DISTINCT FROM 'number'
   OR NOT COALESCE((p_input->>'limit') ~ '^([1-9][0-9]?|100)$',false)
   THEN RAISE EXCEPTION 'Invalid public pagination' USING ERRCODE='22023'; END IF;
  IF NOT active THEN RETURN '{"items":[],"nextCursor":null}'::jsonb; END IF;
  page_limit:=(p_input->>'limit')::integer;
  WITH page AS (
   SELECT p.*,row_number() OVER(ORDER BY p.source_id) n
   FROM rmg_private.guide_offerings_projection_v1(NULL,cursor_source,page_limit+1) p
  )
  SELECT jsonb_build_object('items',COALESCE(jsonb_agg(profile ORDER BY source_id) FILTER(WHERE n<=page_limit),'[]'),
   'nextCursor',CASE WHEN count(*)>page_limit THEN max(source_id) FILTER(WHERE n=page_limit) ELSE NULL END)
  INTO response FROM page;
  RETURN response;
 END IF;
 RAISE EXCEPTION 'Invalid public operation' USING ERRCODE='22023';
END $$;
