-- Apply after the WA review catalog and public survey v3. All review rows are
-- read as the caller through the same published view as the public profile.
CREATE FUNCTION rmg_private.rating_breakdown_target_v1(p_jurisdiction text,p_source_id text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE gid uuid;
BEGIN
 -- The shared read resolver accepts an unversioned mapped guide. For the
 -- prospective WA pilot, require its exact enabled identity as well.
 IF p_jurisdiction='WA' AND strpos(p_source_id,'@')=0 THEN
  gid:=rmg_private.wa_review_target_v1(p_source_id,NULL);
  IF gid IS NULL THEN RAISE EXCEPTION 'Unavailable review target' USING ERRCODE='P5030'; END IF;
  RETURN gid;
 END IF;
 RETURN rmg_private.review_read_target_v1(p_jurisdiction,p_source_id);
END $$;

CREATE FUNCTION public.rmg_public_rating_breakdown_v1(p_jurisdiction text,p_source_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 gid uuid:=rmg_private.rating_breakdown_target_v1(p_jurisdiction,p_source_id);
 result jsonb;
BEGIN
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(category) ORDER BY category.key),'[]'::jsonb))
 INTO result
 FROM (
  SELECT scores.key,round(avg(scores.score),2) AS average,count(*) AS count
  FROM public.public_angler_reviews r
  CROSS JOIN LATERAL (
   SELECT columns.key,columns.score FROM (VALUES
    ('quality',r.quality),('intensity',r.intensity),('communication',r.communication),
    ('professionalism',r.professionalism),('safety',r.safety),('equipment',r.equipment),
    ('knowledge',r.knowledge),('effort',r.effort),('value',r.value_rating)
   ) AS columns(key,score)
   UNION ALL
   SELECT a.key,CASE WHEN (a.answer->'value') IN ('1'::jsonb,'2','3','4','5')
     THEN (a.answer->'value')::smallint END
   FROM jsonb_each(CASE WHEN jsonb_typeof(r.trip_responses->'answers')='object'
    THEN r.trip_responses->'answers' ELSE '{}'::jsonb END) AS a(key,answer)
   WHERE r.trip_responses->'version' IN ('1'::jsonb,'2','3')
    AND a.answer=jsonb_build_object('state','answered','value',a.answer->'value')
    AND (a.key IN ('kindness','organization','fishiness','teaching_experience','guide_patience',
      'attentiveness','cleanliness','response_slow_catch','respect_for_boundaries')
     OR (a.key='effort' AND r.effort IS NULL)
     OR (a.key IN ('boat_seating','boat_comfort') AND r.trip_responses->'version' IN ('2'::jsonb,'3'))
     OR (a.key IN ('forward_sonar_skill','forward_sonar_explanation') AND r.trip_responses->'version' IN ('2'::jsonb,'3')
      AND r.trip_responses#>'{answers,forward_sonar}'='{"state":"answered","value":"used"}'::jsonb)
     OR (a.key='catch_care' AND r.trip_responses->'version'='3'::jsonb))
  ) AS scores
  WHERE r.guide_id=gid AND scores.score BETWEEN 1 AND 5
  GROUP BY scores.key
 ) AS category;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION rmg_private.rating_breakdown_target_v1(text,text),
 public.rmg_public_rating_breakdown_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.rating_breakdown_target_v1(text,text),
 public.rmg_public_rating_breakdown_v1(text,text) TO anon,authenticated;

NOTIFY pgrst,'reload schema';
