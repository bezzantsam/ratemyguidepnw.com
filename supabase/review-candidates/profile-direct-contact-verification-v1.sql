-- Install transactionally after the Oregon directory map, Washington catalog and private verifier roster.
CREATE TABLE rmg_private.profile_direct_contact_v1 (
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('OR', 'WA')),
  source_id text NOT NULL,
  confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jurisdiction, source_id)
);
ALTER TABLE rmg_private.profile_direct_contact_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rmg_private.profile_direct_contact_v1 FROM PUBLIC, anon, authenticated, service_role;

-- A personal endorsement requires one designated verifier. Other admin roles do not confer this permission.
CREATE FUNCTION public.rmg_profile_verifier_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_site_admin() IS TRUE AND EXISTS (
    SELECT 1 FROM rmg_private.listing_verifiers_v1 v JOIN auth.users u ON u.id = v.user_id
    WHERE v.user_id = auth.uid() AND u.email_confirmed_at IS NOT NULL
      AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM rmg_private.listing_verifiers_v1 other WHERE other.user_id <> v.user_id)
  )
$$;

CREATE FUNCTION rmg_private.profile_verification_source_v1(p_jurisdiction text, p_source_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE p_jurisdiction
    WHEN 'OR' THEN rmg_private.oregon_claim_guide_v1('OR', p_source_id) IS NOT NULL
    WHEN 'WA' THEN EXISTS (
      SELECT 1 FROM rmg_private.wa_catalog_review_targets_v1 w
      WHERE w.source_id = p_source_id AND w.requested_hold_reason IS DISTINCT FROM 'current_listing_not_distinct_in_directory'
    )
    ELSE false END
$$;

CREATE FUNCTION public.rmg_profile_verification_v1(p_jurisdiction text, p_source_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM rmg_private.profile_direct_contact_v1 c
    WHERE c.jurisdiction = p_jurisdiction AND c.source_id = p_source_id
      AND rmg_private.profile_verification_source_v1(c.jurisdiction, c.source_id)
  )
$$;

CREATE FUNCTION public.rmg_set_profile_verification_v1(p_jurisdiction text, p_source_id text, p_confirmed boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.rmg_profile_verifier_v1() THEN
    RAISE EXCEPTION 'Personal verifier required' USING ERRCODE = '42501';
  END IF;
  IF p_confirmed IS NULL THEN
    RAISE EXCEPTION 'Confirmation state required' USING ERRCODE = '22023';
  END IF;
  IF NOT rmg_private.profile_verification_source_v1(p_jurisdiction, p_source_id) THEN
    RAISE EXCEPTION 'Listing unavailable' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_jurisdiction || '/' || p_source_id, 283022));
  IF p_confirmed THEN
    INSERT INTO rmg_private.profile_direct_contact_v1 (jurisdiction, source_id, confirmed_by)
      VALUES (p_jurisdiction, p_source_id, auth.uid()) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM rmg_private.profile_direct_contact_v1 WHERE jurisdiction = p_jurisdiction AND source_id = p_source_id;
  END IF;
  RETURN p_confirmed;
END $$;

REVOKE ALL ON FUNCTION rmg_private.profile_verification_source_v1(text,text),
  public.rmg_profile_verifier_v1(), public.rmg_profile_verification_v1(text,text),
  public.rmg_set_profile_verification_v1(text,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rmg_profile_verifier_v1(), public.rmg_set_profile_verification_v1(text,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rmg_profile_verification_v1(text,text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
