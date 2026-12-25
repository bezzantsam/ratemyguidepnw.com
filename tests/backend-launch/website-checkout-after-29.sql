-- Disposable QA after 24, 26, 29 and website-checkout-after-29.sql.
-- Requires two confirmed fixture accounts, no existing test slots, no real data.
BEGIN;
DO $test$
DECLARE
  people uuid[]; owner_id uuid; admin_id uuid; req uuid; other_req uuid; third_req uuid;
  a uuid; b uuid; c uuid; replacement uuid; reply jsonb; deadline timestamptz := now()+interval '1 month';
BEGIN
  SELECT array_agg(u.id ORDER BY u.id) INTO people FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL;
  IF coalesce(cardinality(people),0)<2 OR EXISTS (SELECT FROM rmg_private.website_requests_v1)
    OR EXISTS (SELECT FROM rmg_private.website_founding_slots_v1) THEN
    RAISE EXCEPTION 'Need a clean QA fixture';
  END IF;
  owner_id := people[1]; admin_id := people[2];
  INSERT INTO public.site_admins(user_id) VALUES (admin_id) ON CONFLICT DO NOTHING;
  UPDATE rmg_private.website_founding_control_v1 SET slot_cap=1;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  req := (public.rmg_website_request_v1(gen_random_uuid(),'booked','monthly','First Guide','OR')->>'id')::uuid;
  other_req := (public.rmg_website_request_v1(gen_random_uuid(),'booked','monthly','Another Business','OR')->>'id')::uuid;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',admin_id,'role','authenticated')::text,true);
  third_req := (public.rmg_website_request_v1(gen_random_uuid(),'starter','annual','Other Guide','WA')->>'id')::uuid;
  PERFORM public.rmg_website_checkout_offer_v1(req,'booked','monthly',false);
  PERFORM public.rmg_website_checkout_offer_v1(other_req,'booked','monthly',false);
  PERFORM public.rmg_website_checkout_offer_v1(third_req,'starter','annual',false);
  c := (public.rmg_website_checkout_owner_v1(third_req,'checkout',false)->>'attemptId')::uuid;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  a := (public.rmg_website_checkout_owner_v1(req,'checkout',false)->>'attemptId')::uuid;
  b := (public.rmg_website_checkout_owner_v1(other_req,'checkout',false)->>'attemptId')::uuid;
  IF public.rmg_website_pin_checkout_v2(a,owner_id,'price_first',false)->>'founding' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'First pin failed';
  END IF;
  -- Completion before expiry, but no delivery yet. Time alone cannot release a hold.
  UPDATE rmg_private.website_checkout_attempts_v1 SET checkout_expires_at=now()-interval '2 days' WHERE id=a;
  UPDATE rmg_private.website_founding_slots_v1 SET hold_until=now()-interval '1 day' WHERE attempt_id=a;
  IF public.rmg_website_founding_spots_v1(false)->>'left' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Late slot reused'; END IF;
  UPDATE rmg_private.website_founding_control_v1 SET slot_cap=2;
  IF public.rmg_website_pin_checkout_v2(b,owner_id,'price_second',false)->>'founding' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Owner got two trials';
  END IF;
  UPDATE rmg_private.website_founding_control_v1 SET slot_cap=1;
  IF public.rmg_website_pin_checkout_v2(c,admin_id,'price_third',false)->>'founding' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Cap exceeded';
  END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',admin_id,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.rmg_website_checkout_offer_v1(req,'starter','annual',false);
    RAISE EXCEPTION 'Replaced unresolved checkout';
  EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  BEGIN
    PERFORM public.rmg_website_request_status_v1(req,'closed');
    RAISE EXCEPTION 'Closed unresolved checkout';
  EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  UPDATE rmg_private.website_checkout_attempts_v1 SET checkout_expires_at=now()-interval '1 hour' WHERE id=c;
  IF NOT public.rmg_website_release_founding_v1(c,false) THEN RAISE EXCEPTION 'Expiry failed'; END IF;
  IF public.rmg_website_release_founding_v1(c,false) THEN RAISE EXCEPTION 'Double expiry'; END IF;
  PERFORM public.rmg_website_request_status_v1(third_req,'closed');
  BEGIN
    PERFORM public.rmg_website_checkout_owner_v1(third_req,'checkout',false);
    RAISE EXCEPTION 'Closed offer still usable';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  PERFORM public.rmg_website_reconcile_subscription_v1(a,'sub_first','cus_first','trialing',true,deadline,'evt_first',20,0,false);
  PERFORM public.rmg_website_reconcile_subscription_v1(a,'sub_first','cus_first','trialing',true,deadline,'evt_first',20,0,false);
  IF (SELECT billing_version FROM rmg_private.website_requests_v1 WHERE id=req) IS DISTINCT FROM 1 OR
    NOT EXISTS (SELECT FROM rmg_private.website_founding_slots_v1 WHERE attempt_id=a AND claimed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Late claim or deduplication failed';
  END IF;
  BEGIN
    DELETE FROM rmg_private.website_requests_v1 WHERE id=req;
    RAISE EXCEPTION 'Deletion orphaned a subscription';
  EXCEPTION WHEN SQLSTATE 'P4090' THEN NULL; END;
  BEGIN
    PERFORM public.rmg_website_reconcile_subscription_v1(a,'sub_first','cus_first','active',true,deadline,'evt_stale',21,0,false);
    RAISE EXCEPTION 'Stale version committed';
  EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
  PERFORM public.rmg_website_reconcile_subscription_v1(a,'sub_first','cus_first','past_due',false,deadline,'evt_stale',19,1,false);
  IF (SELECT subscription_active FROM rmg_private.website_requests_v1 WHERE id=req) THEN RAISE EXCEPTION 'Fresh failure skipped'; END IF;
  PERFORM public.rmg_website_reconcile_subscription_v1(a,'sub_first','cus_first','canceled',false,deadline,'evt_end',22,2,false);
  PERFORM public.rmg_website_checkout_offer_v1(req,'starter','annual',false);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  replacement := (public.rmg_website_checkout_owner_v1(req,'checkout',false)->>'attemptId')::uuid;
  PERFORM public.rmg_website_pin_checkout_v2(replacement,owner_id,'price_annual',false);
  PERFORM public.rmg_website_reconcile_subscription_v1(replacement,'sub_next','cus_next','active',true,now()-interval '1 day','evt_next',23,3,false);
  reply := public.rmg_website_checkout_owner_v1(req,'view',false);
  IF reply->'subscription'->>'active' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Expired access'; END IF;
  PERFORM public.rmg_website_reconcile_subscription_v1(replacement,'sub_next','cus_next','canceled',false,deadline,'evt_done',24,4,false);
  IF public.rmg_website_billing_version_v1(a,'sub_first',false)->>'superseded' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Historical subscription could replace the current billing account';
  END IF;
END $test$;
ROLLBACK;
