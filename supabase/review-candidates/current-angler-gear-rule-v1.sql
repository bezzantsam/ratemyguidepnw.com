-- Use the same civil day for OR/WA observations and captain inventory decisions.
CREATE FUNCTION rmg_private.equipment_business_date_v1(p_instant timestamptz)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT (p_instant AT TIME ZONE 'America/Los_Angeles')::date;
$$;

REVOKE ALL ON FUNCTION rmg_private.equipment_business_date_v1(timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- The caller resolves the exact guide, linked boat, offering and equipment
-- before counting distinct reviewers whose published trips followed the decision.
CREATE FUNCTION rmg_private.current_angler_gear_v1(
  p_captain_present boolean,
  p_captain_decided_on date,
  p_trip_lower_bound date,
  p_independent_newer_observers integer
) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_trip_lower_bound > rmg_private.equipment_business_date_v1(statement_timestamp()) THEN false
    WHEN p_captain_present IS NULL THEN true
    WHEN p_captain_decided_on IS NULL OR p_trip_lower_bound IS NULL THEN false
    WHEN p_trip_lower_bound <= p_captain_decided_on THEN false
    ELSE p_captain_present OR coalesce(p_independent_newer_observers >= 2, false)
  END;
$$;

REVOKE ALL ON FUNCTION rmg_private.current_angler_gear_v1(boolean,date,date,integer)
  FROM PUBLIC, anon, authenticated, service_role;
