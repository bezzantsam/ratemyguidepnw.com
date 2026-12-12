-- Forward-only upgrade for the recorded pre-sonar discovery installer.
-- Run transactionally before the captain discovery installer, with discovery closed.
-- For a new database, the current review-trip-discovery-v1.sql already has this body.
DO $$
BEGIN
 IF to_regprocedure('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Expected the existing review discovery function';
 END IF;
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'Close review discovery before replacing the public evidence projection';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rmg_public_trip_evidence_v1(
 p_jurisdiction text,p_after_cursor text,p_limit integer,p_wa_sources jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE source_pattern text; cursor_source text; cursor_key text; result jsonb;
BEGIN
 source_pattern:=CASE p_jurisdiction WHEN 'OR' THEN 'OG[.][0-9]{7}([.][A-Z0-9&]+)?'
  WHEN 'WA' THEN 'wa-[0-9]{3,9}' END;
 IF source_pattern IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR (p_after_cursor IS NOT NULL AND (length(p_after_cursor)>165 OR
   p_after_cursor !~ ('^'||source_pattern||'~[0-9a-f]{64}$')))
  OR jsonb_typeof(p_wa_sources) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid evidence page' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_wa_sources)>256 OR octet_length(p_wa_sources::text)>24000
  OR (p_jurisdiction='OR' AND p_wa_sources<>'[]'::jsonb)
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_wa_sources) item
    WHERE jsonb_typeof(item)<>'string' OR item#>>'{}' !~ '^wa-[0-9]{3,9}@(catalog:)?[0-9a-f]{64}$') THEN
  RAISE EXCEPTION 'Invalid Washington versions' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM rmg_private.launch_control WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled) THEN
  RETURN jsonb_build_object('items','[]'::jsonb,'nextCursor',NULL);
 END IF;
 cursor_source:=split_part(coalesce(p_after_cursor,''),'~',1);
 cursor_key:=split_part(coalesce(p_after_cursor,''),'~',2);

 WITH current_sources AS MATERIALIZED (
  SELECT m.source_id,m.guide_id
  FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id=m.guide_id AND g.listing_status='published'
  WHERE p_jurisdiction='OR' AND m.jurisdiction='OR' AND m.source_id~('^'||source_pattern||'$')
   AND length(m.source_id)<=100 AND m.source_id COLLATE pg_catalog."C">=cursor_source COLLATE pg_catalog."C"
  UNION
  SELECT split_part(input.version,'@',1),
   CASE WHEN position('@catalog:' IN input.version)>0
    THEN rmg_private.wa_catalog_review_target_v1(input.version,NULL)
    ELSE rmg_private.wa_listed_review_target_v1(input.version,NULL) END
  FROM jsonb_array_elements_text(p_wa_sources) AS input(version)
  WHERE p_jurisdiction='WA'
   AND split_part(input.version,'@',1) COLLATE pg_catalog."C">=cursor_source COLLATE pg_catalog."C"
 ), observations AS (
  SELECT DISTINCT s.source_id, jsonb_build_object('jurisdiction',coalesce(place.state,p_jurisdiction),
   'species',species.names,'waterwayId',place.id,
   'waters',CASE WHEN place.is_named_water THEN jsonb_build_array(place.name) ELSE '[]'::jsonb END,
   'areas',CASE WHEN place.is_named_water=false THEN jsonb_build_array(place.name) ELSE '[]'::jsonb END,
   'methodIds',coalesce((SELECT jsonb_agg(value ORDER BY value COLLATE pg_catalog."C")
    FROM jsonb_array_elements_text(r.trip_features->'methodIds')),'[]'::jsonb),
   'gearIds',coalesce((SELECT jsonb_agg(value ORDER BY value COLLATE pg_catalog."C") FROM (
    SELECT value FROM jsonb_array_elements_text(r.trip_features->'gearIds')
    UNION
    SELECT 'forward-facing-sonar' WHERE r.trip_responses#>>'{answers,forward_sonar,state}'='answered'
     AND r.trip_responses#>>'{answers,forward_sonar,value}' IN ('used','unused')
   ) gear),'[]'::jsonb),
   'months',CASE WHEN r.trip_features ? 'fishedMonth' THEN jsonb_build_array((r.trip_features->>'fishedMonth')::integer)
    WHEN r.trip_month IS NOT NULL THEN jsonb_build_array(extract(month FROM r.trip_month)::integer) ELSE '[]'::jsonb END,
   'ports',ports.items) AS trip
  FROM current_sources s JOIN public.reviews r ON r.guide_id=s.guide_id
   AND r.status='published' AND r.published_at IS NOT NULL
  LEFT JOIN rmg_private.review_trip_places_v1 place ON place.id=r.trip_waterway_id AND place.active
  CROSS JOIN LATERAL (
   SELECT coalesce(jsonb_agg(allowed.name ORDER BY allowed.name COLLATE pg_catalog."C"),'[]'::jsonb) AS names
   FROM rmg_private.review_trip_species_v1 allowed
   WHERE r.trip_responses#>>'{answers,target_species,state}'='answered'
    AND CASE jsonb_typeof(r.trip_responses#>'{answers,target_species,value}')
      WHEN 'array' THEN (r.trip_responses#>'{answers,target_species,value}') ? allowed.name
      WHEN 'string' THEN allowed.name=CASE r.trip_responses#>>'{answers,target_species,value}'
       WHEN 'chinook' THEN 'Chinook Salmon' WHEN 'coho' THEN 'Coho Salmon' WHEN 'steelhead' THEN 'Steelhead' END
      ELSE false
     END
  ) species
  CROSS JOIN LATERAL (
   SELECT coalesce(jsonb_agg(jsonb_build_object('state',state,'name',name)
    ORDER BY state COLLATE pg_catalog."C",name COLLATE pg_catalog."C"),'[]'::jsonb) AS items
   FROM (
    SELECT DISTINCT allowed.state,allowed.name
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.trip_features->'ports')='array'
      THEN r.trip_features->'ports' ELSE '[]'::jsonb END) entry
    JOIN rmg_private.review_trip_ports_v1 allowed ON allowed.state=entry->>'state'
     AND allowed.match_name=lower(entry->>'name')
   ) matched
  ) ports
  WHERE place.id IS NOT NULL OR species.names<>'[]'::jsonb OR ports.items<>'[]'::jsonb OR r.trip_month IS NOT NULL
   OR r.trip_features ?| ARRAY['methodIds','gearIds','fishedMonth']
   OR (r.trip_responses#>>'{answers,forward_sonar,state}'='answered'
    AND r.trip_responses#>>'{answers,forward_sonar,value}' IN ('used','unused'))
 ), keyed AS (
  SELECT source_id,trip,encode(sha256(convert_to(trip::text,'UTF8')),'hex') AS trip_key FROM observations
 ), page AS MATERIALIZED (
  SELECT * FROM keyed
  WHERE (source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C")>
   (cursor_source COLLATE pg_catalog."C",cursor_key COLLATE pg_catalog."C")
  ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C" LIMIT p_limit+1
 ), visible AS (
  SELECT * FROM page ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C" LIMIT p_limit
 )
 SELECT jsonb_build_object('items',coalesce((
   SELECT jsonb_agg(jsonb_build_object('sourceJurisdiction',p_jurisdiction,'sourceId',source_id,'trip',trip)
    ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C") FROM visible),'[]'::jsonb),
  'nextCursor',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (
   SELECT source_id||'~'||trip_key FROM visible ORDER BY source_id COLLATE pg_catalog."C" DESC,
    trip_key COLLATE pg_catalog."C" DESC LIMIT 1) ELSE NULL END)
 INTO result;
 RETURN result;
END $$;
NOTIFY pgrst,'reload schema';
