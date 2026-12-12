-- Apply in one transaction after review-trip-details-v2 and optional-review-narrative.
-- Preserve installed validators/writers, including later species catalogs and privileges.
DO $migration$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$ item record; answer jsonb;$old$,
   $new$ catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];
 item record; answer jsonb;$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$NOT IN ('1'::jsonb,'2'::jsonb)$old$,
   $new$NOT IN ('1'::jsonb,'2'::jsonb,'3'::jsonb)$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$IF item.key=ANY(extended) AND doc->'version'<>'2'::jsonb THEN RETURN false; END IF;$old$,
   $new$IF (item.key=ANY(extended) AND doc->'version'='1'::jsonb)
    OR (item.key=ANY(catch_fields) AND doc->'version'<>'3'::jsonb) THEN RETURN false; END IF;$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$item.key<>ALL(extended) AND item.key NOT IN$old$,
   $new$item.key<>ALL(extended) AND item.key<>ALL(catch_fields) AND item.key NOT IN$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$IF answer ? 'value' THEN RETURN false; END IF; CONTINUE;$old$,
   $new$IF item.key='catch_care' OR answer ? 'value' THEN RETURN false; END IF; CONTINUE;$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$ELSIF item.key IN ('boat_seating'$old$,
   $new$ELSIF item.key='catch_iced' THEN
   IF jsonb_typeof(val)<>'string' OR value_text NOT IN ('yes','no','unsure') THEN RETURN false; END IF;
  ELSIF item.key IN ('catch_care','boat_seating'$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$jsonb_typeof(val)='array' AND doc->'version'='2'::jsonb$old$,
   $new$jsonb_typeof(val)='array' AND doc->'version'<>'1'::jsonb$new$),
  ('rmg_private.submit_revision(uuid,smallint,smallint,boolean,text,boolean,text,jsonb)',
   $old$p_trip_responses:=jsonb_build_object('version',1,$old$,
   $new$p_trip_responses:=jsonb_build_object('version',CASE WHEN p_trip_responses->'version'='3'::jsonb THEN 3 ELSE 1 END,$new$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing catch-care dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected catch-care dependency definition %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $migration$;

-- The existing revision writer has locked the parent review. Older clients can
-- still edit the fields they know. A v3 document is complete, even when empty.
CREATE OR REPLACE FUNCTION rmg_private.retain_trip_details_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE prior jsonb; incoming jsonb; retained jsonb;
 incoming_version jsonb:=coalesce(NEW.trip_responses->'version','1'::jsonb);
 extended constant text[]:=ARRAY['boat_cover','boat_heat','boat_seating','boat_comfort','forward_sonar','forward_sonar_skill','forward_sonar_explanation'];
 catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];
BEGIN
 IF incoming_version='3'::jsonb THEN RETURN NEW; END IF;
 incoming:=coalesce(NEW.trip_responses->'answers','{}'::jsonb);
 SELECT trip_responses INTO prior FROM public.reviews WHERE id=NEW.review_id;
 IF prior->'version' IN ('2'::jsonb,'3'::jsonb) THEN
  SELECT jsonb_object_agg(key,value) INTO retained FROM jsonb_each(prior->'answers')
  WHERE (key=ANY(catch_fields) AND NOT incoming ? key)
     OR (incoming_version='1'::jsonb AND (
       (key=ANY(extended) AND NOT incoming ? key)
       OR (key='target_species' AND jsonb_typeof(value->'value')='array'
           AND jsonb_typeof(incoming#>'{target_species,value}') IS DISTINCT FROM 'array')
     ));
 END IF;
 IF coalesce(retained,'{}'::jsonb) ?| catch_fields THEN
  NEW.trip_responses:=jsonb_build_object('version',3,'answers',incoming||retained);
 ELSIF retained IS NOT NULL OR incoming ?| extended OR jsonb_typeof(incoming#>'{target_species,value}')='array' THEN
  NEW.trip_responses:=jsonb_build_object('version',2,'answers',incoming||coalesce(retained,'{}'::jsonb));
 END IF;
 RETURN NEW;
END $$;
