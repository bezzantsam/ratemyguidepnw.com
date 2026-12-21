-- Apply in a transaction after the WA batch and the equipment owner installer.
-- The owner installer already patches the early-batch install order.
DO $$
DECLARE
 target regprocedure:=to_regprocedure('public.rmg_guide_offerings_public_wa_batch_v1(jsonb,text,integer)');
 -- Hash the stored SQL body, which is independent of the function deparser.
 body_sha256 text;
 raw_sha256 constant text:='1da7f91913bbc0c04741885b4938506106067eb3c3c950616804a7dea0bf34a7';
 effective_sha256 constant text:='a5bfc3a7c35a6aaad60c447694825504d3e56bdaa997fb2c844f198bac22a64a';
 raw_payload text:=$raw$'attribution','captain_declared')||p.payload$raw$;
 effective_payload text:=$effective$'attribution','captain_declared')||rmg_private.owner_equipment_profile_payload_v1(p)$effective$;
BEGIN
 PERFORM 1 FROM rmg_private.wa_listed_claim_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pause Washington claims before updating its offerings batch'; END IF;
 IF target IS NULL OR to_regprocedure('rmg_private.owner_equipment_profile_payload_v1(rmg_private.guide_offerings_proposals_v1)') IS NULL
 THEN RAISE EXCEPTION 'Washington batch and shared equipment projection are required'; END IF;
 SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') INTO body_sha256
 FROM pg_proc WHERE oid=target;
 IF body_sha256=effective_sha256 THEN RETURN; END IF;
 IF body_sha256 IS DISTINCT FROM raw_sha256
 THEN RAISE EXCEPTION 'Unexpected Washington approved offerings batch definition'; END IF;
 EXECUTE replace(pg_get_functiondef(target),raw_payload,effective_payload);
 NOTIFY pgrst,'reload schema';
END $$;
