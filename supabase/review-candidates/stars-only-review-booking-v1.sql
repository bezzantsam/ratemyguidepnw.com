-- Apply after richer-review-ratings-v1.sql and before the stars-only web form.
-- The existing nullable booking value remains unanswered in both summaries and moderation.
CREATE OR REPLACE FUNCTION rmg_private.submit_review_v3(
 p_jurisdiction text,p_source_id text,p_quality smallint,p_intensity smallint,p_rebook boolean,
 p_body text,p_firsthand boolean,p_relationship text,p_trip_responses jsonb,p_trip_month text,p_ratings jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt jsonb;
BEGIN
 IF NOT rmg_private.valid_review_ratings_v1(p_ratings,false) THEN
  RAISE EXCEPTION 'Invalid review ratings' USING ERRCODE='22023';
 END IF;
 receipt:=rmg_private.submit_review_v2(p_jurisdiction,p_source_id,p_quality,p_intensity,p_rebook,
  p_body,p_firsthand,p_relationship,p_trip_responses,p_trip_month);
 UPDATE public.reviews SET
  communication=(p_ratings->>'communication')::numeric::smallint,
  professionalism=(p_ratings->>'professionalism')::numeric::smallint,
  safety=(p_ratings->>'safety')::numeric::smallint,
  equipment=(p_ratings->>'equipment')::numeric::smallint,
  knowledge=(p_ratings->>'knowledge')::numeric::smallint,
  effort=(p_ratings->>'effort')::numeric::smallint,
  value_rating=(p_ratings->>'value')::numeric::smallint
 WHERE id=(receipt->>'id')::uuid;
 RETURN receipt;
END $$;
