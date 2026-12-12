-- Apply transactionally after review-equipment-source-integrity-v1.sql.
-- Read the existing published projection at request time. Revisions retain
-- published_at and a takedown removes the original row from that projection.
CREATE INDEX reviews_dock_publication_v1 ON public.reviews(published_at DESC,id DESC)
 WHERE status='published' AND published_at IS NOT NULL;
-- Legacy reviews without a recorded origin resolve their unique mapping by guide.
CREATE INDEX dock_review_identity_by_guide_v1 ON rmg_private.guide_identity_map(guide_id);

-- Only this narrow source lookup needs private mapping access. Never expose a
-- database guide ID, a carrier label, a reviewer identity or a private mapping.
CREATE FUNCTION rmg_private.dock_review_source_v1(p_review_id uuid,p_guide_id uuid)
RETURNS TABLE(review_source text)
LANGUAGE sql STABLE SECURITY DEFINER ROWS 1 SET search_path='' AS $$
 SELECT CASE origin.jurisdiction
  WHEN 'OR' THEN origin.source_id
  WHEN 'WA' THEN COALESCE(
   (SELECT c.source_id||'@catalog:'||c.listing_sha256
    FROM rmg_private.wa_catalog_review_targets_v1 c
    WHERE c.source_id=origin.source_id AND c.review_identity=p_guide_id
      AND rmg_private.wa_catalog_review_target_v1(NULL,p_guide_id)=p_guide_id),
   (SELECT w.source_id||'@'||w.listing_sha256
    FROM rmg_private.wa_listed_review_identity_v1 w
    WHERE w.source_id=origin.source_id AND w.review_identity=p_guide_id
      AND rmg_private.wa_listed_review_target_v1(NULL,p_guide_id)=p_guide_id),
   CASE WHEN rmg_private.wa_review_target_v1(origin.source_id,p_guide_id)=p_guide_id
        THEN origin.source_id END)
 END
 FROM rmg_private.equipment_review_source_v1(p_review_id,p_guide_id) origin
 WHERE (SELECT enabled FROM rmg_private.launch_control WHERE singleton)
  AND EXISTS(SELECT 1 FROM public.public_angler_reviews r
             WHERE r.id=p_review_id AND r.guide_id=p_guide_id)
  AND (origin.jurisdiction='WA' OR EXISTS(
   SELECT 1 FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id=m.guide_id
   WHERE m.jurisdiction='OR' AND m.source_id=origin.source_id AND m.guide_id=p_guide_id
    AND g.listing_status='published'))
$$;
REVOKE ALL ON FUNCTION rmg_private.dock_review_source_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.dock_review_source_v1(uuid,uuid) TO anon;

-- Expose only the current publication gate, so a paused feed never reports zero.
CREATE FUNCTION rmg_private.dock_feed_open_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM rmg_private.launch_control WHERE singleton AND enabled)
$$;
REVOKE ALL ON FUNCTION rmg_private.dock_feed_open_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.dock_feed_open_v1() TO anon;

-- Count and page share one snapshot of the eligible reviews. Keep the home
-- preview on its indexed, limited path when it does not ask for a total.
CREATE FUNCTION public.rmg_dock_talk_reviews_v1(
 p_sources jsonb,p_limit integer,p_before_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL,
 p_include_total boolean DEFAULT false
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH eligible AS NOT MATERIALIZED (
  SELECT r.id,s.review_source,r.quality,r.body,r.published_at
  FROM public.public_angler_reviews r
  CROSS JOIN LATERAL rmg_private.dock_review_source_v1(r.id,r.guide_id) s
  WHERE r.published_at IS NOT NULL AND jsonb_typeof(p_sources)='object' AND octet_length(p_sources::text)<=131072
   AND p_limit BETWEEN 1 AND 51 AND p_sources ? s.review_source
   AND (p_before_at IS NULL)=(p_before_id IS NULL)
 ), page AS (
  SELECT * FROM eligible
  WHERE (published_at,id)<(COALESCE(p_before_at,'infinity'::timestamptz),
    COALESCE(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  ORDER BY published_at DESC,id DESC
  LIMIT GREATEST(0,LEAST(COALESCE(p_limit,0),51))
 )
 SELECT CASE WHEN rmg_private.dock_feed_open_v1() THEN jsonb_build_object(
  'items',COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.published_at DESC,p.id DESC) FROM page p),'[]'::jsonb),
  'total',CASE WHEN p_include_total THEN (SELECT count(*) FROM eligible) END
 ) END
$$;
REVOKE ALL ON FUNCTION public.rmg_dock_talk_reviews_v1(jsonb,integer,timestamptz,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_dock_talk_reviews_v1(jsonb,integer,timestamptz,uuid,boolean) TO anon;
