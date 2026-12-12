-- Install after instant-author-reviews-v1 (and its PR130 bridge where present).
-- These fields have their own revision patch and never change the trip survey v1/v2 envelope.
ALTER TABLE public.reviews ADD COLUMN trip_features jsonb
 CHECK (trip_features IS NULL OR rmg_private.valid_booking_trip_features_v1(trip_features,'angler'));
ALTER TABLE rmg_private.review_revisions ADD COLUMN trip_features jsonb
 CHECK (trip_features IS NULL OR rmg_private.valid_booking_trip_features_v1(trip_features,'angler')),
 ADD COLUMN trip_features_specified boolean NOT NULL DEFAULT false;

GRANT SELECT (trip_features) ON public.reviews TO anon,authenticated;
-- Append to the live projection and preserve previously appended fields such
-- as catch_photo_id, the original predicates, invoker options and grants.
DO $$
DECLARE definition text:=pg_get_viewdef('public.public_angler_reviews'::regclass,true);
 relation text; anchor text; split integer;
BEGIN
 anchor:=substring(definition FROM E'(?m)^[ \t]*FROM (?:public\\.)?reviews(?:[ \t]+r(?=[ \t\r\n]))?');
 IF anchor IS NULL THEN RAISE EXCEPTION 'Unsupported public review projection'; END IF;
 relation:=CASE WHEN right(anchor,2)=' r' THEN 'r' ELSE 'reviews' END;
 split:=strpos(definition,anchor);
 EXECUTE 'CREATE OR REPLACE VIEW public.public_angler_reviews WITH (security_invoker=true) AS '||
  rtrim(left(definition,split-1),E' \n\r\t')||format(', %I.trip_features%s',relation,chr(10))||
  substr(definition,split);
END $$;

CREATE OR REPLACE FUNCTION rmg_private.publish_author_revision_v1(p_review_id uuid,p_revision_id uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE proposal rmg_private.review_revisions%ROWTYPE;
BEGIN
 SELECT * INTO proposal FROM rmg_private.review_revisions
 WHERE id=p_revision_id AND review_id=p_review_id AND submitter_id=p_actor AND status='pending'
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Revision unavailable' USING ERRCODE='P0001'; END IF;
 UPDATE public.reviews AS original SET
  quality=proposal.quality,intensity=proposal.intensity,would_book_again=proposal.would_book_again,
  trip_features=CASE WHEN proposal.trip_features_specified THEN proposal.trip_features ELSE original.trip_features END,
  body=proposal.body,relationship_disclosure=proposal.relationship_disclosure,trip_responses=proposal.trip_responses,
  trip_month=CASE WHEN proposal.trip_month_specified THEN proposal.trip_month ELSE original.trip_month END,
  communication=CASE WHEN proposal.ratings ? 'communication' THEN (proposal.ratings->>'communication')::numeric::smallint ELSE original.communication END,
  professionalism=CASE WHEN proposal.ratings ? 'professionalism' THEN (proposal.ratings->>'professionalism')::numeric::smallint ELSE original.professionalism END,
  safety=CASE WHEN proposal.ratings ? 'safety' THEN (proposal.ratings->>'safety')::numeric::smallint ELSE original.safety END,
  equipment=CASE WHEN proposal.ratings ? 'equipment' THEN (proposal.ratings->>'equipment')::numeric::smallint ELSE original.equipment END,
  knowledge=CASE WHEN proposal.ratings ? 'knowledge' THEN (proposal.ratings->>'knowledge')::numeric::smallint ELSE original.knowledge END,
  effort=CASE WHEN proposal.ratings ? 'effort' THEN (proposal.ratings->>'effort')::numeric::smallint ELSE original.effort END,
  value_rating=CASE WHEN proposal.ratings ? 'value' THEN (proposal.ratings->>'value')::numeric::smallint ELSE original.value_rating END
 WHERE original.id=p_review_id;
 UPDATE rmg_private.review_revisions SET status='approved',decided_at=now(),decided_by=NULL
 WHERE id=p_revision_id;
 INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
 VALUES(p_actor,'review',p_review_id,'published','published','Published by author; revision '||p_revision_id::text);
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
 features_specified boolean:=p_input ? 'p_trip_features';
 features jsonb:=nullif(p_input->'p_trip_features','null'::jsonb);
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 PERFORM 1 FROM rmg_private.instant_review_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Instant reviews paused' USING ERRCODE='P5030'; END IF;
 IF p_operation IS NULL OR p_operation NOT IN ('submit_review','submit_revision','publish_pending_review')
  OR p_request_id IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
  OR octet_length(p_input::text)>32768 OR p_input->'p_firsthand' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'Invalid instant review request' USING ERRCODE='22023';
 END IF;
 firsthand:=true;

 -- One transaction owns the key, and failed requests leave no receipt.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,84015));
 payload_hash:=pg_catalog.sha256(convert_to(jsonb_build_array(p_operation,p_input)::text,'UTF8'));
 SELECT * INTO previous FROM rmg_private.instant_review_receipts_v1
 WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF previous.request_hash<>payload_hash THEN
   RAISE EXCEPTION 'Request already used for different content' USING ERRCODE='P0001';
  END IF;
  rid:=previous.review_id;
  revision_id:=previous.revision_id;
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
  IF features_specified THEN PERFORM rmg_private.lock_booking_trip_features_v1(); END IF;
  IF p_operation='submit_revision' THEN
   IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
   IF features_specified THEN
    UPDATE rmg_private.review_revisions SET trip_features=features,trip_features_specified=true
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
    trip_features=CASE WHEN features_specified THEN features ELSE trip_features END WHERE id=rid;
   INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
   VALUES(actor,'review',rid,CASE WHEN p_operation='publish_pending_review' THEN 'pending' END,
    'published','Published by author');
  END IF;
  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',rid,'status','published','revisionId',revision_id));
END $$;

NOTIFY pgrst,'reload schema';
