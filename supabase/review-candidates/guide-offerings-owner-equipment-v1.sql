-- Apply after trip-equipment-freshness-v1, captain-equipment-projection-v1 and the shared electronics validator.
-- Apply in a transaction. Owner-only writes are closed on install.
DO $$
BEGIN
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND OR to_regprocedure('rmg_private.trip_electronics_category_v1(text)') IS NULL
 THEN RAISE EXCEPTION 'Closed discovery and the equipment catalog are required'; END IF;
END $$;

ALTER TABLE rmg_private.equipment_trip_scopes_v1
 ADD COLUMN owner_facts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(owner_facts)='object'),
 ADD COLUMN equipment_revision integer NOT NULL DEFAULT 0 CHECK (equipment_revision>=0);

CREATE TABLE rmg_private.owner_equipment_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE rmg_private.owner_equipment_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.owner_equipment_control_v1 FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO rmg_private.owner_equipment_control_v1 DEFAULT VALUES;

CREATE FUNCTION rmg_private.owner_equipment_gear_ids_v1() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY['forward-facing-sonar','fishfinders','gps-anchor','marine-radar','thermal-camera',
  'marine-autopilot','downriggers','electric-fishing-reels','trolling-rod-holders','offshore-outboard-bracket']::text[]
$$;

CREATE OR REPLACE FUNCTION rmg_private.effective_scope_equipment_v1(s rmg_private.equipment_trip_scopes_v1)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.facts || s.owner_facts
$$;

CREATE OR REPLACE FUNCTION rmg_private.current_captain_equipment_overrides_v1(
 guide_id uuid, source_id text, claim_id uuid, offering_id text,
 vessel_id text, publication_version integer
) RETURNS TABLE(feature_id text, present boolean, decided_on date)
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT fact.key, (fact.value->>'present')::boolean, (fact.value->>'day')::date
 FROM rmg_private.equipment_trip_scopes_v1 AS s
 JOIN rmg_private.guide_offerings_publications_v1 AS p
   ON p.guide_id = s.guide_id AND p.source_id = s.source_id AND p.version = s.version
 CROSS JOIN LATERAL jsonb_each(s.owner_facts) AS fact(key, value)
 WHERE s.guide_id = $1 AND s.source_id = $2 AND s.claim_id = $3
   AND s.offering_id = $4 AND s.vessel_id = coalesce($5, '')
   AND s.version = $6
   AND s.claim_id = rmg_private.equipment_claim_v1(s.guide_id, s.source_id)
$$;

REVOKE ALL ON FUNCTION rmg_private.current_captain_equipment_overrides_v1(
 uuid, text, uuid, text, text, integer
) FROM PUBLIC, anon, authenticated, service_role;

-- Only a new, explicit declaration can replace the owner's decision. Preserve
-- overrides on omission and keep the earlier day when both declarations agree.
CREATE FUNCTION rmg_private.reconcile_owner_equipment_on_approval_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE changed text; override jsonb;
BEGIN
 FOR changed,override IN SELECT key,value FROM jsonb_each(OLD.owner_facts)
  WHERE jsonb_typeof(NEW.facts->key->'present')='boolean'
   AND OLD.facts->key->'present' IS DISTINCT FROM NEW.facts->key->'present'
 LOOP
  IF override->'present'=NEW.facts->changed->'present' THEN
   NEW.facts:=jsonb_set(NEW.facts,ARRAY[changed],override);
  END IF;
  NEW.owner_facts:=NEW.owner_facts-changed;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER reconcile_owner_equipment_on_approval_v1
 BEFORE UPDATE OF facts ON rmg_private.equipment_trip_scopes_v1
 FOR EACH ROW WHEN (OLD.facts IS DISTINCT FROM NEW.facts)
 EXECUTE FUNCTION rmg_private.reconcile_owner_equipment_on_approval_v1();

CREATE FUNCTION rmg_private.owner_equipment_state_v1(gid uuid, claim uuid, source text, published integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('publishedVersion',published,'items',coalesce(jsonb_agg(
  jsonb_build_object('scopeId',s.id,'offeringId',s.offering_id,'vesselId',nullif(s.vessel_id,''),
   'equipmentRevision',s.equipment_revision,
   'gearIds',lists.gear,'electronicsIds',lists.electronics,
   'unavailableGearIds',lists.unavailable_gear,'unavailableElectronicsIds',lists.unavailable_electronics)
  ORDER BY s.offering_id),'[]'::jsonb))
 FROM rmg_private.equipment_trip_scopes_v1 s
 CROSS JOIN LATERAL (SELECT rmg_private.effective_scope_equipment_v1(s) AS inventory) effective
 CROSS JOIN LATERAL (
  SELECT
   coalesce(jsonb_agg(key ORDER BY key) FILTER (WHERE is_gear AND present),'[]'::jsonb) AS gear,
   coalesce(jsonb_agg(substr(key,9) ORDER BY key) FILTER (WHERE product_category IS NOT NULL AND present
    AND effective.inventory->product_category->'present' IS DISTINCT FROM 'false'::jsonb),'[]'::jsonb) AS electronics,
   coalesce(jsonb_agg(key ORDER BY key) FILTER (WHERE is_gear AND NOT present),'[]'::jsonb) AS unavailable_gear,
   coalesce(jsonb_agg(substr(key,9) ORDER BY key) FILTER (WHERE product_category IS NOT NULL AND NOT present),'[]'::jsonb) AS unavailable_electronics
  FROM (
   SELECT key,value->'present'='true' AS present,key=ANY(rmg_private.owner_equipment_gear_ids_v1()) AS is_gear,
    CASE WHEN key LIKE 'product:%' THEN rmg_private.trip_electronics_category_v1(substr(key,9)) END AS product_category
   FROM jsonb_each(effective.inventory)
  ) AS facts
 ) AS lists
 WHERE s.guide_id=gid AND s.claim_id=claim AND s.source_id=source AND s.version=published
$$;

CREATE FUNCTION rmg_private.edit_owner_equipment_v1(action text, input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE keys text[]; writing boolean:=action='owner_equipment_set'; claim uuid; gid uuid; published integer;
 source text:=input->>'sourceId'; scope rmg_private.equipment_trip_scopes_v1%ROWTYPE;
 change jsonb; fact_key text; present jsonb; current_facts jsonb; next_facts jsonb;
 changes jsonb:='{}'; product_removals jsonb; seen text[]:='{}';
 decision_day date:=rmg_private.equipment_business_date_v1(statement_timestamp());
BEGIN
 keys:=CASE action WHEN 'owner_equipment_get' THEN ARRAY['jurisdiction','sourceId']
  WHEN 'owner_equipment_set' THEN ARRAY['jurisdiction','sourceId','scopeId',
   'expectedPublishedVersion','expectedEquipmentRevision','changes'] END;
 IF keys IS NULL OR jsonb_typeof(input) IS DISTINCT FROM 'object' OR NOT (input ?& keys) OR (input-keys)<>'{}'
  OR input->>'jurisdiction' IS DISTINCT FROM 'OR'
  OR NOT coalesce(source ~ '^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$',false)
 THEN RAISE EXCEPTION 'Invalid owner equipment input' USING ERRCODE='22023'; END IF;

 PERFORM rmg_private.lock_guide_offerings_v1();
 claim:=rmg_private.approved_owner_claim_for_source_v1('OR',source,writing);
 SELECT c.guide_id INTO STRICT gid FROM public.guide_claims c WHERE c.id=claim;
 IF (SELECT count(*) FROM public.guide_claims c WHERE c.guide_id=gid AND c.status='approved')<>1
 THEN RAISE EXCEPTION 'Unambiguous approved ownership required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM rmg_private.owner_equipment_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Owner equipment is paused' USING ERRCODE='P5031'; END IF;
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Discovery is paused' USING ERRCODE='P5031'; END IF;
 SELECT a.version INTO published FROM rmg_private.guide_offerings_publications_v1 a
 JOIN rmg_private.guide_offerings_proposals_v1 p ON p.id=a.proposal_id AND p.guide_id=a.guide_id
  AND p.source_id=a.source_id AND p.status='approved' AND p.published_version=a.version
 WHERE a.guide_id=gid AND a.source_id=source AND p.claim_id=claim;

 IF NOT writing THEN RETURN rmg_private.owner_equipment_state_v1(gid,claim,source,published); END IF;
 IF jsonb_typeof(input->'scopeId') IS DISTINCT FROM 'string'
  OR NOT coalesce((input->>'scopeId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
  OR jsonb_typeof(input->'expectedPublishedVersion') IS DISTINCT FROM 'number'
  OR jsonb_typeof(input->'expectedEquipmentRevision') IS DISTINCT FROM 'number'
  OR NOT coalesce((input->>'expectedPublishedVersion') ~ '^[1-9][0-9]{0,9}$',false)
  OR NOT coalesce((input->>'expectedEquipmentRevision') ~ '^(0|[1-9][0-9]{0,9})$',false)
  OR jsonb_typeof(input->'changes') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Invalid equipment version or patch' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(input->'changes') NOT BETWEEN 1 AND 26
  OR (input->>'expectedPublishedVersion')::bigint>2147483647
  OR (input->>'expectedEquipmentRevision')::bigint>2147483647
 THEN RAISE EXCEPTION 'Invalid equipment version or patch' USING ERRCODE='22023'; END IF;
 IF published IS DISTINCT FROM (input->>'expectedPublishedVersion')::integer
 THEN RAISE EXCEPTION 'Published trip changed' USING ERRCODE='P0001'; END IF;
 SELECT s.* INTO scope FROM rmg_private.equipment_trip_scopes_v1 s
 WHERE s.id=(input->>'scopeId')::uuid AND s.guide_id=gid AND s.claim_id=claim
  AND s.source_id=source AND s.version=published FOR UPDATE;
 IF NOT FOUND OR scope.equipment_revision<>(input->>'expectedEquipmentRevision')::integer
 THEN RAISE EXCEPTION 'Equipment changed' USING ERRCODE='P0001'; END IF;
 current_facts:=rmg_private.effective_scope_equipment_v1(scope);

 FOR change IN SELECT value FROM jsonb_array_elements(input->'changes') LOOP
  IF jsonb_typeof(change) IS DISTINCT FROM 'object' OR NOT (change ?& ARRAY['kind','id','present'])
   OR (change-ARRAY['kind','id','present'])<>'{}'
   OR jsonb_typeof(change->'id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(change->'present') IS DISTINCT FROM 'boolean'
  THEN RAISE EXCEPTION 'Invalid equipment choice' USING ERRCODE='22023'; END IF;
  fact_key:=CASE
   WHEN change->>'kind'='gear' AND change->>'id'=ANY(rmg_private.owner_equipment_gear_ids_v1()) THEN change->>'id'
   WHEN change->>'kind'='electronics' AND rmg_private.trip_electronics_category_v1(change->>'id') IS NOT NULL
    THEN 'product:'||(change->>'id') END;
  IF fact_key IS NULL OR fact_key=ANY(seen)
  THEN RAISE EXCEPTION 'Unrecognized or duplicate equipment choice' USING ERRCODE='22023'; END IF;
  seen:=array_append(seen,fact_key);
  present:=change->'present';
  IF current_facts->fact_key->'present' IS DISTINCT FROM present
   OR (change->>'kind'='electronics' AND present='true'
    AND current_facts->rmg_private.trip_electronics_category_v1(change->>'id')->'present'='false')
  THEN
   changes:=changes||jsonb_build_object(fact_key,jsonb_build_object('present',present,'day',decision_day));
  END IF;
 END LOOP;
 next_facts:=current_facts||changes;
 -- Validate the complete patch before making automatic product removals.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(input->'changes') AS request(choice)
  WHERE request.choice->>'kind'='electronics' AND request.choice->'present'='true'
   AND next_facts->rmg_private.trip_electronics_category_v1(request.choice->>'id')->'present'='false')
 THEN RAISE EXCEPTION 'Re-add the electronics category before its product' USING ERRCODE='P4091'; END IF;

 -- Preserve exact negative facts when the generic category is reinstalled.
 -- A legacy category-only removal uses its original day when it next changes.
 SELECT coalesce(jsonb_object_agg(product.key,jsonb_build_object('present',false,
  'day',CASE WHEN current_facts->(request.choice->>'id')->'present'='false'
   THEN (current_facts->(request.choice->>'id')->>'day')::date ELSE decision_day END)),'{}'::jsonb)
 INTO product_removals
 FROM jsonb_each(current_facts) AS product(key,value)
 JOIN LATERAL jsonb_array_elements(input->'changes') AS request(choice)
  ON request.choice->>'kind'='gear'
   AND request.choice->>'id'=rmg_private.trip_electronics_category_v1(substr(product.key,9))
 WHERE product.key LIKE 'product:%' AND product.value->'present'='true'
  AND NOT changes ? product.key
  AND (request.choice->'present'='false' OR current_facts->(request.choice->>'id')->'present'='false');
 changes:=changes||product_removals;
 next_facts:=current_facts||changes;

 IF changes<>'{}'::jsonb THEN
  IF scope.equipment_revision=2147483647 OR (SELECT count(*) FROM jsonb_each(next_facts)
    WHERE key LIKE 'product:%' AND value->'present'='true')>16
  THEN RAISE EXCEPTION 'Equipment patch exceeds bounds' USING ERRCODE='22023'; END IF;
  UPDATE rmg_private.equipment_trip_scopes_v1 s
   SET owner_facts=s.owner_facts||changes,equipment_revision=s.equipment_revision+1 WHERE s.id=scope.id;
 END IF;
 RETURN rmg_private.owner_equipment_state_v1(gid,claim,source,published);
END $$;

CREATE FUNCTION public.rmg_guide_offerings_owner_equipment_v1(p_operation text,p_input jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.edit_owner_equipment_v1(p_operation,p_input)
$$;
REVOKE ALL ON FUNCTION rmg_private.owner_equipment_gear_ids_v1(),
 rmg_private.reconcile_owner_equipment_on_approval_v1(),
 rmg_private.owner_equipment_state_v1(uuid,uuid,text,integer),
 rmg_private.edit_owner_equipment_v1(text,jsonb),
 public.rmg_guide_offerings_owner_equipment_v1(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.edit_owner_equipment_v1(text,jsonb),
 public.rmg_guide_offerings_owner_equipment_v1(text,jsonb) TO authenticated;
-- Point approved profile and batch payloads at the verified per-trip resolver.
-- Washington uses its existing optional digest-bound read and gains no writer.
CREATE FUNCTION rmg_private.owner_equipment_profile_payload_v1(p rmg_private.guide_offerings_proposals_v1)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p.payload||jsonb_build_object('offerings',coalesce(jsonb_agg(
  rmg_private.current_captain_equipment_trip_v1(p.source_id,p.published_version,trip)
  ORDER BY position),'[]'::jsonb))
 FROM jsonb_array_elements(p.payload->'offerings') WITH ORDINALITY AS t(trip,position)
$$;

DO $$
DECLARE target regprocedure;
 oregon regprocedure:=to_regprocedure('rmg_private.guide_offerings_projection_v1(text,text,integer)');
 washington regprocedure:=to_regprocedure('public.rmg_guide_offerings_public_wa_batch_v1(jsonb,text,integer)');
 definition text; original text:=$fragment$'attribution','captain_declared')||p.payload$fragment$;
 replacement text:=$fragment$'attribution','captain_declared')||rmg_private.owner_equipment_profile_payload_v1(p)$fragment$;
BEGIN
 IF oregon IS NULL THEN RAISE EXCEPTION 'Missing approved Oregon offerings projection'; END IF;
 FOREACH target IN ARRAY ARRAY[oregon,washington] LOOP
  IF target IS NULL THEN CONTINUE; END IF;
  definition:=pg_get_functiondef(target);
  IF cardinality(string_to_array(definition,original))<>2
  THEN RAISE EXCEPTION 'Unexpected approved offerings projection %',target; END IF;
  EXECUTE replace(definition,original,replacement);
 END LOOP;
END $$;

REVOKE ALL ON FUNCTION rmg_private.owner_equipment_profile_payload_v1(rmg_private.guide_offerings_proposals_v1)
 FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
