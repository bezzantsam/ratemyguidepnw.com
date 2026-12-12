-- Additive taxonomy follow-up. Apply in one transaction after review trip
-- discovery and the reviewed launch gear/booking offerings validator.
-- Match one known allowlist fragment per change. This preserves the installed
-- function bodies outside those fragments, including ACLs and validator OIDs.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_trip_responses(jsonb)',
   $prior$'Dungeness crab','Spot shrimp','Clamming','Other','Unknown'
    ],1,61)$prior$,
   $next$'Dungeness crab','Spot shrimp','Shrimping','Clamming','Other','Unknown'
    ],1,62)$next$),
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'crab-ring-fishing','clam-digging'],1,22)$prior$,
   $next$'crab-ring-fishing','clam-digging','dory-fishing'],1,23)$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$'Dungeness crab','Spot shrimp','Clamming'],0,8)$prior$,
   $next$'Dungeness crab','Spot shrimp','Shrimping','Clamming'],0,8)$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$'crab-ring-fishing','clam-digging'],0,22)$prior$,
   $next$'crab-ring-fishing','clam-digging','dory-fishing'],0,23)$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN
   RAISE EXCEPTION 'Missing previous taxonomy validator %',patch.signature;
  END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected taxonomy validator definition %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

INSERT INTO rmg_private.review_trip_species_v1(name) VALUES ('Shrimping');
NOTIFY pgrst,'reload schema';
