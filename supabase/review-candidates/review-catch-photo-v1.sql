-- Apply in one transaction after the versioned Oregon/Washington review readers.
-- Only the digest of the dedicated photo processor key is provisioned separately.
CREATE TABLE rmg_private.catch_photo_processor (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32)
);
ALTER TABLE rmg_private.catch_photo_processor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.catch_photo_processor FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE rmg_private.review_catch_photos (
 review_id uuid PRIMARY KEY REFERENCES public.reviews(id) ON DELETE CASCADE,
 photo_id uuid NOT NULL DEFAULT gen_random_uuid(),
 webp bytea NOT NULL CHECK(octet_length(webp) BETWEEN 16 AND 196608
   AND substring(webp FROM 1 FOR 4)='RIFF'::bytea AND substring(webp FROM 9 FOR 4)='WEBP'::bytea)
);
ALTER TABLE rmg_private.review_catch_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.review_catch_photos FROM PUBLIC,anon,authenticated,service_role;
-- The invoker view below needs only the two opaque IDs. Bytes are RPC-only.
GRANT SELECT(review_id,photo_id) ON rmg_private.review_catch_photos TO anon,authenticated;
CREATE POLICY catch_photo_public_ids ON rmg_private.review_catch_photos FOR SELECT TO anon,authenticated
 USING (EXISTS(SELECT 1 FROM public.reviews r WHERE r.id=review_id AND r.status='published' AND r.published_at IS NOT NULL));

-- Keep this optional projection independent of additions to the review view.
CREATE VIEW public.rmg_public_review_catch_photo_ids_v1 WITH (security_invoker=true) AS
 SELECT p.review_id,p.photo_id FROM rmg_private.review_catch_photos p;
REVOKE ALL ON public.rmg_public_review_catch_photo_ids_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rmg_public_review_catch_photo_ids_v1 TO anon,authenticated;

CREATE FUNCTION rmg_private.public_catch_photo_v1(p_jurisdiction text,p_source_id text,p_review_id uuid,p_photo_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE gid uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rmg_private.launch_control WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT 1 FROM rmg_private.catch_photo_processor WHERE singleton) THEN RETURN NULL; END IF;
 gid:=rmg_private.review_read_target_v1(p_jurisdiction,p_source_id);
 IF p_jurisdiction='WA' AND strpos(p_source_id,'@')=0 AND
  gid IS DISTINCT FROM rmg_private.wa_review_target_v1(p_source_id,NULL) THEN RETURN NULL; END IF;
 RETURN (SELECT encode(p.webp,'base64') FROM rmg_private.review_catch_photos p
  JOIN public.reviews r ON r.id=p.review_id
  WHERE p.review_id=p_review_id AND p.photo_id=p_photo_id AND r.guide_id=gid
   AND r.status='published' AND r.published_at IS NOT NULL);
END $$;

CREATE FUNCTION rmg_private.set_catch_photo_v1(p_jurisdiction text,p_source_id text,p_review_id uuid,
 p_previous uuid,p_webp bytea,p_processor_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_actor(); gid uuid; previous_id uuid; next_id uuid;
BEGIN
 IF p_webp IS NOT NULL AND (
  p_processor_key IS NULL OR length(p_processor_key)<>64 OR
  NOT EXISTS(SELECT 1 FROM rmg_private.catch_photo_processor
   WHERE key_digest=sha256(convert_to(p_processor_key,'UTF8')))
 ) THEN RAISE EXCEPTION 'Photo processing required' USING ERRCODE='42501'; END IF;
 PERFORM rmg_private.lock_launch_for_write_v1();
 gid:=rmg_private.review_target_for_write_v1(p_jurisdiction,p_source_id);
 PERFORM 1 FROM public.guides WHERE id=gid FOR UPDATE;
 PERFORM 1 FROM public.reviews r WHERE r.id=p_review_id AND r.guide_id=gid AND r.author_id=actor
  AND r.status='published' AND r.published_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF p_webp IS NOT NULL AND EXISTS(SELECT 1 FROM public.guide_claims
  WHERE guide_id=gid AND claimant_id=actor AND status='approved')
 THEN RAISE EXCEPTION 'Author unavailable' USING ERRCODE='42501'; END IF;
 SELECT photo_id INTO previous_id FROM rmg_private.review_catch_photos WHERE review_id=p_review_id;
 IF previous_id IS DISTINCT FROM p_previous THEN
  RAISE EXCEPTION 'Photo changed' USING ERRCODE='P0001';
 END IF;
 IF p_webp IS NULL THEN
  DELETE FROM rmg_private.review_catch_photos WHERE review_id=p_review_id;
 ELSE
  INSERT INTO rmg_private.review_catch_photos(review_id,webp) VALUES(p_review_id,p_webp)
  ON CONFLICT(review_id) DO UPDATE SET webp=excluded.webp,photo_id=excluded.photo_id RETURNING photo_id INTO next_id;
 END IF;
 RETURN jsonb_build_object('photoId',next_id);
END $$;

-- Clearing a publication (including operator removal) also discards its derivative.
CREATE FUNCTION rmg_private.discard_unpublished_catch_photo_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 DELETE FROM rmg_private.review_catch_photos WHERE review_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER discard_unpublished_catch_photo AFTER UPDATE OF status,published_at ON public.reviews
 FOR EACH ROW WHEN (NEW.status<>'published' OR NEW.published_at IS NULL)
 EXECUTE FUNCTION rmg_private.discard_unpublished_catch_photo_v1();

CREATE FUNCTION public.rmg_public_catch_photo_v1(p_jurisdiction text,p_source_id text,p_review_id uuid,p_photo_id uuid)
RETURNS text LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.public_catch_photo_v1($1,$2,$3,$4)
$$;
CREATE FUNCTION public.rmg_set_catch_photo_v1(p_jurisdiction text,p_source_id text,p_review_id uuid,
 p_previous uuid,p_webp bytea,p_processor_key text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.set_catch_photo_v1($1,$2,$3,$4,$5,$6)
$$;
REVOKE ALL ON FUNCTION public.rmg_public_catch_photo_v1(text,text,uuid,uuid),
 rmg_private.public_catch_photo_v1(text,text,uuid,uuid),public.rmg_set_catch_photo_v1(text,text,uuid,uuid,bytea,text),
 rmg_private.set_catch_photo_v1(text,text,uuid,uuid,bytea,text),rmg_private.discard_unpublished_catch_photo_v1()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_public_catch_photo_v1(text,text,uuid,uuid),rmg_private.public_catch_photo_v1(text,text,uuid,uuid)
 TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_set_catch_photo_v1(text,text,uuid,uuid,bytea,text),rmg_private.set_catch_photo_v1(text,text,uuid,uuid,bytea,text)
 TO authenticated;
NOTIFY pgrst,'reload schema';
