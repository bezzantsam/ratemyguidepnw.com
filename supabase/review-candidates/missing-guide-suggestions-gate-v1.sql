-- Install in the same transaction as the intake installer on a fresh target.
CREATE TABLE rmg_private.listing_suggestion_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.listing_suggestion_control_v1 DEFAULT VALUES;
ALTER TABLE rmg_private.listing_suggestion_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.listing_suggestion_control_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.lock_listing_suggestion_control_v1() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM rmg_private.listing_suggestion_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Guide suggestions paused' USING ERRCODE='P5030'; END IF;
END $$;
REVOKE ALL ON FUNCTION rmg_private.lock_listing_suggestion_control_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the original functions and ACLs. The stable actor check covers the
-- queue. Writes also hold the row lock so pause waits for in-flight decisions.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.listing_actor_v1(boolean)',
   $old$ RETURN actor;$old$,
   $new$ IF NOT EXISTS(SELECT 1 FROM rmg_private.listing_suggestion_control_v1 WHERE singleton AND enabled) THEN
  RAISE EXCEPTION 'Guide suggestions paused' USING ERRCODE='P5030';
 END IF;
 RETURN actor;$new$),
  ('public.rmg_listing_suggest_v1(uuid,text,text,text,text)',
   $old$BEGIN
 p_name:=btrim(p_name);$old$,
   $new$BEGIN
 PERFORM rmg_private.lock_listing_suggestion_control_v1();
 p_name:=btrim(p_name);$new$),
  ('public.rmg_listing_decide_v1(uuid,text,text,text,text,text)',
   $old$BEGIN
 p_name:=btrim(p_name);$old$,
   $new$BEGIN
 PERFORM rmg_private.lock_listing_suggestion_control_v1();
 p_name:=btrim(p_name);$new$),
  ('public.rmg_public_suggested_listings_v1(uuid,integer)',
   $old$ RETURN (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]')$old$,
   $new$ IF NOT EXISTS(SELECT 1 FROM rmg_private.listing_suggestion_control_v1 WHERE singleton AND enabled) THEN
  RETURN '[]'::jsonb;
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]')$new$),
  ('public.rmg_public_suggested_listing_v1(uuid)',
   $old$FROM rmg_private.suggested_listings_v1 WHERE id=p_id$old$,
   $new$FROM rmg_private.suggested_listings_v1 WHERE id=p_id
  AND EXISTS(SELECT 1 FROM rmg_private.listing_suggestion_control_v1 WHERE singleton AND enabled)$new$)
 ) patches(signature,previous_fragment,new_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing guide suggestions prerequisite %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.previous_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected guide suggestions prerequisite %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.previous_fragment,patch.new_fragment);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
