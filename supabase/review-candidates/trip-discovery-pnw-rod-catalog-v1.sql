-- Install after trip-discovery-rod-reel-evidence-v1.sql with discovery closed.
-- Manufacturer-verified rod catalog additions from lib/trip-features/equipment.json.
-- Only public discovery normalization changes. Authors still use the existing DTO.
DO $$
DECLARE
 target regprocedure:='rmg_private.trip_evidence_tackle_catalog_v1()'::regprocedure;
 catalog jsonb;
 original jsonb;
 patch record;
 lookup_path text[];
 previous jsonb;
 body text;
 definition text;
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close discovery before updating the rod catalog'; END IF;
 original:=rmg_private.trip_evidence_tackle_catalog_v1();
 catalog:=original;
 FOR patch IN SELECT * FROM (VALUES
  (ARRAY['rod','names'],$names${"loomis":"G. Loomis","gloomisrods":"G. Loomis","talon":"Talon","talonrods":"Talon","talonfishingrods":"Talon"}$names$::jsonb),
  (ARRAY['rod','models','G. Loomis'],$models${"gcx10832csatr":"GCX 1083-2C SATR","gcx11732csatr":"GCX 1173-2C SATR","gcx12622csatr":"GCX 1262-2C SATR","gcx12642csatr":"GCX 1264-2C SATR","gcx12652csatr":"GCX 1265-2C SATR","imx11742csatr":"IMX 1174-2C SATR"}$models$::jsonb),
  (ARRAY['rod','models','Lamiglas'],$models${"xcckwikcertifiedproseries":"XCC Kwik Certified Pro Series","xcckwik":"XCC Kwik Certified Pro Series","xcc791gh":"XCC791GH","xcc792gh":"XCC792GH","xcc965gh":"XCC965GH","xcc1064f":"XCC1064F","xcc1265gh":"XCC1265GH","xccbaittroll":"XCC Bait & Troll","xcc705gh":"XCC705GH","xcc795gh":"XCC795GH"}$models$::jsonb),
  (ARRAY['rod','models','Okuma'],$models${"xtroll":"X-Troll Salmon Trolling Rods","xtrollrods":"X-Troll Salmon Trolling Rods","xtc902mh":"XT-C-902MH","xtc952h":"XT-C-952H","xtc992xh":"XT-C-992XH","xtc1062mh":"XT-C-1062MH","xtc1062xh":"XT-C-1062XH","xtc1092h":"XT-C-1092H"}$models$::jsonb),
  (ARRAY['rod','models','Talon'],$models${"tro104":"TRO104","tro1066":"TRO1066","tro996":"TRO996","tro905":"TRO905","tro866":"TRO866","tro952":"TRO952","sea904dr":"SEA904DR","sea104dr":"SEA104DR","sea7104c":"SEA7104C"}$models$::jsonb)
 ) AS additions(path,entries) LOOP
  lookup_path:=patch.path;
  previous:=COALESCE(catalog#>lookup_path,'{}'::jsonb);
  IF jsonb_typeof(previous)<>'object' OR EXISTS (
   SELECT 1 FROM jsonb_each(patch.entries) AS added(key,value)
   WHERE previous ? added.key AND previous->added.key IS DISTINCT FROM added.value
  ) THEN RAISE EXCEPTION 'Conflicting existing rod catalog at %',lookup_path; END IF;
  catalog:=jsonb_set(catalog,lookup_path,previous||patch.entries);
 END LOOP;
 IF catalog=original THEN RETURN; END IF;
 SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=target;
 definition:=pg_get_functiondef(target);
 IF cardinality(string_to_array(definition,body))<>2
 THEN RAISE EXCEPTION 'Unexpected tackle catalog definition'; END IF;
 EXECUTE replace(definition,body,format(' SELECT %L::jsonb ',catalog::text));
END $$;
