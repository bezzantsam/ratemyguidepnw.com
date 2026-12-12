-- Apply in one transaction. The worker reads committed publications; it adds no
-- locks, triggers, RPC calls or network requests to the review submission path.
-- A reviewed source key must still identify exactly this live guide.
CREATE FUNCTION rmg_private.alert_listing_v1(gid uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('state',u.jurisdiction,'source',u.source_id,
  'version',coalesce(c.listing_sha256,w.listing_sha256),
  'kind',CASE WHEN c.review_identity IS NOT NULL THEN 'catalog' WHEN w.review_identity IS NOT NULL THEN 'listed'
    WHEN u.jurisdiction='WA' THEN 'prospective' END))
 FROM rmg_private.unique_equipment_review_source_v1(gid) u
 LEFT JOIN rmg_private.wa_catalog_review_targets_v1 c ON c.review_identity=gid AND c.source_id=u.source_id
 LEFT JOIN rmg_private.wa_listed_review_identity_v1 w ON w.review_identity=gid AND w.source_id=u.source_id
 WHERE (u.jurisdiction='OR' AND rmg_private.oregon_claim_guide_v1('OR',u.source_id)=gid)
 OR (u.jurisdiction='WA' AND (rmg_private.wa_catalog_review_target_v1(NULL,gid)=gid
   OR rmg_private.wa_listed_review_target_v1(NULL,gid)=gid OR rmg_private.wa_review_target_v1(u.source_id,gid)=gid))
$$;

CREATE FUNCTION rmg_private.alert_claim_listing_v1(c public.guide_claims)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 -- Oregon claims are installed independently of the Washington claim proof ledger.
 SELECT jsonb_build_object('state',u.jurisdiction,'source',u.source_id)
 FROM rmg_private.unique_equipment_review_source_v1(c.guide_id) u
 WHERE c.status='approved' AND u.jurisdiction='OR'
  AND rmg_private.oregon_claim_guide_v1('OR',u.source_id)=c.guide_id
$$;

-- Preserve eligibility as of approval, including which listing it covered. An
-- approval after publication, or a revoked/reassigned claim, cannot create mail.
CREATE TABLE rmg_private.alert_approved_claims_v1 (
 claim_id uuid PRIMARY KEY REFERENCES public.guide_claims ON DELETE CASCADE,
 actor_id uuid NOT NULL, guide_id uuid NOT NULL, listing jsonb NOT NULL, since timestamptz NOT NULL
);
CREATE INDEX ON rmg_private.alert_approved_claims_v1(actor_id,since);
CREATE FUNCTION rmg_private.record_alert_approval_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE listing jsonb;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.status,NEW.guide_id,NEW.claimant_id) IS NOT DISTINCT FROM
   (OLD.status,OLD.guide_id,OLD.claimant_id) THEN RETURN NULL; END IF;
 DELETE FROM rmg_private.alert_approved_claims_v1 WHERE claim_id=NEW.id;
 IF NEW.status='approved' THEN
  listing:=rmg_private.alert_claim_listing_v1(NEW);
  IF listing IS NOT NULL THEN
   INSERT INTO rmg_private.alert_approved_claims_v1 VALUES(NEW.id,NEW.claimant_id,NEW.guide_id,listing,clock_timestamp());
  END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER record_alert_approval_v1 AFTER INSERT OR UPDATE OF status,claimant_id,guide_id ON public.guide_claims
 FOR EACH ROW EXECUTE FUNCTION rmg_private.record_alert_approval_v1();
INSERT INTO rmg_private.alert_approved_claims_v1
 SELECT c.id,c.claimant_id,c.guide_id,s.listing,statement_timestamp() FROM public.guide_claims c
 CROSS JOIN LATERAL (SELECT rmg_private.alert_claim_listing_v1(c) AS listing) s
 WHERE c.status='approved' AND s.listing IS NOT NULL;

CREATE TABLE rmg_private.captain_review_alerts_v1 (
 review_id uuid PRIMARY KEY REFERENCES public.reviews ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','sent','suppressed','uncertain')),
 lease uuid, next_attempt timestamptz NOT NULL DEFAULT now(),
 first_attempt timestamptz, fresh_attempt boolean NOT NULL DEFAULT true, attempts integer NOT NULL DEFAULT 0, provider_id uuid
);
CREATE INDEX ON rmg_private.captain_review_alerts_v1(next_attempt,review_id) WHERE state='ready';
ALTER TABLE rmg_private.alert_approved_claims_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.captain_review_alerts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.alert_approved_claims_v1,rmg_private.captain_review_alerts_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.alert_context_v1(r public.reviews) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH owned AS MATERIALIZED (
  SELECT c.guide_id,c.id,a.listing,a.since<=r.created_at AS qualified_at_submission,coalesce(a.actor_id=c.claimant_id
   AND a.guide_id=c.guide_id AND a.listing=rmg_private.alert_claim_listing_v1(c)
   AND (SELECT count(*) FROM public.guide_claims other WHERE other.guide_id=c.guide_id AND other.status='approved')=1,
   false) AS valid
  FROM public.guide_claims c LEFT JOIN rmg_private.alert_approved_claims_v1 a ON a.claim_id=c.id
  WHERE c.claimant_id=r.author_id AND c.status='approved'
 ), target AS (
  SELECT rmg_private.alert_listing_v1(r.guide_id) listing
 )
 SELECT jsonb_build_object('authors',(SELECT jsonb_agg(o.listing ORDER BY o.id) FROM owned o WHERE o.qualified_at_submission),'target',t.listing)
 FROM target t WHERE r.status='published' AND r.published_at IS NOT NULL AND t.listing IS NOT NULL
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=r.author_id AND u.email_confirmed_at IS NOT NULL
  AND NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL)
 AND EXISTS(SELECT 1 FROM owned WHERE qualified_at_submission) AND NOT EXISTS(SELECT 1 FROM owned WHERE NOT valid OR guide_id=r.guide_id)
 AND (SELECT count(*) FROM public.guide_claims c WHERE c.guide_id=r.guide_id AND c.status='approved')<=1
 AND EXISTS(SELECT 1 FROM rmg_private.equipment_review_source_v1(r.id,r.guide_id) s
   WHERE s.jurisdiction=t.listing->>'state' AND s.source_id=t.listing->>'source')
 -- A mapped legacy source must already have existed when the review was published.
 AND NOT EXISTS(SELECT 1 FROM rmg_private.guide_identity_map m WHERE m.guide_id=r.guide_id AND m.reviewed_at>r.published_at)
$$;

-- Provision a random single-purpose worker key digest separately. The scheduler
-- credential cannot be used for database reads. Only this worker's key reaches these two RPCs.
CREATE TABLE rmg_private.review_alert_worker_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32)
);
ALTER TABLE rmg_private.review_alert_worker_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.review_alert_worker_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION rmg_private.require_alert_worker_v1(worker_key text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF worker_key IS NULL OR octet_length(worker_key)<>64 OR NOT EXISTS(
  SELECT 1 FROM rmg_private.review_alert_worker_v1 WHERE key_digest=sha256(convert_to(worker_key,'UTF8'))
 ) THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION public.rmg_lease_review_alert_v1(p_worker_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job rmg_private.captain_review_alerts_v1%ROWTYPE; context jsonb; token uuid:=gen_random_uuid();
BEGIN
 PERFORM rmg_private.require_alert_worker_v1(p_worker_key);
 IF NOT EXISTS(SELECT 1 FROM rmg_private.launch_control WHERE singleton AND enabled) THEN RETURN NULL; END IF;
 -- Discover late commits without a timestamp cursor. An exact receipt survives
 -- edits, schedule outages, overlapping workers and ambiguous provider replies.
 INSERT INTO rmg_private.captain_review_alerts_v1(review_id)
 SELECT r.id FROM public.reviews r WHERE r.status='published'
 AND EXISTS(SELECT 1 FROM rmg_private.alert_approved_claims_v1 a WHERE a.actor_id=r.author_id AND a.since<=r.created_at)
 AND NOT EXISTS(SELECT 1 FROM rmg_private.captain_review_alerts_v1 e WHERE e.review_id=r.id)
 ORDER BY r.published_at,r.id LIMIT 40 ON CONFLICT DO NOTHING;

 SELECT e.* INTO job FROM rmg_private.captain_review_alerts_v1 e
 WHERE state='ready' AND next_attempt<=clock_timestamp()
 -- A temporary lane pause should defer a current catalog review.
 AND NOT EXISTS(SELECT 1 FROM public.reviews r JOIN rmg_private.wa_catalog_review_targets_v1 c
     ON c.review_identity=r.guide_id WHERE r.id=e.review_id AND c.hold_reason IS NULL
     AND NOT EXISTS(SELECT 1 FROM rmg_private.wa_catalog_review_control_v1 WHERE singleton AND enabled))
 ORDER BY next_attempt,review_id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF job.first_attempt<=clock_timestamp()-interval '23 hours' THEN
  UPDATE rmg_private.captain_review_alerts_v1 SET state='uncertain',lease=NULL WHERE review_id=job.review_id;
  RETURN '{"outcome":"uncertain"}';
 END IF;
 SELECT rmg_private.alert_context_v1(r) INTO context FROM public.reviews r WHERE r.id=job.review_id;
 IF context IS NULL THEN
  UPDATE rmg_private.captain_review_alerts_v1 SET state='suppressed',lease=NULL WHERE review_id=job.review_id;
  RETURN '{"outcome":"suppressed"}';
 END IF;
 UPDATE rmg_private.captain_review_alerts_v1 SET attempts=attempts+1,lease=token,
  fresh_attempt=first_attempt IS NULL,first_attempt=coalesce(first_attempt,clock_timestamp()),next_attempt=clock_timestamp()+interval '2 minutes'
  WHERE review_id=job.review_id;
 RETURN context||jsonb_build_object('review',job.review_id,'lease',token);
END $$;

CREATE FUNCTION public.rmg_finish_review_alert_v1(p_worker_key text,p_review uuid,p_lease uuid,p_outcome text,p_provider uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM rmg_private.require_alert_worker_v1(p_worker_key);
 IF p_outcome IS NULL OR p_outcome NOT IN ('sent','retry','rejected','suppressed')
  OR (p_outcome='sent')<>(p_provider IS NOT NULL) THEN RAISE EXCEPTION 'Invalid delivery outcome'; END IF;
 UPDATE rmg_private.captain_review_alerts_v1 SET state=CASE WHEN p_outcome IN ('retry','rejected') THEN 'ready' ELSE p_outcome END,
  lease=NULL,provider_id=p_provider,
  first_attempt=CASE WHEN p_outcome='rejected' AND fresh_attempt THEN NULL ELSE first_attempt END,
  next_attempt=clock_timestamp()+make_interval(mins=>least(60,2^least(attempts,5))::int)
 WHERE review_id=p_review AND lease=p_lease AND state='ready';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION rmg_private.alert_listing_v1(uuid),rmg_private.alert_claim_listing_v1(public.guide_claims),
 rmg_private.require_alert_worker_v1(text),rmg_private.record_alert_approval_v1(),rmg_private.alert_context_v1(public.reviews),
 public.rmg_lease_review_alert_v1(text),public.rmg_finish_review_alert_v1(text,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_lease_review_alert_v1(text),public.rmg_finish_review_alert_v1(text,uuid,uuid,text,uuid) TO anon;
NOTIFY pgrst,'reload schema';
