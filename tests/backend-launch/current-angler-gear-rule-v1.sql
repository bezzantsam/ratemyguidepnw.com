DO $$
DECLARE
  failures text;
  today date := rmg_private.equipment_business_date_v1(statement_timestamp());
BEGIN
  SELECT string_agg(label, ', ' ORDER BY label) INTO failures
  FROM (VALUES
    ('first report without captain evidence', NULL::boolean, NULL::date, today, 1, true),
    ('legacy undated observation without a conflict', NULL, NULL, NULL, 1, true),
    ('future trip', NULL, NULL, today + 1, 1, false),
    ('late submission for an old trip', false, today - 3, today - 10, 3, false),
    ('same day as captain correction', false, today, today, 3, false),
    ('unknown trip date after a correction', false, today - 3, NULL, 3, false),
    ('unknown captain decision date', false, NULL, today, 3, false),
    ('single observer after removal', false, today - 3, today, 1, false),
    ('no eligible observers after removal', false, today - 3, today, NULL, false),
    ('two distinct later observers after removal', false, today - 3, today, 2, true),
    ('old trip superseded by captain confirmation', true, today - 2, today - 3, 1, false),
    ('recent trip confirms captain report', true, today - 2, today, 1, true)
  ) AS checks(label, captain_present, decided_on, trip_lower_bound, distinct_observers, expected)
  WHERE rmg_private.current_angler_gear_v1(captain_present, decided_on, trip_lower_bound, distinct_observers)
    IS DISTINCT FROM expected;
  IF failures IS NOT NULL THEN
    RAISE EXCEPTION 'Incorrect current equipment decision for %', failures;
  END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) AS roles(role_name)
    WHERE has_function_privilege(role_name, 'rmg_private.current_angler_gear_v1(boolean,date,date,integer)', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'Equipment precedence helper is publicly callable';
  END IF;
END;
$$;

DO $$
DECLARE
  zone text;
  today date := (statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date;
BEGIN
  FOREACH zone IN ARRAY ARRAY['UTC','Pacific/Kiritimati','Pacific/Pago_Pago','America/Los_Angeles'] LOOP
    PERFORM set_config('TimeZone', zone, true);
    IF rmg_private.current_angler_gear_v1(NULL, NULL, today + 1, 1)
       OR NOT rmg_private.current_angler_gear_v1(NULL, NULL, today, 1)
       OR EXISTS (
         SELECT 1 FROM (VALUES
           ('2026-03-08 07:59:59+00'::timestamptz, '2026-03-07'::date),
           ('2026-03-08 08:00:00+00', '2026-03-08'),
           ('2026-03-08 10:00:00+00', '2026-03-08'),
           ('2026-11-01 06:59:59+00', '2026-10-31'),
           ('2026-11-01 07:00:00+00', '2026-11-01'),
           ('2026-11-01 09:00:00+00', '2026-11-01'),
           ('2026-11-21 02:16:00+00', '2026-11-20')
         ) AS examples(instant,expected_day)
         WHERE rmg_private.equipment_business_date_v1(instant) IS DISTINCT FROM expected_day
       ) THEN
      RAISE EXCEPTION 'Pacific equipment date changed in session timezone %', zone;
    END IF;
  END LOOP;
END;
$$;
