-- Run transactionally after the approved review/captain discovery projections,
-- taxonomy and booking-isolation forwards. Keep discovery closed through deployment.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Close review discovery before installing boat evidence'; END IF;
END $$;

-- Canonical values from lib/trip-features/equipment.json (boat group).
-- Normalize by the same NFKD/ASCII rule as the application equipment catalog.
CREATE FUNCTION rmg_private.trip_evidence_boat_key_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT regexp_replace(lower(normalize(value,NFKD) COLLATE pg_catalog."C"),'[^a-z0-9]','','g')
$$;

CREATE FUNCTION rmg_private.trip_evidence_boat_v1(boat jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('brand',catalog.brand,
  'model',CASE WHEN jsonb_typeof(boat->'model')='string'
   THEN catalog.models->rmg_private.trip_evidence_boat_key_v1(boat->>'model') END))
 FROM (VALUES
  ('ACI Boats',ARRAY['aci','aciboats'],'{"lumacat":"LumaCat"}'::jsonb),
  ('Allied Boats',ARRAY['allied','alliedboats'],'{"23mustanghd":"23 Mustang HD","24dominator":"24 Dominator","25mustanghd":"25 Mustang HD","26dominator":"26 Dominator","27mustanghd":"27 Mustang HD","28dominator":"28 Dominator","28liberator":"28 Liberator","30dominator":"30 Dominator","30liberator":"30 Liberator","32dominator":"32 Dominator","32liberator":"32 Liberator","34dominatorcustom":"34 Dominator Custom","34liberatorcustom":"34 Liberator Custom","p19mustang":"P19 Mustang","p21mustang":"P21 Mustang","p23mustang":"P23 Mustang"}'::jsonb),
  ('Alumaweld',ARRAY['alumaweld','alumaweldboats'],'{"adventurer":"Adventurer","columbia":"Columbia","columbiaxl":"Columbia XL","formulavee":"Formula Vee","freedrifter":"Free Drifter","horizon":"Horizon","intruder":"Intruder","pacificcc":"Pacific CC","pacificxd":"Pacific XD","strykersport":"Stryker Sport","strykerx":"Stryker X","supervee":"Super Vee","superveepro":"Super Vee Pro","talon":"Talon"}'::jsonb),
  ('Arima',ARRAY['arima','arimaboats'],'{"19seachaser":"19 Sea Chaser","19seachaseryellowtailedition":"19 Sea Chaser Yellowtail Edition","19searanger":"19 Sea Ranger","19searangerht":"19 Sea Ranger HT","21searanger":"21 Sea Ranger","21searangerht":"21 Sea Ranger HT","21searangeryellowtailedition":"21 Sea Ranger Yellowtail Edition"}'::jsonb),
  ('ClackaCraft',ARRAY['clackacraft','clackacraftdriftboats','clackamcraft'],'{"16bigeddy":"16′ Big Eddy","16highside":"16′ High Side","16lowprofile":"16′ Low Profile","16standardside":"16′ Standard Side","17magnumpowerdrifter":"17′ Magnum Power Drifter","18clackamax":"18′ ClackaMAX","eddy":"Eddy","headhunterskiffii360":"HeadHunter Skiff II 360"}'::jsonb),
  ('Duckworth',ARRAY['duckworth','duckworthboats'],'{"18advantage":"18 Advantage","20advantage":"20 Advantage","20advantageaccess":"20 Advantage Access","20advantageclassic":"20 Advantage Classic","20advantagese":"20 Advantage SE","20discovery":"20 Discovery","21discovery":"21 Discovery","21discoveryclassic":"21 Discovery Classic","22navigator":"22 Navigator","22pacificpro":"22 Pacific Pro","23navigator":"23 Navigator","24navigator":"24 Navigator","24pacificpro":"24 Pacific Pro","26offshore":"26 Offshore","26pacificpro":"26 Pacific Pro","28offshore":"28 Offshore","30offshorexl":"30 Offshore XL","34atlas":"34 Atlas"}'::jsonb),
  ('Hewescraft',ARRAY['hewescraft','hewescraftboats'],'{"adventure":"Adventure","alaskan":"Alaskan","evolution":"Evolution","oceanpro":"Ocean Pro","openfisherman":"Open Fisherman","pacificcruiser":"Pacific Cruiser","pacificexplorer":"Pacific Explorer","pioneer":"Pioneer","prov":"Pro V","provht":"Pro V HT","searunner":"Sea Runner","searunnerht":"Sea Runner HT","sportsman":"Sportsman"}'::jsonb),
  ('KingFisher',ARRAY['kingfisher','kingfisherboats'],'{"16falcon":"16 Falcon","1825falcon":"1825 Falcon","1825warriorsport":"1825 Warrior Sport","1825warriortiller":"1825 Warrior Tiller","19apxmultisport":"19 APX Multi-Sport","19apxsport":"19 APX Sport","19apxtiller":"19 APX Tiller","1925arrowsport":"1925 Arrow Sport","1975fastwaterx9r62l":"1975 Fastwater X9R 6.2L","2025escape":"2025 Escape","2025escapeht":"2025 Escape HT","2025falcon":"2025 Falcon","2125arrowsport":"2125 Arrow Sport","2175extremeshallow62l":"2175 Extreme Shallow 6.2L","2225escapeht":"2225 Escape HT","23xac":"23 XAC","2325coastalexpress":"2325 Coastal Express","2425escapeht":"2425 Escape HT","25xac":"25 XAC","2625coastalexpress":"2625 Coastal Express","2725xrs":"2725 XRS","2825coastalexpress":"2825 Coastal Express","3025gfx":"3025 GFX","3025xrs":"3025 XRS","3225gfx":"3225 GFX","3425gfx":"3425 GFX","38gfx":"38 GFX"}'::jsonb),
  ('Koffler Boats',ARRAY['koffler','kofflerboats'],'{"baybee":"Bay-Bee","driftboat":"Drift Boat","jetdrifter":"Jet Drifter","kofflerspecial":"Koffler Special","offshore":"Offshore","rockymountaintrout":"Rocky Mountain Trout","seadory":"Sea Dory","sledboat":"Sled Boat","whitewaterpram":"White Water Pram"}'::jsonb),
  ('North River',ARRAY['northriver','northriverboats'],'{"21coho":"21′ Coho","21cohohardtop":"21′ Coho Hard Top","commander":"Commander","endurance":"Endurance","offshores":"Offshore S","offshoresxl":"Offshore SXL","offshoresxlwa":"Offshore SXL WA","offshorevxl":"Offshore VXL","offshorewxl":"Offshore WXL","offshorewxlwa":"Offshore WXL WA","osprey":"Osprey","pursuit":"Pursuit","scout":"Scout","seahawkfastback":"Seahawk Fastback","seahawkhardtop":"Seahawk Hard Top","seahawkinboard":"Seahawk Inboard","seahawkoutboard":"Seahawk Outboard","voyager":"Voyager"}'::jsonb),
  ('Stabicraft',ARRAY['stabicraft'],'{"1450explorer":"1450 Explorer","1450frontier":"1450 Frontier","1550fisher":"1550 Fisher","1550frontier":"1550 Frontier","1850fisher":"1850 Fisher","1850supercab":"1850 Supercab","2050frontier":"2050 Frontier","2050supercab":"2050 Supercab","2050treker":"2050 Treker","2200supercab":"2200 Supercab","2350supercab":"2350 Supercab","2350ultracentrecab":"2350 Ultra Centrecab","2350ultracabwt":"2350 Ultracab WT","2500ultracabxl":"2500 Ultracab XL","2750ultracentrecab":"2750 Ultra Centrecab"}'::jsonb),
  ('Thunder Jet',ARRAY['thunderjet'],'{"alexispro":"Alexis Pro","chinookpro":"Chinook Pro","luxorpro":"Luxor Pro"}'::jsonb),
  ('Weldcraft',ARRAY['weldcraft','weldcraftmarine'],'{"180rebel":"180 Rebel","200rebel":"200 Rebel","200rebelob":"200 Rebel OB","200rebelopen":"200 Rebel Open","200rebelsport":"200 Rebel Sport","200revolution":"200 Revolution","210revolution":"210 Revolution","220maverick":"220 Maverick","240maverick":"240 Maverick","340odyssey":"340 Odyssey","cuddyking260":"Cuddy King 260","cuddyking280":"Cuddy King 280","cuddykingos300":"Cuddy King OS 300","oceanking220":"Ocean King 220","oceanking240":"Ocean King 240","oceanking260":"Ocean King 260"}'::jsonb),
  ('Willie Boats',ARRAY['willie','willieboats'],'{"1754driftboat":"17′ × 54″ Drift Boat","asaltor":"Asaltor","classic":"Classic","fuzion":"Fuzion","legend":"Legend","nemesis":"Nemesis","predator":"Predator","raptor":"Raptor"}'::jsonb),
  ('Wooldridge',ARRAY['wooldridge','wooldridgeboats'],'{"alaskan":"Alaskan","alaskanlt":"Alaskan LT","alaskanxl":"Alaskan XL","alaskanxlt":"Alaskan XLT","supersportoffshore":"Super Sport Offshore"}'::jsonb)
 ) AS catalog(brand,aliases,models)
 WHERE jsonb_typeof(boat)='object' AND jsonb_typeof(boat->'brand')='string'
  AND rmg_private.trip_evidence_boat_key_v1(boat->>'brand')=ANY(catalog.aliases)
$$;

REVOKE ALL ON FUNCTION rmg_private.trip_evidence_boat_key_v1(text),
 rmg_private.trip_evidence_boat_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- These are exact installed fragments. Preserve other definitions, OIDs and grants.
DO $$
DECLARE patch record; target regprocedure; definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('rmg_private.valid_booking_trip_features_v1(jsonb,text)',
   $prior$'gps-anchor','forward-facing-sonar'],1,21)$prior$,
   $next$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera'],1,23)$next$),
  ('rmg_private.valid_guide_offerings_base_for_features_v1(jsonb,boolean)',
   $prior$'gps-anchor','forward-facing-sonar'],0,21)$prior$,
   $next$'gps-anchor','forward-facing-sonar','marine-radar','thermal-camera'],0,23)$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$    SELECT value FROM jsonb_array_elements_text(r.trip_features->'gearIds')$prior$,
   $next$    SELECT value FROM jsonb_array_elements_text(r.trip_features->'gearIds')
    WHERE value NOT IN ('covered-boat','heated-boat')
    UNION
    SELECT id FROM (VALUES ('covered-boat','boat_cover'),('heated-boat','boat_heat')) comfort(id,question)
    WHERE r.trip_responses#>ARRAY['answers',question]='{"state":"answered","value":true}'::jsonb$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$   'ports',ports.items) AS trip$prior$,
   $next$   'ports',ports.items)||CASE WHEN boat.item IS NULL THEN '{}'::jsonb
    ELSE jsonb_build_object('boat',boat.item) END AS trip$next$),
  ('public.rmg_public_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$  ) ports
  WHERE place.id IS NOT NULL$prior$,
   $next$  ) ports
  CROSS JOIN LATERAL (SELECT rmg_private.trip_evidence_boat_v1(r.trip_features->'boat') AS item) boat
  WHERE boat.item IS NOT NULL OR place.id IS NOT NULL
   OR r.trip_responses#>'{answers,boat_cover}'='{"state":"answered","value":true}'::jsonb
   OR r.trip_responses#>'{answers,boat_heat}'='{"state":"answered","value":true}'::jsonb$next$),
  ('public.rmg_public_captain_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$    'methodIds',trip->'methodIds','gearIds',trip->'gearIds','months',trip->'months','ports',ports.items) AS evidence$prior$,
   $next$    'methodIds',trip->'methodIds','gearIds',gear.items,'months',trip->'months','ports',ports.items)
    ||CASE WHEN boat.item IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('boat',boat.item) END AS evidence$next$),
  ('public.rmg_public_captain_trip_evidence_v1(text,text,integer,jsonb)',
   $prior$  CROSS JOIN LATERAL jsonb_array_elements(profile->'offerings') WITH ORDINALITY AS trips(trip,trip_seq)$prior$,
   $next$  CROSS JOIN LATERAL jsonb_array_elements(profile->'offerings') WITH ORDINALITY AS trips(trip,trip_seq)
  LEFT JOIN LATERAL (
   SELECT v FROM jsonb_array_elements(profile->'vessels') AS vessels(v)
   WHERE v->>'id'=trip->>'vesselId'
  ) vessel ON true
  CROSS JOIN LATERAL (
   SELECT ((trip->'gearIds')-ARRAY['covered-boat','heated-boat'])
    ||CASE WHEN vessel.v->'covered'='true'::jsonb THEN '["covered-boat"]'::jsonb ELSE '[]'::jsonb END
    ||CASE WHEN vessel.v->'heated'='true'::jsonb THEN '["heated-boat"]'::jsonb ELSE '[]'::jsonb END AS items
  ) gear
  CROSS JOIN LATERAL (SELECT rmg_private.trip_evidence_boat_v1(trip#>'{tripFeatures,boat}') AS item) boat$next$)
 ) AS patches(signature,prior_fragment,next_fragment) LOOP
  target:=to_regprocedure(patch.signature);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing boat evidence dependency %',patch.signature; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,patch.prior_fragment))<>2 THEN
   RAISE EXCEPTION 'Unexpected boat evidence dependency definition %',patch.signature;
  END IF;
  EXECUTE replace(definition,patch.prior_fragment,patch.next_fragment);
 END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
