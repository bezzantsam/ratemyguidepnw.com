-- Apply transactionally after the review discovery initializer.
-- The launch adapter may restrict the write further when its discovery flag is off.
-- The database discovery switch remains authoritative for all direct RPC callers.
DO $$
BEGIN
 IF to_regprocedure('rmg_private.review_observations_v1(jsonb)') IS NULL
  OR to_regprocedure('public.rmg_instant_review_v1(text,uuid,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Review trip discovery must be installed first';
 END IF;
 PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1
 WHERE singleton AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'Close review discovery before upgrading booking-only review writes';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rmg_instant_review_v1(p_operation text,p_request_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=rmg_private.require_actor();
 previous rmg_private.instant_review_receipts_v1%ROWTYPE;
 original public.reviews%ROWTYPE;
 payload_hash bytea;
 staged jsonb;
 gid uuid;
 rid uuid;
 revision_id uuid;
 quality smallint:=(p_input->>'p_quality')::smallint;
 intensity smallint:=(p_input->>'p_intensity')::smallint;
 rebook boolean:=(p_input->>'p_rebook')::boolean;
 firsthand boolean;
 relationship text:=p_input->>'p_relationship';
 body text:=p_input->>'p_body';
 month text:=p_input->>'p_trip_month';
 survey jsonb:=nullif(p_input->'p_trip_responses','null'::jsonb);
 ratings jsonb:=p_input->'p_ratings';
 water_specified boolean:=p_input ? 'p_trip_waterway_id';
 water_id text:=p_input->>'p_trip_waterway_id';
 features_specified boolean:=p_input ? 'p_trip_features';
 features jsonb:=nullif(p_input->'p_trip_features','null'::jsonb);
 booking_only boolean:=coalesce(p_input->'p_booking_only'='true'::jsonb,false);
 discovery_enabled boolean;
 original_observations jsonb;
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 PERFORM 1 FROM rmg_private.instant_review_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Instant reviews paused' USING ERRCODE='P5030'; END IF;
 IF p_operation IS NULL OR p_operation NOT IN ('submit_review','submit_revision','publish_pending_review')
  OR p_request_id IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
  OR octet_length((p_input-'p_booking_only')::text)>32768 OR p_input->'p_firsthand' IS DISTINCT FROM 'true'::jsonb
  OR (p_input ? 'p_booking_only' AND jsonb_typeof(p_input->'p_booking_only')<>'boolean') THEN
  RAISE EXCEPTION 'Invalid instant review request' USING ERRCODE='22023';
 END IF;
 firsthand:=true;

 -- One transaction owns the key, and failed requests leave no receipt.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,84015));
 -- The deployment's restrictive mode is independent of the author's retry key.
 payload_hash:=pg_catalog.sha256(convert_to(jsonb_build_array(p_operation,p_input-'p_booking_only')::text,'UTF8'));
 SELECT * INTO previous FROM rmg_private.instant_review_receipts_v1
 WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF previous.request_hash<>payload_hash THEN
   RAISE EXCEPTION 'Request already used for different content' USING ERRCODE='P0001';
  END IF;
  rid:=previous.review_id;
  revision_id:=previous.revision_id;
 END IF;
 IF previous.request_id IS NULL AND water_specified THEN
  IF p_operation='publish_pending_review'
   OR (water_id IS NULL AND p_operation<>'submit_revision')
   OR (water_id IS NOT NULL AND (jsonb_typeof(p_input->'p_trip_waterway_id')<>'string' OR NOT EXISTS
    (SELECT 1 FROM rmg_private.review_trip_places_v1 WHERE id=water_id AND active))) THEN
   RAISE EXCEPTION 'Invalid review fishing place' USING ERRCODE='22023';
  END IF;
 END IF;
 IF previous.request_id IS NULL AND features_specified THEN
  IF p_operation='publish_pending_review'
   OR (features IS NULL AND p_operation<>'submit_revision')
   OR (features IS NOT NULL AND NOT rmg_private.valid_booking_trip_features_v1(features,'angler')) THEN
   RAISE EXCEPTION 'Invalid review trip features' USING ERRCODE='22023';
  END IF;
 END IF;

 IF previous.request_id IS NULL AND p_operation='submit_review' THEN
  staged:=rmg_private.submit_review_v3(p_input->>'p_jurisdiction',p_input->>'p_source_id',
   quality,intensity,rebook,body,firsthand,relationship,survey,month,coalesce(ratings,'{}'::jsonb));
  rid:=(staged->>'id')::uuid;
 ELSIF previous.request_id IS NULL THEN
  rid:=(p_input->>'p_review_id')::uuid;
  IF p_operation='submit_revision' THEN
   IF ratings IS NULL THEN
    staged:=rmg_private.submit_revision_v2(rid,quality,intensity,rebook,body,firsthand,relationship,survey,
     (p_input->>'p_trip_month_specified')::boolean,month);
   ELSE
    staged:=rmg_private.submit_revision_v3(rid,quality,intensity,rebook,body,firsthand,relationship,survey,
     (p_input->>'p_trip_month_specified')::boolean,month,ratings);
   END IF;
   revision_id:=(staged->>'id')::uuid;
  END IF;
 END IF;

 SELECT guide_id INTO gid FROM public.reviews WHERE id=rid AND author_id=actor;
 IF gid IS NULL THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF p_operation IN ('submit_review','publish_pending_review') AND gid IS DISTINCT FROM
    rmg_private.review_target_for_write_v1(p_input->>'p_jurisdiction',p_input->>'p_source_id') THEN
  RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002';
 END IF;
 PERFORM rmg_private.lock_review_guide_v1(gid);
 PERFORM 1 FROM public.guides WHERE id=gid FOR UPDATE;
 SELECT * INTO original FROM public.reviews WHERE id=rid AND author_id=actor AND guide_id=gid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF EXISTS (SELECT 1 FROM public.guide_claims WHERE guide_id=gid AND claimant_id=actor AND status='approved') THEN
  RAISE EXCEPTION 'Owner cannot review own guide' USING ERRCODE='42501';
 END IF;

 IF previous.request_id IS NOT NULL THEN
  IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
 ELSE
  IF water_specified OR features_specified THEN
   SELECT enabled INTO discovery_enabled FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton FOR SHARE;
   discovery_enabled:=coalesce(discovery_enabled,false) AND NOT booking_only;
  END IF;
  IF water_specified AND NOT discovery_enabled THEN
   RAISE EXCEPTION 'Trip discovery paused' USING ERRCODE='P5032';
  END IF;
  IF features_specified AND NOT discovery_enabled THEN
   original_observations:=rmg_private.review_observations_v1(original.trip_features);
   -- Booking-only editors may omit observations, or echo unchanged values.
   -- An explicit full clear would remove existing observations and is gated.
   IF (features IS NULL AND original_observations<>'{}'::jsonb)
    OR EXISTS(SELECT 1 FROM jsonb_each(rmg_private.review_observations_v1(features)) supplied
     WHERE original_observations->supplied.key IS DISTINCT FROM supplied.value) THEN
    RAISE EXCEPTION 'Trip discovery paused' USING ERRCODE='P5032';
   END IF;
   IF original_observations<>'{}'::jsonb THEN
    features:=features||original_observations;
    IF NOT rmg_private.valid_booking_trip_features_v1(features,'angler') THEN
     RAISE EXCEPTION 'Invalid combined review trip features' USING ERRCODE='22023';
    END IF;
   END IF;
  END IF;
  IF water_specified AND water_id IS NOT NULL THEN
   PERFORM 1 FROM rmg_private.review_trip_places_v1 WHERE id=water_id AND active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid review fishing place' USING ERRCODE='22023'; END IF;
  END IF;
  IF features_specified THEN PERFORM rmg_private.lock_booking_trip_features_v1(); END IF;
  IF p_operation='submit_revision' THEN
   IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
   IF features_specified THEN
    UPDATE rmg_private.review_revisions SET trip_features=features,trip_features_specified=true
    WHERE id=revision_id AND review_id=rid AND submitter_id=actor AND status='pending';
   END IF;
   IF water_specified THEN
    UPDATE rmg_private.review_revisions SET trip_waterway_id=water_id,trip_waterway_specified=true
    WHERE id=revision_id AND review_id=rid AND submitter_id=actor AND status='pending';
   END IF;
   PERFORM rmg_private.publish_author_revision_v1(rid,revision_id,actor);
  ELSE
   IF original.status<>'pending'
    OR original.firsthand_attested IS DISTINCT FROM true
    OR original.relationship_disclosure IS NULL
    OR original.relationship_disclosure NOT IN ('none','personal','financial','other') THEN
    RAISE EXCEPTION 'Pending review unavailable for publication' USING ERRCODE='P0001';
   END IF;
   UPDATE public.reviews SET status='published',published_at=now(),
    trip_features=CASE WHEN features_specified THEN features ELSE trip_features END,
    trip_waterway_id=CASE WHEN water_specified THEN water_id ELSE trip_waterway_id END WHERE id=rid;
   INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
   VALUES(actor,'review',rid,CASE WHEN p_operation='publish_pending_review' THEN 'pending' END,
    'published','Published by author');
  END IF;
  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',rid,'status','published','revisionId',revision_id));
END $$;

NOTIFY pgrst,'reload schema';
