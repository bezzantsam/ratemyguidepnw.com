-- Apply transactionally after the upgraded, version-bound WA claims implementation.
-- Independent rollout control. An empty table disables all access.
CREATE TABLE rmg_private.guide_photo_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32)
);
-- Remember used opaque IDs after deletion so a delayed upload cannot restore a removed URL.
CREATE TABLE rmg_private.guide_photo_ids_v1 (id uuid PRIMARY KEY);
ALTER TABLE rmg_private.guide_photo_ids_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.guide_photo_ids_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE rmg_private.guide_photos_v1 (
 id uuid PRIMARY KEY, claim_id uuid NOT NULL REFERENCES public.guide_claims(id) ON DELETE CASCADE,
 jurisdiction text NOT NULL CHECK(jurisdiction IN ('OR','WA')), source_id text NOT NULL,
 slot smallint NOT NULL CHECK(slot BETWEEN 0 AND 8), -- zero = portrait, 1–8 = bounded trip gallery
 rights_version smallint NOT NULL CHECK(rights_version=1), published_at timestamptz NOT NULL DEFAULT now(),
 webp bytea NOT NULL CHECK(octet_length(webp) BETWEEN 16 AND 196608
  AND substring(webp FROM 1 FOR 4)='RIFF'::bytea AND substring(webp FROM 9 FOR 4)='WEBP'::bytea),
 UNIQUE(claim_id,slot)
);
CREATE TABLE rmg_private.guide_photo_reports_v1 (
 photo_id uuid NOT NULL REFERENCES rmg_private.guide_photos_v1(id) ON DELETE CASCADE,
 reporter uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 reason text NOT NULL CHECK(reason IN ('permission','privacy','inappropriate','other')),
 reported_at timestamptz NOT NULL DEFAULT now(), dismissed_at timestamptz,
 PRIMARY KEY(photo_id,reporter)
);
CREATE INDEX guide_photo_reports_open_v1 ON rmg_private.guide_photo_reports_v1(reported_at,photo_id) WHERE dismissed_at IS NULL;
CREATE TABLE rmg_private.guide_photo_decisions_v1 (
 photo_id uuid NOT NULL, moderator_id uuid NOT NULL, decision text NOT NULL CHECK(decision IN ('remove','dismiss')),
 decided_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE rmg_private.guide_photo_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.guide_photos_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.guide_photo_reports_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.guide_photo_decisions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.guide_photo_control_v1,rmg_private.guide_photos_v1,rmg_private.guide_photo_reports_v1,
 rmg_private.guide_photo_decisions_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.discard_revoked_guide_photos_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 DELETE FROM rmg_private.guide_photos_v1 WHERE claim_id=OLD.id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rmg_private.discard_revoked_guide_photos_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER discard_revoked_guide_photos AFTER UPDATE OF status,guide_id,claimant_id ON public.guide_claims
 FOR EACH ROW WHEN (OLD.status='approved' AND (NEW.status IS DISTINCT FROM OLD.status OR
 NEW.guide_id IS DISTINCT FROM OLD.guide_id OR NEW.claimant_id IS DISTINCT FROM OLD.claimant_id))
 EXECUTE FUNCTION rmg_private.discard_revoked_guide_photos_v1();

-- Resolve the unique current, published owner each time, including the exact WA binding.
CREATE FUNCTION rmg_private.guide_photo_claim_v1(j text,s text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id FROM public.guide_claims c
 JOIN auth.users u ON u.id=c.claimant_id AND u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
 WHERE c.guide_id=rmg_private.claim_listing_guide_v1(j,s) AND c.status='approved'
  AND EXISTS(SELECT 1 FROM rmg_private.claim_control_v1 WHERE singleton AND enabled)
  AND NOT EXISTS(SELECT 1 FROM public.guide_claims other WHERE other.guide_id=c.guide_id AND other.status='approved' AND other.id<>c.id)
  AND (j='OR' OR EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(s,c.guide_id) b WHERE b.claim_id=c.id))
$$;
CREATE FUNCTION rmg_private.read_guide_photos_v1(p_jurisdiction text,p_source_id text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_claim uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rmg_private.guide_photo_control_v1 WHERE singleton AND enabled) THEN RETURN NULL; END IF;
 owner_claim:=rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id);
 IF p_id IS NOT NULL THEN
  RETURN (SELECT to_jsonb(encode(webp,'base64')) FROM rmg_private.guide_photos_v1
   WHERE id=p_id AND claim_id=owner_claim AND jurisdiction=p_jurisdiction AND source_id=p_source_id);
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'slot',slot) ORDER BY slot),'[]')
  FROM rmg_private.guide_photos_v1 WHERE claim_id=owner_claim AND jurisdiction=p_jurisdiction AND source_id=p_source_id);
END $$;
CREATE FUNCTION rmg_private.manage_guide_photo_v1(p_action text,p_jurisdiction text,p_source_id text,p_id uuid,
 p_slot integer,p_previous uuid,p_webp bytea,p_key text,p_rights boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_claim_actor_v1(); digest bytea; claim uuid;
 current_photo uuid; original rmg_private.guide_photos_v1%ROWTYPE; items jsonb;
BEGIN
 SELECT key_digest INTO digest FROM rmg_private.guide_photo_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Photos unavailable' USING ERRCODE='P5030'; END IF;
 IF p_action IN ('owner','publish','delete') THEN
  claim:=rmg_private.approved_owner_claim_for_source_v1(p_jurisdiction,p_source_id,p_action<>'owner');
  IF claim IS DISTINCT FROM rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id) OR claim IS NULL THEN
   RAISE EXCEPTION 'Owner unavailable' USING ERRCODE='42501';
  END IF;
  IF p_action='owner' THEN RETURN 'true'::jsonb; END IF;
  IF p_id IS NULL OR p_slot IS NULL OR p_slot NOT BETWEEN 0 AND 8 THEN RAISE EXCEPTION 'Invalid slot' USING ERRCODE='22023'; END IF;
  SELECT * INTO original FROM rmg_private.guide_photos_v1 WHERE claim_id=claim AND slot=p_slot FOR UPDATE;
  current_photo:=original.id;
  IF p_action='delete' THEN
   IF current_photo IS NOT NULL AND current_photo<>p_id THEN RAISE EXCEPTION 'Photo changed' USING ERRCODE='P0001'; END IF;
   DELETE FROM rmg_private.guide_photos_v1 WHERE claim_id=claim AND slot=p_slot AND id=p_id;
   RETURN jsonb_build_object('id',NULL);
  END IF;
  IF p_key IS NULL OR length(p_key)<>64 OR digest<>sha256(convert_to(p_key,'UTF8')) OR p_rights IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Processed photo and permission required' USING ERRCODE='42501';
  END IF;
  IF p_webp IS NULL THEN RAISE EXCEPTION 'Image required' USING ERRCODE='22023'; END IF;
  IF current_photo=p_id AND original.webp=p_webp THEN RETURN jsonb_build_object('id',p_id); END IF;
  IF current_photo IS DISTINCT FROM p_previous OR p_previous IS NOT DISTINCT FROM p_id THEN
   RAISE EXCEPTION 'Photo changed' USING ERRCODE='P0001';
  END IF;
  INSERT INTO rmg_private.guide_photo_ids_v1(id) VALUES(p_id);
  DELETE FROM rmg_private.guide_photos_v1 WHERE id=current_photo;
  INSERT INTO rmg_private.guide_photos_v1(id,claim_id,jurisdiction,source_id,slot,rights_version,webp)
   VALUES(p_id,claim,p_jurisdiction,p_source_id,p_slot,1,p_webp);
  RETURN jsonb_build_object('id',p_id);
 END IF;
 PERFORM rmg_private.lock_claims_for_write_v1();
 IF p_action='report' THEN
  IF p_reason IS NULL OR p_reason NOT IN ('permission','privacy','inappropriate','other') THEN RAISE EXCEPTION 'Invalid reason' USING ERRCODE='22023'; END IF;
  SELECT * INTO original FROM rmg_private.guide_photos_v1 WHERE id=p_id AND jurisdiction=p_jurisdiction AND source_id=p_source_id
   AND claim_id=rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Photo unavailable' USING ERRCODE='P0002'; END IF;
  INSERT INTO rmg_private.guide_photo_reports_v1 AS existing(photo_id,reporter,reason) VALUES(p_id,actor,p_reason)
   ON CONFLICT(photo_id,reporter) DO UPDATE SET reason=excluded.reason,reported_at=now(),dismissed_at=NULL
   WHERE existing.dismissed_at IS NOT NULL AND existing.reason<>excluded.reason;
  IF FOUND THEN RETURN jsonb_build_object('status','received'); END IF;
  RETURN (SELECT jsonb_build_object('status',CASE WHEN dismissed_at IS NULL THEN 'open' ELSE 'reviewed' END)
   FROM rmg_private.guide_photo_reports_v1 WHERE photo_id=p_id AND reporter=actor);
 END IF;
 IF public.is_site_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Operator required' USING ERRCODE='42501'; END IF;
 IF p_action='queue' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.first_report,q.id),'[]') INTO items FROM (
   SELECT ph.id,ph.slot,ph.jurisdiction,split_part(ph.source_id,'@',1) AS "sourceId",min(r.reported_at) AS first_report,
    array_agg(DISTINCT r.reason) AS reasons
   FROM rmg_private.guide_photo_reports_v1 r JOIN rmg_private.guide_photos_v1 ph ON ph.id=r.photo_id
   WHERE r.dismissed_at IS NULL AND (p_jurisdiction IS NULL OR ph.jurisdiction=p_jurisdiction) AND ph.claim_id=rmg_private.guide_photo_claim_v1(ph.jurisdiction,ph.source_id)
    AND NOT EXISTS(SELECT 1 FROM public.guide_claims own WHERE own.id=ph.claim_id AND own.claimant_id=actor)
   GROUP BY ph.id ORDER BY min(r.reported_at),ph.id LIMIT 50
  ) q;
  RETURN items;
 END IF;
 IF p_action NOT IN ('remove','dismiss') OR p_action IS NULL THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO original FROM rmg_private.guide_photos_v1 WHERE id=p_id AND jurisdiction=p_jurisdiction AND source_id=p_source_id FOR UPDATE;
 IF NOT FOUND OR original.claim_id IS DISTINCT FROM rmg_private.guide_photo_claim_v1(p_jurisdiction,p_source_id) THEN
  RAISE EXCEPTION 'Photo unavailable' USING ERRCODE='P0002';
 END IF;
 IF EXISTS(SELECT 1 FROM public.guide_claims WHERE id=original.claim_id AND claimant_id=actor) THEN
  RAISE EXCEPTION 'Conflicting operator' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM rmg_private.guide_photo_reports_v1 WHERE photo_id=p_id AND dismissed_at IS NULL) THEN
  RAISE EXCEPTION 'Report resolved' USING ERRCODE='P0001';
 END IF;
 IF p_action='remove' THEN DELETE FROM rmg_private.guide_photos_v1 WHERE id=p_id;
 ELSE UPDATE rmg_private.guide_photo_reports_v1 SET dismissed_at=now() WHERE photo_id=p_id AND dismissed_at IS NULL;
 END IF;
 INSERT INTO rmg_private.guide_photo_decisions_v1(photo_id,moderator_id,decision) VALUES(p_id,actor,p_action);
 RETURN 'true'::jsonb;
END $$;
CREATE FUNCTION public.rmg_read_guide_photos_v1(p_jurisdiction text,p_source_id text,p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT rmg_private.read_guide_photos_v1($1,$2,$3) $$;
CREATE FUNCTION public.rmg_manage_guide_photo_v1(p_action text,p_jurisdiction text DEFAULT NULL,p_source_id text DEFAULT NULL,
 p_id uuid DEFAULT NULL,p_slot integer DEFAULT NULL,p_previous uuid DEFAULT NULL,p_webp bytea DEFAULT NULL,p_key text DEFAULT NULL,
 p_rights boolean DEFAULT false,p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT rmg_private.manage_guide_photo_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) $$;
REVOKE ALL ON FUNCTION rmg_private.guide_photo_claim_v1(text,text),rmg_private.read_guide_photos_v1(text,text,uuid),
 public.rmg_read_guide_photos_v1(text,text,uuid),rmg_private.manage_guide_photo_v1(text,text,text,uuid,integer,uuid,bytea,text,boolean,text),
 public.rmg_manage_guide_photo_v1(text,text,text,uuid,integer,uuid,bytea,text,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.read_guide_photos_v1(text,text,uuid),public.rmg_read_guide_photos_v1(text,text,uuid) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION rmg_private.manage_guide_photo_v1(text,text,text,uuid,integer,uuid,bytea,text,boolean,text),
 public.rmg_manage_guide_photo_v1(text,text,text,uuid,integer,uuid,bytea,text,boolean,text) TO authenticated;
NOTIFY pgrst,'reload schema';
