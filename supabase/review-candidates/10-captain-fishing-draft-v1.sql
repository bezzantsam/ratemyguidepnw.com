-- Optional candidate after 09-oregon-reviews-split-v1. No gate changes.
-- Kept separate from public.guide_details, whose existing RPC exposes approved
-- owners' free-text declarations immediately.
CREATE FUNCTION rmg_private.valid_captain_fishing_ids_v1(ids text[], allowed text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ids IS NOT NULL AND cardinality(ids) <= cardinality(allowed)
   AND (cardinality(ids)=0 OR (array_ndims(ids)=1 AND array_lower(ids,1)=1))
   AND ids <@ allowed
   AND (SELECT count(DISTINCT id) FROM unnest(ids) id)=cardinality(ids)
$$;

CREATE TABLE rmg_private.captain_fishing_drafts_v1 (
 claim_id uuid PRIMARY KEY REFERENCES public.guide_claims(id) ON DELETE CASCADE,
 method_ids text[] NOT NULL CHECK (rmg_private.valid_captain_fishing_ids_v1(method_ids,
   ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging','deep-dropping','bottom-fishing','mooching','casting-lures','live-bait-fishing','float-fishing','drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing','swinging-flies','pot-fishing','crab-ring-fishing','clam-digging'])),
 gear_ids text[] NOT NULL CHECK (rmg_private.valid_captain_fishing_ids_v1(gear_ids,
   ARRAY['electric-fishing-reels','downriggers','manual-downriggers','electric-downriggers','pot-pullers','electric-pot-pullers','manual-pot-pullers','crab-pots','shrimp-pots','crab-rings','clam-guns','clam-shovels','clam-rakes','fly-tackle','two-handed-fly-rods','spinning-tackle','baitcasting-tackle','squid-jigs','fishfinders','gps-anchor'])),
 revision integer NOT NULL CHECK (revision>0)
);
ALTER TABLE rmg_private.captain_fishing_drafts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.captain_fishing_drafts_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rmg_private.captain_fishing_claim_v1(p_jurisdiction text,p_source_id text,p_write boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := rmg_private.require_actor(); gid uuid; claim uuid;
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 PERFORM rmg_private.lock_claims_for_write_v1();
 IF p_jurisdiction IS DISTINCT FROM 'OR' THEN
  RAISE EXCEPTION 'Unsupported jurisdiction' USING ERRCODE='42501';
 END IF;
 gid := rmg_private.resolve_guide(p_jurisdiction,p_source_id);
 -- Use the same guide-first order as claim adjudication. Writers serialize
 -- even before the first draft exists. Readers hold a shared ownership lock.
 IF p_write THEN
  PERFORM 1 FROM public.guides WHERE id=gid AND listing_status='published' FOR UPDATE;
 ELSE
  PERFORM 1 FROM public.guides WHERE id=gid AND listing_status='published' FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable guide' USING ERRCODE='P0002'; END IF;
 SELECT id INTO STRICT claim FROM public.guide_claims
  WHERE guide_id=gid AND claimant_id=actor AND status='approved' FOR SHARE;
 RETURN claim;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'Approved ownership required' USING ERRCODE='42501';
END $$;

CREATE FUNCTION rmg_private.own_captain_fishing_draft_v1(p_jurisdiction text,p_source_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claim uuid := rmg_private.captain_fishing_claim_v1(p_jurisdiction,p_source_id,false); draft jsonb;
BEGIN
 SELECT jsonb_build_object('methodIds',method_ids,'gearIds',gear_ids,'revision',revision) INTO draft
  FROM rmg_private.captain_fishing_drafts_v1 WHERE claim_id=claim;
 RETURN coalesce(draft,'{"methodIds":[],"gearIds":[],"revision":0}'::jsonb);
END $$;

CREATE FUNCTION rmg_private.save_captain_fishing_draft_v1(
 p_jurisdiction text,p_source_id text,p_methods text[],p_gear text[],p_revision integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claim uuid := rmg_private.captain_fishing_claim_v1(p_jurisdiction,p_source_id,true);
 old rmg_private.captain_fishing_drafts_v1%ROWTYPE;
BEGIN
 IF p_revision IS NULL OR p_revision<0 OR p_methods IS NULL OR p_gear IS NULL THEN
  RAISE EXCEPTION 'Invalid draft' USING ERRCODE='22023';
 END IF;
 SELECT * INTO old FROM rmg_private.captain_fishing_drafts_v1 WHERE claim_id=claim;
 IF FOUND AND p_revision<=old.revision AND old.method_ids=p_methods AND old.gear_ids=p_gear THEN
  RETURN jsonb_build_object('methodIds',old.method_ids,'gearIds',old.gear_ids,'revision',old.revision);
 END IF;
 IF p_revision<>coalesce(old.revision,0) THEN
  RAISE EXCEPTION 'Draft changed' USING ERRCODE='P0001';
 END IF;
 INSERT INTO rmg_private.captain_fishing_drafts_v1(claim_id,method_ids,gear_ids,revision)
  VALUES(claim,p_methods,p_gear,p_revision+1)
  ON CONFLICT (claim_id) DO UPDATE SET method_ids=excluded.method_ids,gear_ids=excluded.gear_ids,revision=excluded.revision
  RETURNING * INTO old;
 RETURN jsonb_build_object('methodIds',old.method_ids,'gearIds',old.gear_ids,'revision',old.revision);
END $$;

CREATE FUNCTION public.rmg_own_captain_fishing_draft_v1(p_jurisdiction text,p_source_id text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.own_captain_fishing_draft_v1($1,$2)
$$;
CREATE FUNCTION public.rmg_save_captain_fishing_draft_v1(
 p_jurisdiction text,p_source_id text,p_methods text[],p_gear text[],p_revision integer
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rmg_private.save_captain_fishing_draft_v1($1,$2,$3,$4,$5)
$$;
REVOKE ALL ON FUNCTION rmg_private.valid_captain_fishing_ids_v1(text[],text[]),
 rmg_private.captain_fishing_claim_v1(text,text,boolean),
 rmg_private.own_captain_fishing_draft_v1(text,text),
 rmg_private.save_captain_fishing_draft_v1(text,text,text[],text[],integer),
 public.rmg_own_captain_fishing_draft_v1(text,text),
 public.rmg_save_captain_fishing_draft_v1(text,text,text[],text[],integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rmg_private.own_captain_fishing_draft_v1(text,text),
 rmg_private.save_captain_fishing_draft_v1(text,text,text[],text[],integer),
 public.rmg_own_captain_fishing_draft_v1(text,text),
 public.rmg_save_captain_fishing_draft_v1(text,text,text[],text[],integer) TO authenticated;
