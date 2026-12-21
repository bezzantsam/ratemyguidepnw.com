CREATE FUNCTION pg_temp.premium_deny(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE stmt;
 EXCEPTION WHEN OTHERS THEN IF SQLSTATE=expected THEN RETURN; ELSE RAISE; END IF; END;
 RAISE EXCEPTION 'Expected % for %',expected,stmt;
END $$;
-- Exercise the actual eligibility and reconciliation entry points, under their deployed API roles.
CREATE FUNCTION pg_temp.activate_premium(j text,s text,suffix text,owner_id uuid DEFAULT '00000000-0000-0000-0000-000000000005') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE binding uuid; actor text:=nullif(current_setting('request.jwt.claim.sub',true),'');
BEGIN
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
 SET LOCAL ROLE authenticated;
 binding:=(public.rmg_premium_owner_v1('checkout',j,s)->>'bindingId')::uuid;
 RESET ROLE;
 SET LOCAL ROLE service_role;
 PERFORM public.rmg_pin_premium_price_v1(binding,owner_id,'price_fixture',false);
 PERFORM public.rmg_reconcile_premium_subscription_v1(binding,'sub_'||suffix,'cus_'||suffix,'evt_'||suffix,
  100,true,statement_timestamp()+interval '1 year',false,false,0);
 RESET ROLE;
 PERFORM set_config('request.jwt.claim.sub',coalesce(actor,''),true);
 RETURN binding;
END $$;
