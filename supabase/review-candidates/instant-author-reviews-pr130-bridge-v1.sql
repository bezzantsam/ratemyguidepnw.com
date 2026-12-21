-- Use only on a verified PR130-installed predecessor. Include this file in the
-- same transaction as optional narrative, stars-only and instant-author SQL.
-- The new app uses keyed instant RPCs. Keep unmarked live PR130 writes immediate.
DO $$
BEGIN
 IF to_regprocedure('rmg_private.publish_own_revision_v1(uuid)') IS NULL OR
  position('publish_own_revision_v1' IN pg_get_functiondef(
   'public.rmg_submit_revision_v3(uuid,smallint,smallint,boolean,text,boolean,text,jsonb,boolean,text,jsonb)'::regprocedure))=0
  OR to_regprocedure('public.rmg_instant_review_v1(text,uuid,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Install this bridge only on the verified PR130 predecessor with instant author review SQL';
 END IF;
END $$;

-- Invoked only by the security-definer submission wrappers, with a freshly
-- staged receipt. A caller cannot choose an escaped review ID to publish here.
CREATE FUNCTION rmg_private.publish_legacy_submitted_review_v1(staged jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_actor(); rid uuid:=(staged->>'id')::uuid;
BEGIN
 UPDATE public.reviews SET status='published',published_at=now()
 WHERE id=rid AND author_id=actor AND status='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
 VALUES(actor,'review',rid,NULL,'published','Published by author via existing submission contract');
 RETURN jsonb_build_object('id',rid,'status','published');
END $$;

CREATE OR REPLACE FUNCTION public.rmg_submit_review(
 p_jurisdiction text,p_source_id text,p_quality smallint,p_intensity smallint,p_rebook boolean,
 p_body text,p_firsthand boolean,p_relationship text,p_trip_responses jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT rmg_private.publish_legacy_submitted_review_v1(rmg_private.submit_review($1,$2,$3,$4,$5,$6,$7,$8,$9))
$$;

CREATE OR REPLACE FUNCTION public.rmg_submit_review_v2(
 p_jurisdiction text,p_source_id text,p_quality smallint,p_intensity smallint,p_rebook boolean,
 p_body text,p_firsthand boolean,p_relationship text,p_trip_responses jsonb,p_trip_month text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT rmg_private.publish_legacy_submitted_review_v1(rmg_private.submit_review_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10))
$$;

CREATE OR REPLACE FUNCTION public.rmg_submit_review_v3(
 p_jurisdiction text,p_source_id text,p_quality smallint,p_intensity smallint,p_rebook boolean,
 p_body text,p_firsthand boolean,p_relationship text,p_trip_responses jsonb,p_trip_month text,p_ratings jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT rmg_private.publish_legacy_submitted_review_v1(rmg_private.submit_review_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11))
$$;

-- Keep PR130's approved edit receipts. Only a fresh, validated submission may
-- reach its finalizer. Close the directly granted helper against old proposals.
ALTER FUNCTION public.rmg_submit_revision(uuid,smallint,smallint,boolean,text,boolean,text,jsonb) SECURITY DEFINER;
ALTER FUNCTION public.rmg_submit_revision_v2(uuid,smallint,smallint,boolean,text,boolean,text,jsonb,boolean,text) SECURITY DEFINER;
ALTER FUNCTION public.rmg_submit_revision_v3(uuid,smallint,smallint,boolean,text,boolean,text,jsonb,boolean,text,jsonb) SECURITY DEFINER;
REVOKE ALL ON FUNCTION rmg_private.publish_legacy_submitted_review_v1(jsonb),rmg_private.publish_own_revision_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
