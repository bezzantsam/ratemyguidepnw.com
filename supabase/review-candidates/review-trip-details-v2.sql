-- Apply after richer-review-survey-v1.sql and the active review writers.
-- The existing reviews and revisions CHECK constraints retain their validator OID.
CREATE OR REPLACE FUNCTION rmg_private.valid_trip_responses(doc jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE extended constant text[]:=ARRAY['boat_cover','boat_heat','boat_seating','boat_comfort','forward_sonar','forward_sonar_skill','forward_sonar_explanation'];
 item record; answer jsonb; val jsonb; value_text text;
BEGIN
 IF doc IS NULL THEN RETURN true; END IF;
 IF jsonb_typeof(doc) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF coalesce(doc->'version','null'::jsonb) NOT IN ('1'::jsonb,'2'::jsonb) OR jsonb_typeof(doc->'answers') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_object_keys(doc) k WHERE k NOT IN ('version','answers')) THEN RETURN false; END IF;
 FOR item IN SELECT key,value FROM jsonb_each(doc->'answers') LOOP
  answer:=item.value;
  IF item.key IN ('forward_sonar_skill','forward_sonar_explanation') AND doc#>>'{answers,forward_sonar,value}' IS DISTINCT FROM 'used' THEN RETURN false; END IF;
  IF item.key=ANY(extended) AND doc->'version'<>'2'::jsonb THEN RETURN false; END IF;
  IF (item.key<>ALL(extended) AND item.key NOT IN ('target_species','setting','teaching_requested','teaching_experience','children_present','guide_patience','effort','attentiveness','organization','kindness','fishiness','cleanliness','agreed_duration_minutes','actual_duration_minutes','fish_landed','duration_change_reason','response_slow_catch','dog_present','dog_previously_disclosed','conversation_preference','respect_for_boundaries')) OR jsonb_typeof(answer) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(answer) k WHERE k NOT IN ('state','value')) THEN RETURN false; END IF;
  IF answer->>'state'='not_applicable' THEN IF answer ? 'value' THEN RETURN false; END IF; CONTINUE; END IF;
  IF answer->>'state' IS DISTINCT FROM 'answered' OR NOT (answer ? 'value') THEN RETURN false; END IF;
  val:=answer->'value'; value_text:=val #>> '{}';
  IF item.key IN ('boat_cover','boat_heat','teaching_requested','children_present','dog_present','dog_previously_disclosed') THEN
   IF jsonb_typeof(val)<>'boolean' THEN RETURN false; END IF;
  ELSIF item.key IN ('boat_seating','boat_comfort','forward_sonar_skill','forward_sonar_explanation','teaching_experience','guide_patience','effort','attentiveness','organization','kindness','fishiness','cleanliness','response_slow_catch','respect_for_boundaries') THEN
   IF jsonb_typeof(val)<>'number' OR value_text !~ '^[1-5]$' THEN RETURN false; END IF;
  ELSIF item.key IN ('agreed_duration_minutes','actual_duration_minutes') THEN
   IF jsonb_typeof(val)<>'number' OR value_text !~ '^(0|[1-9][0-9]{0,3})$' THEN RETURN false; END IF;
   IF value_text::integer>1440 THEN RETURN false; END IF;
  ELSIF item.key='fish_landed' THEN
   IF jsonb_typeof(val)<>'number' OR value_text !~ '^(0|[1-9][0-9]{0,9})$' THEN RETURN false; END IF;
   IF value_text::bigint>2147483647 THEN RETURN false; END IF;
  ELSIF item.key='target_species' THEN
   IF jsonb_typeof(val)='array' AND doc->'version'='2'::jsonb THEN
    IF NOT rmg_private.offering_choices_v1(val,ARRAY[
    'Salmon','Chinook Salmon','Coho Salmon','Sockeye Salmon','Pink Salmon','Chum Salmon','Steelhead','Trout',
    'Rainbow trout','Redband trout','Cutthroat trout','Sea-run cutthroat','Brown trout','Brook trout','Lake trout','Bull trout',
    'Kokanee','Whitefish','Burbot','American shad','Sturgeon','White sturgeon','Walleye','Panfish',
    'Perch','Yellow perch','Crappie','Bluegill','Catfish','Channel catfish','Carp','Bass',
    'Smallmouth bass','Largemouth bass','Spotted bass','Striped bass','Hybrid striped bass','Tiger muskie','Tuna','Albacore tuna',
    'Halibut','Sablefish (black cod)','Rockfish','Lingcod','Cabezon','Greenling','Kelp greenling','Pacific cod',
    'Flatfish','Flounder','Starry flounder','Sole','Surfperch','Redtail surfperch','Squid','Crabbing',
    'Dungeness crab','Spot shrimp','Clamming','Other','Unknown'
    ],1,61) OR (val ? 'Unknown' AND jsonb_array_length(val)>1) THEN RETURN false; END IF;
   ELSIF jsonb_typeof(val)<>'string' OR value_text NOT IN ('chinook','coho','steelhead','other','unknown') THEN
    RETURN false;
   END IF;
  ELSIF item.key='forward_sonar' THEN
   IF jsonb_typeof(val)<>'string' OR value_text NOT IN ('used','unused','absent','unknown') THEN RETURN false; END IF;
  ELSIF item.key='setting' THEN
   IF jsonb_typeof(val)<>'string' OR value_text NOT IN ('river','ocean','estuary','other','unknown') THEN RETURN false; END IF;
  ELSIF item.key='duration_change_reason' THEN
   IF jsonb_typeof(val)<>'string' OR value_text NOT IN ('weather','safety','customer_request','guide_decision','other','unknown') THEN RETURN false; END IF;
  ELSIF item.key='conversation_preference' THEN
   IF jsonb_typeof(val)<>'string' OR value_text NOT IN ('talkative','quiet','no_preference') THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN true;
END $$;

-- The revision RPC has already locked its parent review. A legacy editor may
-- write its known answers while retaining species lists and v2-only answers.
-- A v2 editor sends a complete document, including an empty one to clear all.
CREATE FUNCTION rmg_private.retain_trip_details_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE prior jsonb; incoming jsonb; retained jsonb;
 extended constant text[]:=ARRAY['boat_cover','boat_heat','boat_seating','boat_comfort','forward_sonar','forward_sonar_skill','forward_sonar_explanation'];
BEGIN
 IF NEW.trip_responses->'version'='2'::jsonb THEN RETURN NEW; END IF;
 incoming:=coalesce(NEW.trip_responses->'answers','{}'::jsonb);
 SELECT trip_responses INTO prior FROM public.reviews WHERE id=NEW.review_id;
 IF prior->'version'='2'::jsonb THEN
  SELECT jsonb_object_agg(key,value) INTO retained FROM jsonb_each(prior->'answers')
  WHERE (key=ANY(extended) AND NOT incoming ? key)
     OR (key='target_species' AND jsonb_typeof(value->'value')='array'
         AND jsonb_typeof(incoming#>'{target_species,value}') IS DISTINCT FROM 'array');
 END IF;
 -- The older highlight-retention RPC can rebuild the envelope with version 1.
 IF retained IS NOT NULL OR incoming ?| extended OR jsonb_typeof(incoming#>'{target_species,value}')='array' THEN
  NEW.trip_responses:=jsonb_build_object('version',2,'answers',incoming||coalesce(retained,'{}'::jsonb));
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rmg_private.retain_trip_details_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER retain_trip_details_v2 BEFORE INSERT ON rmg_private.review_revisions
 FOR EACH ROW EXECUTE FUNCTION rmg_private.retain_trip_details_v2();
