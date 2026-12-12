-- Apply atomically after optional-review-narrative, stars-only-booking and current WA review identity.
-- Install this path without the PR130 automatic-review-publication writer replacement.
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
   WHERE attrelid='public.reviews'::regclass AND attname='body' AND NOT attnotnull)
  OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
   WHERE attrelid='rmg_private.review_revisions'::regclass AND attname='body' AND NOT attnotnull)
  OR to_regprocedure('rmg_private.normalize_review_body_v1(text)') IS NULL
  OR to_regprocedure('rmg_private.submit_review_v3(text,text,smallint,smallint,boolean,text,boolean,text,jsonb,text,jsonb)') IS NULL
  OR to_regprocedure('rmg_private.submit_revision_v3(uuid,smallint,smallint,boolean,text,boolean,text,jsonb,boolean,text,jsonb)') IS NULL
  OR to_regclass('rmg_private.wa_catalog_review_targets_v1') IS NULL THEN
  RAISE EXCEPTION 'Instant reviews require the current nullable review and Washington catalog stack';
 END IF;
END $$;

CREATE TABLE rmg_private.instant_review_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.instant_review_control_v1 DEFAULT VALUES;

CREATE TABLE rmg_private.instant_review_receipts_v1 (
 actor_id uuid NOT NULL,
 request_id uuid NOT NULL,
 request_hash bytea NOT NULL,
 review_id uuid NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
 revision_id uuid REFERENCES rmg_private.review_revisions(id) ON DELETE CASCADE,
 PRIMARY KEY(actor_id,request_id)
);
CREATE INDEX ON rmg_private.instant_review_receipts_v1(review_id);
CREATE INDEX ON rmg_private.instant_review_receipts_v1(revision_id) WHERE revision_id IS NOT NULL;
ALTER TABLE rmg_private.instant_review_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.instant_review_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.instant_review_control_v1,rmg_private.instant_review_receipts_v1
 FROM PUBLIC,anon,authenticated,service_role;

-- The caller locks the exact guide and canonical review before finalization.
CREATE FUNCTION rmg_private.publish_author_revision_v1(p_review_id uuid,p_revision_id uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE proposal rmg_private.review_revisions%ROWTYPE;
BEGIN
 SELECT * INTO proposal FROM rmg_private.review_revisions
 WHERE id=p_revision_id AND review_id=p_review_id AND submitter_id=p_actor AND status='pending'
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Revision unavailable' USING ERRCODE='P0001'; END IF;
 UPDATE public.reviews AS original SET
  quality=proposal.quality,intensity=proposal.intensity,would_book_again=proposal.would_book_again,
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
REVOKE ALL ON FUNCTION rmg_private.publish_author_revision_v1(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.rmg_instant_review_v1(p_operation text,p_request_id uuid,p_input jsonb)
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
 ELSIF p_operation='submit_review' THEN
  staged:=rmg_private.submit_review_v3(p_input->>'p_jurisdiction',p_input->>'p_source_id',
   quality,intensity,rebook,body,firsthand,relationship,survey,month,coalesce(ratings,'{}'::jsonb));
  rid:=(staged->>'id')::uuid;
 ELSE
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
  IF p_operation='submit_revision' THEN
   IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
   PERFORM rmg_private.publish_author_revision_v1(rid,revision_id,actor);
  ELSE
   IF original.status<>'pending'
    OR original.firsthand_attested IS DISTINCT FROM true
    OR original.relationship_disclosure IS NULL
    OR original.relationship_disclosure NOT IN ('none','personal','financial','other') THEN
    RAISE EXCEPTION 'Pending review unavailable for publication' USING ERRCODE='P0001';
   END IF;
   UPDATE public.reviews SET status='published',published_at=now() WHERE id=rid;
   INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
   VALUES(actor,'review',rid,CASE WHEN p_operation='publish_pending_review' THEN 'pending' END,
    'published','Published by author');
  END IF;
  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',rid,'status','published','revisionId',revision_id));
END $$;

CREATE FUNCTION public.rmg_remove_review_v1(p_id uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_actor(); gid uuid; original public.reviews%ROWTYPE;
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 IF NOT public.is_site_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR char_length(p_reason)>500 OR char_length(btrim(p_reason))<1 THEN
  RAISE EXCEPTION 'A removal reason is required' USING ERRCODE='22023';
 END IF;
 SELECT guide_id INTO gid FROM public.reviews WHERE id=p_id;
 IF gid IS NULL THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM rmg_private.lock_review_guide_v1(gid);
 PERFORM 1 FROM public.guides WHERE id=gid FOR UPDATE;
 SELECT * INTO original FROM public.reviews WHERE id=p_id AND guide_id=gid FOR UPDATE;
 IF NOT FOUND OR original.status NOT IN ('published','removed') THEN
  RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001';
 END IF;
 IF original.author_id=actor OR EXISTS (SELECT 1 FROM public.guide_claims
  WHERE guide_id=gid AND claimant_id=actor AND status='approved') THEN
  RAISE EXCEPTION 'Conflicting moderator' USING ERRCODE='42501';
 END IF;
 IF original.status='published' THEN
  UPDATE public.reviews SET status='removed',published_at=NULL WHERE id=p_id;
  INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
  VALUES(actor,'review',p_id,'published','removed',btrim(p_reason));
 END IF;
 RETURN jsonb_build_object('id',p_id,'status','removed');
END $$;

CREATE OR REPLACE FUNCTION rmg_private.resolve_report_v2(p_id uuid,p_action text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_actor(); rid uuid; gid uuid; decision_reason text;
 report public.review_flags%ROWTYPE; review public.reviews%ROWTYPE; resulting_status text;
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 IF NOT public.is_site_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 decision_reason:=btrim(coalesce(p_reason,''));
 IF p_action IS NULL OR p_action NOT IN ('keep','remove') OR char_length(coalesce(p_reason,''))>500
  OR (p_action='remove' AND decision_reason='') THEN
  RAISE EXCEPTION 'Invalid report decision' USING ERRCODE='22023';
 END IF;
 IF decision_reason='' THEN decision_reason:='Kept review after reviewing report.'; END IF;
 SELECT f.review_id,r.guide_id INTO rid,gid
 FROM public.review_flags f JOIN public.reviews r ON r.id=f.review_id WHERE f.id=p_id;
 IF rid IS NULL THEN RAISE EXCEPTION 'Not found' USING ERRCODE='P0002'; END IF;
 PERFORM rmg_private.lock_review_guide_v1(gid);
 PERFORM 1 FROM public.guides WHERE id=gid FOR UPDATE;
 SELECT * INTO review FROM public.reviews WHERE id=rid FOR UPDATE;
 SELECT * INTO report FROM public.review_flags WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR review.guide_id IS DISTINCT FROM gid
  OR report.review_id IS DISTINCT FROM rid OR report.status<>'pending' THEN
  RAISE EXCEPTION 'Report unavailable' USING ERRCODE='P0001';
 END IF;
 IF actor=report.reporter_id OR actor=review.author_id OR EXISTS(SELECT 1 FROM public.guide_claims
  WHERE guide_id=gid AND claimant_id=actor AND status='approved') THEN
  RAISE EXCEPTION 'Conflicting moderator' USING ERRCODE='42501';
 END IF;
 IF p_action='remove' AND review.status NOT IN ('published','removed') THEN
  RAISE EXCEPTION 'Review unavailable for removal' USING ERRCODE='P0001';
 END IF;
 resulting_status:=review.status;
 IF p_action='remove' AND review.status='published' THEN
  UPDATE public.reviews SET status='removed',published_at=NULL WHERE id=rid;
  resulting_status:='removed';
 END IF;
 UPDATE public.review_flags SET status='resolved',resolved_at=now(),resolved_by=actor WHERE id=p_id;
 INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
 VALUES(actor,'review',rid,review.status,resulting_status,
  'Report '||p_id::text||'; action '||p_action||'; '||decision_reason);
 RETURN jsonb_build_object('id',p_id,'status','resolved','review_id',rid,'review_status',resulting_status);
END $$;

CREATE OR REPLACE FUNCTION public.rmg_resolve_report_v2(p_id uuid,p_action text,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.resolve_report_v2($1,$2,$3)
$$;

REVOKE ALL ON FUNCTION public.rmg_instant_review_v1(text,uuid,jsonb),public.rmg_remove_review_v1(uuid,text),
 rmg_private.resolve_report_v2(uuid,text,text),public.rmg_resolve_report_v2(uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_instant_review_v1(text,uuid,jsonb),public.rmg_remove_review_v1(uuid,text),
 rmg_private.resolve_report_v2(uuid,text,text),public.rmg_resolve_report_v2(uuid,text,text)
 TO authenticated;

NOTIFY pgrst,'reload schema';
