-- After the public rating breakdown. Ballots are private and belong to a review.
CREATE TABLE rmg_private.review_helpful_votes (
 review_id uuid NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
 voter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 PRIMARY KEY (review_id,voter_id)
);
CREATE INDEX review_helpful_votes_voter ON rmg_private.review_helpful_votes(voter_id);
ALTER TABLE rmg_private.review_helpful_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.review_helpful_votes FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION rmg_private.review_helpful_read_v1(p_jurisdiction text,p_source_id text,p_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE gid uuid; actor uuid := auth.uid(); result jsonb;
BEGIN
 IF cardinality(p_ids) IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 101 THEN
  RAISE EXCEPTION 'Invalid review list' USING ERRCODE='22023';
 END IF;
 gid:=rmg_private.rating_breakdown_target_v1(p_jurisdiction,p_source_id);
 SELECT coalesce(jsonb_agg(to_jsonb(item)),'[]'::jsonb) INTO result FROM (
  SELECT r.id,count(v.voter_id) AS count,coalesce(bool_or(v.voter_id=actor),false) AS voted,
   coalesce(r.author_id=actor,false) AS own
  FROM public.reviews r LEFT JOIN rmg_private.review_helpful_votes v ON v.review_id=r.id
  WHERE r.guide_id=gid AND r.id=ANY(p_ids) AND r.status='published' AND r.published_at IS NOT NULL
  GROUP BY r.id
 ) item;
 RETURN result;
END $$;

CREATE FUNCTION rmg_private.review_helpful_set_v1(p_jurisdiction text,p_source_id text,p_id uuid,p_helpful boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_actor(); gid uuid; author uuid;
BEGIN
 IF p_id IS NULL OR p_helpful IS NULL THEN RAISE EXCEPTION 'Invalid vote' USING ERRCODE='22023'; END IF;
 gid:=rmg_private.rating_breakdown_target_v1(p_jurisdiction,p_source_id);
 -- Serialize voting and moderation on this review. Retries request the desired state.
 SELECT author_id INTO author FROM public.reviews WHERE id=p_id AND guide_id=gid
  AND status='published' AND published_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF author=actor THEN RAISE EXCEPTION 'Own review' USING ERRCODE='42501'; END IF;
 IF p_helpful THEN
  INSERT INTO rmg_private.review_helpful_votes(review_id,voter_id) VALUES(p_id,actor) ON CONFLICT DO NOTHING;
 ELSE
  DELETE FROM rmg_private.review_helpful_votes WHERE review_id=p_id AND voter_id=actor;
 END IF;
 RETURN (rmg_private.review_helpful_read_v1(p_jurisdiction,p_source_id,ARRAY[p_id]))->0;
END $$;

CREATE FUNCTION public.rmg_review_helpful_read_v1(p_jurisdiction text,p_source_id text,p_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.review_helpful_read_v1($1,$2,$3)
$$;
CREATE FUNCTION public.rmg_review_helpful_set_v1(p_jurisdiction text,p_source_id text,p_id uuid,p_helpful boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.review_helpful_set_v1($1,$2,$3,$4)
$$;
REVOKE ALL ON FUNCTION rmg_private.review_helpful_read_v1(text,text,uuid[]),public.rmg_review_helpful_read_v1(text,text,uuid[]),
 rmg_private.review_helpful_set_v1(text,text,uuid,boolean),public.rmg_review_helpful_set_v1(text,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.review_helpful_read_v1(text,text,uuid[]),public.rmg_review_helpful_read_v1(text,text,uuid[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION rmg_private.review_helpful_set_v1(text,text,uuid,boolean),public.rmg_review_helpful_set_v1(text,text,uuid,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
