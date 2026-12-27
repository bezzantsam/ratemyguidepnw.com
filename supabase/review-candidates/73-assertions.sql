-- Assertions for migration 73. Run after it, in the same transaction; changes made here are rolled back by the caller.
DO $t$
DECLARE d date := (now() AT TIME ZONE 'America/Los_Angeles')::date; r jsonb; adm uuid; other uuid := gen_random_uuid();
BEGIN
  PERFORM public.rmg_website_offer_click_v1('header');
  PERFORM public.rmg_website_offer_click_v1('header');
  PERFORM public.rmg_website_offer_click_v1('claim');
  PERFORM public.rmg_website_offer_click_v1('ad');
  PERFORM public.rmg_website_offer_click_v1('ad');
  PERFORM public.rmg_website_offer_click_v1('ad-request');
  INSERT INTO rmg_private.website_offer_clicks_daily VALUES (d - 6, 'home', 5), (d - 7, 'home', 7), (d - 29, 'home', 11), (d - 30, 'home', 13);
  BEGIN PERFORM public.rmg_website_offer_click_v1('footer'); RAISE EXCEPTION 'unknown placement accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.rmg_website_offer_click_v1(NULL); RAISE EXCEPTION 'null placement accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN PERFORM public.rmg_website_offer_clicks_v1(); RAISE EXCEPTION 'signed-out read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', other)::text, true);
  BEGIN PERFORM public.rmg_website_offer_clicks_v1(); RAISE EXCEPTION 'non-admin read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT user_id INTO STRICT adm FROM public.site_admins LIMIT 1;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', adm)::text, true);
  r := public.rmg_website_offer_clicks_v1();
  IF r IS DISTINCT FROM '{"header":{"today":2,"last7":2,"last30":2},"home":{"today":0,"last7":5,"last30":23},"for-guides":{"today":0,"last7":0,"last30":0},"claim":{"today":1,"last7":1,"last30":1},"ad":{"today":2,"last7":2,"last30":2},"ad-request":{"today":1,"last7":1,"last30":1}}'::jsonb THEN RAISE EXCEPTION 'wrong counts: %', r; END IF;
  IF has_function_privilege('anon', 'public.rmg_website_offer_click_v1(text)', 'execute') OR has_function_privilege('authenticated', 'public.rmg_website_offer_click_v1(text)', 'execute')
    OR NOT has_function_privilege('service_role', 'public.rmg_website_offer_click_v1(text)', 'execute')
    OR has_function_privilege('anon', 'public.rmg_website_offer_clicks_v1()', 'execute') OR NOT has_function_privilege('authenticated', 'public.rmg_website_offer_clicks_v1()', 'execute')
    OR has_table_privilege('authenticated', 'rmg_private.website_offer_clicks_daily', 'select') THEN RAISE EXCEPTION 'wrong privileges'; END IF;
END $t$;
