-- NOT APPLIED. Apply in one transaction after review-catch-care-v3.
-- Lets a version 3 trip survey hold the optional answer to "Did the guide smoke during your trip?"
-- (yes, no or unsure). Changes two function bodies only: no table, grant, row or earlier answer changes.
-- The website keeps the question hidden until RMG_GUIDE_SMOKED_QUESTION_ENABLED is 'true', so apply this first.
-- Undo with review-guide-smoked-v1-rollback.sql.
DO $migration$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];$old$,
   $new$catch_fields constant text[]:=ARRAY['catch_iced','catch_care','guide_smoked'];$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$IF item.key='catch_care' OR answer ? 'value' THEN$old$,
   $new$IF item.key IN ('catch_care','guide_smoked') OR answer ? 'value' THEN$new$),
  ('rmg_private.valid_trip_responses(jsonb)',
   $old$ELSIF item.key='catch_iced' THEN$old$,
   $new$ELSIF item.key IN ('catch_iced','guide_smoked') THEN$new$),
  ('rmg_private.retain_trip_details_v2()',
   $old$catch_fields constant text[]:=ARRAY['catch_iced','catch_care'];$old$,
   $new$catch_fields constant text[]:=ARRAY['catch_iced','catch_care','guide_smoked'];$new$)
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
