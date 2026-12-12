-- ===== Assertions (migration 28) =====
-- Throwaway users and one pending claim on a published Oregon listing that has no claims yet; all inside this transaction.
DO $t$
DECLARE u1 uuid := '00000000-0000-4000-8000-000000000281'; u2 uuid := '00000000-0000-4000-8000-000000000282';
  u3 uuid := '00000000-0000-4000-8000-000000000283'; gid uuid; src text; claim uuid; other_claim uuid;
  r1 uuid := '00000000-0000-4000-8000-0000000028a1'; r2 uuid := '00000000-0000-4000-8000-0000000028a2';
  r3 uuid := '00000000-0000-4000-8000-0000000028a3'; r4 uuid := '00000000-0000-4000-8000-0000000028a4';
  s jsonb; p jsonb; good jsonb := '{"heated":true,"covered":true,"restroom":false,"kidFriendly":true,"minAge":6,"maxParty":6,
    "boatType":"Surf-launched dory","lifeJackets":true,"lifeJacketTypes":["auto-inflating"],"note":"Bring layers."}';
  bad jsonb; i int;
BEGIN
  SELECT m.guide_id, m.source_id INTO gid, src FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id = m.guide_id
    WHERE m.jurisdiction = 'OR' AND g.listing_status = 'published'
      AND rmg_private.claim_listing_guide_v1('OR', m.source_id) = m.guide_id
      AND NOT EXISTS (SELECT 1 FROM public.guide_claims c WHERE c.guide_id = m.guide_id)
    ORDER BY m.source_id LIMIT 1;
  IF gid IS NULL THEN RAISE EXCEPTION 'setup: no unclaimed published Oregon listing' USING ERRCODE = 'XX999'; END IF;
  INSERT INTO auth.users(id, email, email_confirmed_at, aud, role) VALUES
    (u1, 'dryrun28-owner@example.invalid', now(), 'authenticated', 'authenticated'),
    (u2, 'dryrun28-stranger@example.invalid', now(), 'authenticated', 'authenticated'),
    (u3, 'dryrun28-admin@example.invalid', now(), 'authenticated', 'authenticated');
  INSERT INTO public.site_admins(user_id) VALUES (u3);
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u1, 'pending') RETURNING id INTO claim;

  -- 1. Pending claimant volunteers the checklist with the claim.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('get', 'OR', src);
  IF s->>'claimStatus' <> 'pending' OR (s->>'revision')::int <> 0 OR s->'amenities' <> '{}'::jsonb OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'fresh state wrong: %', s USING ERRCODE = 'XX999'; END IF;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, good);
  IF (s->>'revision')::int <> 1 OR s->'amenities' <> good OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'pending save wrong: %', s USING ERRCODE = 'XX999'; END IF;
  -- Idempotent replay: same request, same content -> same state, no new revision.
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, good);
  IF (s->>'revision')::int <> 1 THEN RAISE EXCEPTION 'replay advanced revision: %', s USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r1, 0, '{"heated":false}');
    RAISE EXCEPTION 'reused request id accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r2, 0, '{"heated":false}');
    RAISE EXCEPTION 'stale revision accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  FOREACH bad IN ARRAY ARRAY['{"wifi":true}', '{"maxParty":61}', '{"maxParty":0}', '{"maxParty":6.5}', '{"maxParty":"6"}',
    '{"minAge":6}', '{"lifeJackets":false,"lifeJacketTypes":["foam"]}', '{"lifeJacketTypes":[]}', '{"rodTypes":["fly","fly"]}',
    '{"boatType":"Yacht"}', '{"heated":"yes"}', '[]',
    jsonb_build_object('note', repeat('x', 281)), jsonb_build_object('note', 'two' || chr(10) || 'lines'),
    jsonb_build_object('note', 'bidi' || chr(8238) || 'x'), jsonb_build_object('note', 'zero' || chr(8203) || 'width'),
    jsonb_build_object('note', ' padded'), jsonb_build_object('note', 'call 503-555-0100'),
    jsonb_build_object('note', 'see www.example.com'), jsonb_build_object('gearBrands', repeat('x', 121))]::jsonb[] LOOP
    BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 1, bad);
      RAISE EXCEPTION 'invalid payload accepted: %', bad USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  END LOOP;
  BEGIN PERFORM count(*) FROM rmg_private.guide_amenities_v1; RAISE EXCEPTION 'table readable' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('get', claim); RAISE EXCEPTION 'owner used admin' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF NOT rmg_private.valid_guide_amenities_v1(jsonb_build_object('note', repeat('x', 280), 'boatLengthFt', 24.5)) THEN
    RAISE EXCEPTION 'valid limits rejected' USING ERRCODE = 'XX999'; END IF;

  -- 2. Not published while the claim is pending.
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p <> '{"amenities":null}'::jsonb THEN RAISE EXCEPTION 'pending answers published: %', p USING ERRCODE = 'XX999'; END IF;
  p := public.rmg_guide_amenities_public_v1('batch', '{"after":null,"limit":200}');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'sourceId' = src) THEN
    RAISE EXCEPTION 'pending answers in batch' USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'anon owner call' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_public_v1('profile', '{"jurisdiction":"OR","sourceId":"bad id"}');
    RAISE EXCEPTION 'bad public input accepted' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RESET ROLE;

  -- 3. A stranger (no claim) and an unverified account are refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'stranger read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r3, 1, good); RAISE EXCEPTION 'stranger save' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'ghost read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 4. Approval publishes what was volunteered with the claim, with no further step.
  UPDATE public.guide_claims SET status = 'approved' WHERE id = claim;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  p := public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src));
  IF p->'amenities' IS DISTINCT FROM good THEN RAISE EXCEPTION 'approval did not publish: %', p USING ERRCODE = 'XX999'; END IF;
  p := public.rmg_guide_amenities_public_v1('batch', '{"after":null,"limit":200}');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') e WHERE e->>'jurisdiction' = 'OR' AND e->>'sourceId' = src
    AND e->'amenities' = good) THEN RAISE EXCEPTION 'approved row missing from batch' USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;

  -- 5. Approved owner edits publish immediately; the save limit holds.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('get', 'OR', src);
  IF s->>'claimStatus' <> 'approved' OR NOT (s->>'published')::boolean THEN RAISE EXCEPTION 'owner not published: %', s USING ERRCODE = 'XX999'; END IF;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, r3, 1, good || '{"heated":false}');
  IF (s->>'revision')::int <> 2 OR s->'amenities'->'heated' <> 'false'::jsonb THEN RAISE EXCEPTION 'approved edit wrong: %', s USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  INSERT INTO rmg_private.guide_amenities_requests_v1(actor_id, request_id, claim_id, operation, expected_revision, payload)
    SELECT u1, gen_random_uuid(), claim, 'save', 0, '{}' FROM generate_series(1, 58);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 2, good);
    RAISE EXCEPTION 'rate limit not applied' USING ERRCODE = 'XX999'; EXCEPTION WHEN SQLSTATE 'P4290' THEN NULL; END;
  RESET ROLE;
  DELETE FROM rmg_private.guide_amenities_requests_v1 WHERE actor_id = u1 AND request_id NOT IN (r1, r3);

  -- 6. Pause switch: writes P5030, public hidden, admins still read.
  UPDATE rmg_private.guide_amenities_control_v1 SET enabled = false WHERE singleton;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('save', 'OR', src, r4, 2, good); RAISE EXCEPTION 'paused save' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE 'P5030' THEN NULL; END;
  IF public.rmg_guide_amenities_public_v1('profile', jsonb_build_object('jurisdiction', 'OR', 'sourceId', src)) <> '{"amenities":null}'::jsonb THEN
    RAISE EXCEPTION 'paused but public' USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_admin_v1('get', claim);
  IF s->>'claimId' <> claim::text OR (s->>'revision')::int <> 2 THEN RAISE EXCEPTION 'admin get wrong: %', s USING ERRCODE = 'XX999'; END IF;
  RESET ROLE;
  UPDATE rmg_private.guide_amenities_control_v1 SET enabled = true WHERE singleton;

  -- 7. Ownership stays unambiguous: the database forbids a second approved claim on one guide
  --    (unique index one_approved_owner_per_guide), and a second, pending claim does not change
  --    what is published or whose answers are shown.
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'guide_claims'
                 AND indexname = 'one_approved_owner_per_guide') THEN
    RAISE EXCEPTION 'one_approved_owner_per_guide missing: ambiguous ownership possible' USING ERRCODE = 'XX999'; END IF;
  BEGIN
    INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u2, 'approved');
    RAISE EXCEPTION 'second approved claim was accepted' USING ERRCODE = 'XX999';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO public.guide_claims(guide_id, claimant_id, status) VALUES (gid, u2, 'pending') RETURNING id INTO other_claim;
  IF (SELECT count(*) FROM rmg_private.guide_amenities_published_v1() x WHERE x.guide_id = gid) <> 1 THEN
    RAISE EXCEPTION 'pending second claim changed what is published' USING ERRCODE = 'XX999'; END IF;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = other_claim;

  -- 8. Admin clear: idempotent by request id, removes the public line.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_admin_v1('clear', claim, r4);
  s := public.rmg_guide_amenities_admin_v1('clear', claim, r4);
  IF s->'amenities' <> '{}'::jsonb OR (s->>'revision')::int <> 3 OR (s->>'published')::boolean THEN
    RAISE EXCEPTION 'admin clear wrong: %', s USING ERRCODE = 'XX999'; END IF;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('clear', claim); RAISE EXCEPTION 'clear without request id' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.rmg_guide_amenities_admin_v1('get', gen_random_uuid()); RAISE EXCEPTION 'missing claim' USING ERRCODE = 'XX999';
    EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  RESET ROLE;

  -- 9. Republish, then denial/revocation unpublishes and locks the claimant out.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := public.rmg_guide_amenities_owner_v1('save', 'OR', src, gen_random_uuid(), 3, good);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM rmg_private.guide_amenities_published_v1() x WHERE x.claim_id = claim) THEN
    RAISE EXCEPTION 'republish failed' USING ERRCODE = 'XX999'; END IF;
  UPDATE public.guide_claims SET status = 'denied' WHERE id = claim;
  IF EXISTS (SELECT 1 FROM rmg_private.guide_amenities_published_v1() x WHERE x.guide_id = gid) THEN
    RAISE EXCEPTION 'denied claim still published' USING ERRCODE = 'XX999'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.rmg_guide_amenities_owner_v1('get', 'OR', src); RAISE EXCEPTION 'denied claimant read' USING ERRCODE = 'XX999';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- 10. Grants.
  IF has_function_privilege('anon', 'public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.rmg_guide_amenities_admin_v1(text,uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('anon', 'public.rmg_guide_amenities_public_v1(text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.rmg_guide_amenities_owner_v1(text,text,text,uuid,integer,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'rmg_private.guide_amenities_published_v1()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'rmg_private.valid_guide_amenities_v1(jsonb)', 'EXECUTE')
    OR has_table_privilege('authenticated', 'rmg_private.guide_amenities_v1', 'SELECT')
    OR has_table_privilege('service_role', 'rmg_private.guide_amenities_requests_v1', 'SELECT')
    OR has_table_privilege('anon', 'rmg_private.guide_amenities_control_v1', 'SELECT') THEN
    RAISE EXCEPTION 'grants wrong' USING ERRCODE = 'XX999';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
    WHERE (f.proname LIKE '%guide_amenities%' OR f.proname LIKE 'amenity_%')
      AND NOT ('search_path=""' = ANY(coalesce(f.proconfig, '{}')) OR 'search_path=' = ANY(coalesce(f.proconfig, '{}')))) THEN
    RAISE EXCEPTION 'function without empty search_path' USING ERRCODE = 'XX999';
  END IF;

  RAISE EXCEPTION 'DRY RUN OK: migration 28 assertions passed (rolled back)' USING ERRCODE = 'XX999';
END $t$;
ROLLBACK;
