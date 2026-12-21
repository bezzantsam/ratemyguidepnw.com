-- Install after the five Premium candidates. Keep unassignable historical replies private.
BEGIN;
LOCK TABLE rmg_private.premium_guide_review_replies_v1 IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute
  WHERE attrelid='rmg_private.premium_guide_review_replies_v1'::regclass AND attname='live_mode' AND NOT attisdropped) THEN
  ALTER TABLE rmg_private.premium_guide_review_replies_v1 ADD COLUMN live_mode boolean;
  -- The original row did not carry a creation timestamp or binding ID. Only an exact
  -- claimant/source with a single historically subscribed mode identifies its origin.
  WITH known AS (
   SELECT reply.review_id,bool_and(b.live_mode) AS mode
   FROM rmg_private.premium_guide_review_replies_v1 reply
   JOIN public.reviews r ON r.id=reply.review_id
   JOIN rmg_private.premium_bindings_v1 b ON b.guide_id=r.guide_id AND b.claim_id=reply.claim_id
    AND b.claimant_id=reply.claimant_id AND b.jurisdiction=reply.jurisdiction AND b.source_id=reply.source_id
   WHERE b.subscription_id IS NOT NULL
   GROUP BY reply.review_id HAVING count(DISTINCT b.live_mode)=1
  )
  UPDATE rmg_private.premium_guide_review_replies_v1 reply SET live_mode=known.mode
  FROM known WHERE known.review_id=reply.review_id;
  ALTER TABLE rmg_private.premium_guide_review_replies_v1
   DROP CONSTRAINT premium_guide_review_replies_v1_pkey,
   ADD CONSTRAINT premium_reply_review_mode_v1 UNIQUE NULLS NOT DISTINCT(review_id,live_mode);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rmg_public_guide_review_replies_v1(p_jurisdiction text,p_review_source text,p_owner_source text,p_review_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE paid rmg_private.premium_bindings_v1%ROWTYPE;
 empty_payload constant jsonb:='{"items":[],"canReply":false}'::jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rmg_private.premium_review_reply_control_v1 WHERE singleton AND enabled)
 THEN RETURN empty_payload; END IF;
 IF NOT rmg_private.premium_reply_scope_v1(p_jurisdiction,p_review_source,p_owner_source)
  OR coalesce(cardinality(p_review_ids),0) NOT BETWEEN 1 AND 101
  OR array_position(p_review_ids,NULL::uuid) IS NOT NULL
  OR (SELECT count(DISTINCT id) FROM unnest(p_review_ids) AS ids(id))<>cardinality(p_review_ids)
 THEN RAISE EXCEPTION 'Invalid reply scope' USING ERRCODE='22023'; END IF;
 SELECT * INTO paid FROM rmg_private.premium_bindings_v1
 WHERE id=rmg_private.active_premium_binding_v1(p_jurisdiction,p_owner_source);
 IF NOT FOUND THEN RETURN empty_payload; END IF;
 IF rmg_private.review_read_target_v1(p_jurisdiction,p_review_source) IS DISTINCT FROM paid.guide_id
 THEN RETURN empty_payload; END IF;
 RETURN jsonb_build_object('canReply',coalesce(auth.uid()=paid.claimant_id,false) AND EXISTS (
   SELECT 1 FROM public.public_angler_reviews r WHERE r.guide_id=paid.guide_id AND r.id=ANY(p_review_ids)
  ),'items',coalesce((
   SELECT jsonb_agg(jsonb_build_object('reviewId',reply.review_id,'body',reply.body) ORDER BY reply.review_id)
   FROM rmg_private.premium_guide_review_replies_v1 reply
   JOIN public.public_angler_reviews r ON r.id=reply.review_id AND r.guide_id=paid.guide_id
   WHERE r.id=ANY(p_review_ids) AND reply.claim_id=paid.claim_id AND reply.claimant_id=paid.claimant_id
    AND reply.jurisdiction=p_jurisdiction AND reply.source_id=p_owner_source AND reply.live_mode=paid.live_mode
  ),'[]'::jsonb));
EXCEPTION WHEN SQLSTATE 'P5030' OR no_data_found THEN RETURN empty_payload;
END $$;

CREATE OR REPLACE FUNCTION public.rmg_manage_guide_review_reply_v1(p_jurisdiction text,p_review_source text,p_owner_source text,p_review_id uuid,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=rmg_private.require_claim_actor_v1(); claim uuid;
 paid rmg_private.premium_bindings_v1%ROWTYPE; binding uuid;
BEGIN
 PERFORM 1 FROM rmg_private.premium_review_reply_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Guide replies unavailable' USING ERRCODE='P5030'; END IF;
 IF NOT rmg_private.premium_reply_scope_v1(p_jurisdiction,p_review_source,p_owner_source)
  OR p_review_id IS NULL OR (p_body IS NOT NULL AND NOT rmg_private.valid_guide_review_reply_v1(p_body))
 THEN RAISE EXCEPTION 'Invalid guide reply' USING ERRCODE='22023'; END IF;
 -- Premium core locks the control, then claim, then binding. Use the same order.
 PERFORM 1 FROM rmg_private.premium_booking_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active Premium required' USING ERRCODE='42501'; END IF;
 claim:=rmg_private.approved_owner_claim_for_source_v1(p_jurisdiction,p_owner_source,true);
 binding:=rmg_private.active_premium_binding_v1(p_jurisdiction,p_owner_source);
 SELECT * INTO paid FROM rmg_private.premium_bindings_v1 b
 WHERE b.id=binding AND b.claim_id=claim AND b.claimant_id=actor
  AND b.active AND NOT b.revoked AND NOT b.terminal AND b.paid_until>statement_timestamp()
 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active Premium owner required' USING ERRCODE='42501'; END IF;
 IF rmg_private.review_read_target_v1(p_jurisdiction,p_review_source) IS DISTINCT FROM paid.guide_id
 THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 -- A takedown and a reply serialize against the same review row.
 PERFORM 1 FROM public.reviews WHERE id=p_review_id AND guide_id=paid.guide_id
  AND status='published' AND published_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF p_body IS NULL THEN
  DELETE FROM rmg_private.premium_guide_review_replies_v1 WHERE review_id=p_review_id AND live_mode=paid.live_mode;
 ELSE
  INSERT INTO rmg_private.premium_guide_review_replies_v1(review_id,claim_id,claimant_id,jurisdiction,source_id,body,live_mode)
  VALUES(p_review_id,claim,actor,p_jurisdiction,p_owner_source,p_body,paid.live_mode)
  ON CONFLICT(review_id,live_mode) DO UPDATE SET claim_id=excluded.claim_id,claimant_id=excluded.claimant_id,
   jurisdiction=excluded.jurisdiction,source_id=excluded.source_id,body=excluded.body;
 END IF;
 RETURN jsonb_build_object('reviewId',p_review_id,'body',p_body);
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
