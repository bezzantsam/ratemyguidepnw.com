-- Apply after wa-listed-claims-v1. The existing Oregon batch and all writers are unchanged.
CREATE FUNCTION public.rmg_guide_offerings_public_wa_batch_v1(
 p_listings jsonb,p_after text,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF jsonb_typeof(p_listings) IS DISTINCT FROM 'array' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR (p_after IS NOT NULL AND p_after !~ '^wa-[0-9]{3,9}$') THEN
  RAISE EXCEPTION 'Invalid Washington pagination' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_listings)>512 OR octet_length(p_listings::text)>65536 THEN
  RAISE EXCEPTION 'Washington catalog page is oversized' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM rmg_private.guide_offerings_control_v1 WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT 1 FROM rmg_private.claim_control_v1 WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND enabled) THEN
  RETURN '{"items":[],"nextCursor":null}'::jsonb;
 END IF;

 WITH requested AS (
  SELECT DISTINCT value->>'sourceId' AS source_id,value->>'listingSha256' AS version
  FROM jsonb_array_elements(p_listings)
  WHERE value->>'sourceId' ~ '^wa-[0-9]{3,9}$' AND value->>'listingSha256' ~ '^[0-9a-f]{64}$'
 ), page AS (
  SELECT a.source_id,jsonb_build_object('jurisdiction','WA','sourceId',a.source_id,
   'publishedVersion',a.version,'attribution','captain_declared')||p.payload AS profile
  FROM requested r
  JOIN rmg_private.guide_offerings_publications_v1 a ON a.source_id=r.source_id
  JOIN rmg_private.guide_offerings_proposals_v1 p ON p.id=a.proposal_id AND p.guide_id=a.guide_id
   AND p.source_id=a.source_id AND p.status='approved' AND p.published_version=a.version
  WHERE (p_after IS NULL OR a.source_id>p_after)
   AND EXISTS(SELECT 1 FROM rmg_private.wa_listed_claim_binding_v1(r.source_id||'@claim:'||r.version,a.guide_id) b
    WHERE b.claim_id=p.claim_id)
  ORDER BY a.source_id LIMIT p_limit+1
 ), numbered AS (
  SELECT page.*,row_number() OVER(ORDER BY source_id) AS row_no FROM page
 )
 SELECT jsonb_build_object('items',COALESCE(jsonb_agg(profile ORDER BY source_id) FILTER(WHERE row_no<=p_limit),'[]'),
  'nextCursor',CASE WHEN count(*)>p_limit THEN max(source_id) FILTER(WHERE row_no=p_limit) ELSE NULL END)
 INTO result FROM numbered;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.rmg_guide_offerings_public_wa_batch_v1(jsonb,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_guide_offerings_public_wa_batch_v1(jsonb,text,integer) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
