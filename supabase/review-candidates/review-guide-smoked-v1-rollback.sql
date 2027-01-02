-- Undoes review-guide-smoked-v1.sql. Run in one transaction, after turning RMG_GUIDE_SMOKED_QUESTION_ENABLED off
-- and redeploying. It refuses to run while any review or edit holds the answer, because those rows would then
-- fail their own check the next time they change. With the switch off, leaving the migration in place is harmless.
LOCK TABLE public.reviews,rmg_private.review_revisions IN SHARE ROW EXCLUSIVE MODE;
DO $migration$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 IF EXISTS(SELECT 1 FROM public.reviews WHERE trip_responses->'answers' ? 'guide_smoked')
  OR EXISTS(SELECT 1 FROM rmg_private.review_revisions WHERE trip_responses->'answers' ? 'guide_smoked') THEN
  RAISE EXCEPTION 'Saved reviews hold a guide-smoked answer; keep the migration and leave the question switched off';
 END IF;
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$catch_fields constant text[]:=ARRAY['catch_iced','catch_care','guide_smoked'];$old$,
   $new$catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$IF item.key IN ('catch_care','guide_smoked') OR answer ? 'value' THEN$old$,
   $new$IF item.key='catch_care' OR answer ? 'value' THEN$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$ELSIF item.key IN ('catch_iced','guide_smoked') THEN$old$,
   $new$ELSIF item.key='catch_iced' THEN$new$),
  ('rmg_private.retain_trip_details_v2()',
   $old$catch_fields constant text[]:=ARRAY['catch_iced','catch_care','guide_smoked'];$old$,
   $new$catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];$new$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing guide-smoked dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected guide-smoked dependency definition %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $migration$;
