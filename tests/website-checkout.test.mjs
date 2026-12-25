import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {
  WEBSITE_WEBHOOK_EVENTS, activePeriod, dueToday, handleWebsiteCheckout, handleWebsiteWebhook, matchesRecurringPrice,
  verifyWebsitePrice, websiteCheckoutEnabled, websiteConfiguredPrices, websitePortalEnabled, websiteTerms, websiteWebhookEnabled,
} from '../lib/website-plans/checkout.mjs';
import {STRIPE_WEBHOOK_EVENTS} from '../lib/guide-premium/webhook.mjs';

const env = {
  RMG_WEBSITE_CHECKOUT_ENABLED:'true', RMG_WEBSITE_WEBHOOK_ENABLED:'true',
  NEXT_PUBLIC_SUPABASE_URL:'http://localhost:9876', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture-public',
  SUPABASE_SERVICE_ROLE_KEY:'fixture-service', NEXT_PUBLIC_SITE_URL:'https://guides.example',
  STRIPE_SECRET_KEY:'sk_test_fixture', STRIPE_WEBHOOK_SECRET:'whsec_premium', STRIPE_WEBSITE_WEBHOOK_SECRET:'whsec_website',
  STRIPE_WEBSITE_STARTER_MONTHLY_PRICE_ID:'price_sm', STRIPE_WEBSITE_STARTER_ANNUAL_PRICE_ID:'price_sa',
  STRIPE_WEBSITE_BOOKED_MONTHLY_PRICE_ID:'price_bm', STRIPE_WEBSITE_BOOKED_ANNUAL_PRICE_ID:'price_ba',
};
const requestId = '3c1f0a2e-5b7d-4e8f-9a01-23456789abcd';
const attemptId = 'a1b2c3d4-e5f6-4789-8abc-def012345678';
const userId = '57578464-b87f-4144-b3bb-8bccfd086ce6';
const customerId = 'cus_site';
const subId = 'sub_site';

function recurring(id, interval, amount, extra = {}) {
  return {id, object:'price', active:true, livemode:false, type:'recurring', currency:'usd', billing_scheme:'per_unit',
    currency_options:{usd:{unit_amount:amount}}, unit_amount:amount, unit_amount_decimal:String(amount),
    recurring:{interval, interval_count:1, usage_type:'licensed', trial_period_days:null}, ...extra};
}
const catalog = {
  price_sm:recurring('price_sm','month',1900), price_sa:recurring('price_sa','year',19000),
  price_bm:recurring('price_bm','month',3900), price_ba:recurring('price_ba','year',39000),
};
const foundingState = {cap:10, left:7, reserved:false};

function fixture({config = {}, user = {id:userId, email_confirmed_at:'now', is_anonymous:false}, admin = true,
  owner, offerResult, prices = catalog, founding = false, pinResult, retireResult = {data:true}, checkoutResult, sessionPage, sessionDetail,
  portalResult} = {}) {
  const calls = [];
  const expiresAt = new Date(Date.now() + 20 * 3600000).toISOString();
  const defaultOwner = op => op === 'checkout'
    ? {data:{attemptId, requestId, plan:'booked', billing:'monthly', liveMode:false, expiresAt, priceId:null}}
    : op === 'portal' ? {data:{requestId, customerId, liveMode:false}}
    : {data:{requestId, businessName:'Reel Co', offer:{plan:'booked', billing:'monthly', expiresAt}, subscription:null, hasCustomer:false,
      founding:foundingState}};
  const createClient = (url, key, opts) => {
    if (key === env.SUPABASE_SERVICE_ROLE_KEY) {
      assert.equal(opts.global, undefined);
      return {rpc:async (name, params) => {
        calls.push({name, params});
        if (name === 'rmg_website_pin_checkout_v2') return pinResult ?? {data:{priceId:params.p_price_id, founding}};
        assert.equal(name, 'rmg_website_retire_checkout_v1');
        return retireResult;
      }};
    }
    assert.equal(key, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(opts.global.headers.Authorization, 'Bearer guideToken');
    return {auth:{getUser:async () => { calls.push('auth'); return {data:{user}}; }},
      rpc:async (name, params) => {
        calls.push({name, params});
        if (name === 'is_site_admin') return {data:admin};
        if (name === 'rmg_website_checkout_offer_v1') return offerResult ?? {data:{offerId:attemptId, requestId:params.p_id,
          plan:params.p_plan, billing:params.p_billing, liveMode:params.p_live_mode, expiresAt}};
        assert.equal(name, 'rmg_website_checkout_owner_v1');
        return (owner ?? defaultOwner)(params.p_action, calls);
      }};
  };
  const fetchImpl = async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, 'https://api.stripe.com');
    assert.equal(options.headers['Stripe-Version'], '2024-06-20');
    calls.push({path:endpoint.pathname, search:endpoint.search, ...options});
    if (endpoint.pathname.startsWith('/v1/prices/')) {
      assert.equal(endpoint.searchParams.get('expand[]'), 'currency_options');
      const price = prices[endpoint.pathname.split('/').at(-1)];
      return price ? Response.json(price) : new Response('{}', {status:404});
    }
    if (endpoint.pathname === '/v1/billing_portal/sessions') return Response.json({customer:customerId, livemode:false,
      url:'https://billing.stripe.com/p/session/test_x', ...portalResult});
    if (sessionPage && options.method === 'GET' && endpoint.pathname === '/v1/checkout/sessions') return Response.json(sessionPage(endpoint.searchParams));
    if (sessionDetail && endpoint.pathname.startsWith('/v1/checkout/sessions/')) return Response.json(sessionDetail);
    if (endpoint.pathname === '/v1/checkout/sessions' && options.method === 'POST') {
      if (typeof checkoutResult === 'function') return checkoutResult(options);
      const total = founding ? 0 : 3900;
      return Response.json({url:'https://checkout.stripe.com/c/pay/cs_test_x', livemode:false, mode:'subscription', status:'open',
        currency:'usd', amount_subtotal:total, amount_total:total, payment_method_collection:'always',
        client_reference_id:options.body.get('client_reference_id'), ...checkoutResult});
    }
    throw Error('unexpected ' + url);
  };
  const run = (body, {bearer = true} = {}) => handleWebsiteCheckout(new Request('https://spoof.example/api/website-checkout', {
    method:'POST', headers:{'Content-Type':'application/json', ...(bearer && {Authorization:'Bearer guideToken'})}, body:JSON.stringify(body),
  }), {createClient, env:{...env, ...config}, fetchImpl});
  return {calls, run};
}
const checkoutBody = {operation:'checkout', requestId};
const offerBody = {operation:'offer', id:requestId, plan:'booked', billing:'monthly'};
const stripeWrites = calls => calls.filter(call => call.method === 'POST');

test('terms come from plans.mjs: $19/$39 a month, ten months a year, no setup fee; nothing due today on a founding trial', () => {
  assert.deepEqual(websiteTerms('starter','monthly'), {interval:'month', recurring:1900});
  assert.deepEqual(websiteTerms('booked','monthly'), {interval:'month', recurring:3900});
  assert.deepEqual(websiteTerms('starter','annual'), {interval:'year', recurring:19000});
  assert.deepEqual(websiteTerms('booked','annual'), {interval:'year', recurring:39000});
  assert.equal(dueToday(websiteTerms('booked','monthly'), false), 3900);
  assert.equal(dueToday(websiteTerms('booked','annual'), true), 0);
  assert.equal(websiteTerms('gold','monthly'), null);
  assert.equal(websiteTerms('starter','weekly'), null);
});

test('configuration gates fail closed', () => {
  assert.equal(websiteCheckoutEnabled(env), true);
  assert.equal(websiteWebhookEnabled(env), true);
  for (const override of [
    {NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY:'legacy'},
    {RMG_WEBSITE_CHECKOUT_ENABLED:undefined}, {RMG_WEBSITE_WEBHOOK_ENABLED:'false'}, {STRIPE_WEBSITE_BOOKED_MONTHLY_PRICE_ID:undefined},
    {STRIPE_WEBSITE_BOOKED_ANNUAL_PRICE_ID:'price_sm'}, {STRIPE_WEBSITE_STARTER_MONTHLY_PRICE_ID:'prod_x'},
    {STRIPE_WEBSITE_WEBHOOK_SECRET:'whsec_premium'}, {STRIPE_WEBSITE_WEBHOOK_SECRET:undefined},
    {STRIPE_SECRET_KEY:'sk_live_fixture'}, {VERCEL_ENV:'production'}, {SUPABASE_SERVICE_ROLE_KEY:undefined},
    {STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID:'not-a-config'}, {NEXT_PUBLIC_SITE_URL:'http://guides.example'},
  ]) assert.equal(websiteCheckoutEnabled({...env, ...override}), false, JSON.stringify(override));
  assert.equal(websiteConfiguredPrices({...env, STRIPE_WEBSITE_BOOKED_ANNUAL_PRICE_ID:'price_sm'}), null, 'duplicate ids rejected');
  assert.equal(websitePortalEnabled({...env, STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID:'bpc_123'}), true);
  assert.equal(websiteWebhookEnabled({...env, STRIPE_WEBSITE_WEBHOOK_SECRET:env.STRIPE_WEBHOOK_SECRET}), false, 'secret must differ from Premium');
  assert.equal('setup' in websiteConfiguredPrices({...env, STRIPE_WEBSITE_SETUP_FEE_PRICE_ID:'price_setup'}), false, 'a leftover setup-fee env var is ignored');
});

test('price verification requires exact amount, interval, currency, licensed per-unit pricing and mode', async () => {
  assert.equal(matchesRecurringPrice(catalog.price_bm, 'price_bm', false, 'month', 3900), true);
  const bad = [
    {unit_amount:3800}, {unit_amount_decimal:'3900.5'}, {unit_amount:12900}, {unit_amount_decimal:'12900'}, {currency:'cad'}, {livemode:true}, {type:'one_time'},
    {recurring:{interval:'year', interval_count:1, usage_type:'licensed'}}, {recurring:{interval:'month', interval_count:2, usage_type:'licensed'}},
    {recurring:{interval:'month', interval_count:1, usage_type:'metered'}}, {recurring:{interval:'month', interval_count:1, usage_type:'licensed', trial_period_days:14}},
    {billing_scheme:'tiered'}, {tiers_mode:'graduated'}, {transform_quantity:{divide_by:2}}, {custom_unit_amount:{}},
    {currency_options:{usd:{unit_amount:3900}, eur:{unit_amount:3600}}}, {currency_options:undefined}, {id:'price_other'},
  ];
  for (const change of bad) assert.equal(matchesRecurringPrice({...catalog.price_bm, ...change}, 'price_bm', false, 'month', 3900), false, JSON.stringify(change));
  const stripe = async path => catalog[path.split('?')[0].split('/')[1]];
  assert.equal(await verifyWebsitePrice(stripe, {plan:'booked', billing:'monthly', priceId:'price_bm'}, false, true), true);
  assert.equal(await verifyWebsitePrice(stripe, {plan:'starter', billing:'annual', priceId:'price_sa'}, false, true), true);
  assert.equal(await verifyWebsitePrice(stripe, {plan:'starter', billing:'monthly', priceId:'price_bm'}, false, true), false, 'Booked price for Starter');
  assert.equal(await verifyWebsitePrice(stripe, {plan:'starter', billing:'monthly', priceId:'price_sa'}, false, true), false, 'yearly price for monthly');
  assert.equal(await verifyWebsitePrice(stripe, {plan:'starter', billing:'monthly', priceId:'prod_x'}, false, true), false);
  const archived = async path => ({...(await stripe(path)), active:false});
  assert.equal(await verifyWebsitePrice(archived, {plan:'starter', billing:'annual', priceId:'price_sa'}, false, true), false);
  assert.equal(await verifyWebsitePrice(archived, {plan:'starter', billing:'annual', priceId:'price_sa'}, false, false), true, 'pinned prices may be archived');
});

test('admin "send checkout link" checks admin first, verifies Stripe prices, then records the offer', async () => {
  const ok = fixture();
  const response = await ok.run(offerBody);
  assert.equal(response.status, 200);
  const sent = await response.json();
  assert.deepEqual({...sent, expiresAt:typeof sent.expiresAt}, {link:'https://guides.example/website-checkout/' + requestId,
    plan:'booked', billing:'monthly', expiresAt:'string'});
  assert.deepEqual(ok.calls.find(call => call.name === 'rmg_website_checkout_offer_v1').params,
    {p_id:requestId, p_plan:'booked', p_billing:'monthly', p_live_mode:false});
  assert.equal(stripeWrites(ok.calls).length, 0, 'offering never writes to Stripe');

  const notAdmin = fixture({admin:false});
  assert.equal((await notAdmin.run(offerBody)).status, 403);
  assert.equal(notAdmin.calls.some(call => call.path), false, 'no Stripe read for non-admins');
  assert.equal(notAdmin.calls.some(call => call.name === 'rmg_website_checkout_offer_v1'), false);

  const wrongPrice = fixture({prices:{...catalog, price_bm:recurring('price_bm','month',12900)}});
  assert.equal((await wrongPrice.run(offerBody)).status, 503);
  assert.equal(wrongPrice.calls.some(call => call.name === 'rmg_website_checkout_offer_v1'), false, 'misconfigured price never produces a link');

  for (const [setup, body, status] of [
    [{config:{RMG_WEBSITE_CHECKOUT_ENABLED:'false'}}, offerBody, 503],
    [{}, {...offerBody, plan:'gold'}, 400], [{}, {...offerBody, extra:1}, 400],
    [{offerResult:{error:{code:'23505'}}}, offerBody, 409], [{offerResult:{error:{code:'42501'}}}, offerBody, 403],
    [{offerResult:{data:{requestId, plan:'booked', billing:'monthly', liveMode:true, expiresAt:'2030-01-01'}}}, offerBody, 503],
  ]) assert.equal((await fixture(setup).run(body)).status, status, JSON.stringify(setup) + JSON.stringify(body));
});

test('owner checkout: server-fixed line items, one idempotency key per attempt, verified totals and hosted URL', async () => {
  const {calls, run} = fixture();
  const responses = await Promise.all([run(checkoutBody), run(checkoutBody)]);
  for (const response of responses) assert.deepEqual(await response.json(), {url:'https://checkout.stripe.com/c/pay/cs_test_x'});
  const creates = calls.filter(call => call.path === '/v1/checkout/sessions' && call.method === 'POST');
  assert.equal(creates.length, 2);
  for (const call of creates) {
    assert.equal(call.headers['Idempotency-Key'], 'rmg-website-checkout-' + attemptId);
    assert.deepEqual(Object.fromEntries(call.body), {
      mode:'subscription', 'line_items[0][price]':'price_bm', 'line_items[0][quantity]':'1',
      'payment_method_types[0]':'card', payment_method_collection:'always', client_reference_id:attemptId, 'metadata[website_attempt_id]':attemptId, 'metadata[website_request_id]':requestId,
      'subscription_data[metadata][website_attempt_id]':attemptId, 'subscription_data[metadata][website_request_id]':requestId,
      success_url:'https://guides.example/website-checkout/' + requestId + '?checkout=return',
      cancel_url:'https://guides.example/website-checkout/' + requestId + '?checkout=cancelled',
      expires_at:call.body.get('expires_at'), currency:'usd', 'adaptive_pricing[enabled]':'false',
    });
  }
  for (const pin of calls.filter(call => call.name === 'rmg_website_pin_checkout_v2')) assert.deepEqual(pin.params,
    {p_attempt_id:attemptId, p_actor_id:userId, p_price_id:'price_bm', p_live_mode:false});

  const annual = fixture({owner:op => ({data:{attemptId, requestId, plan:'starter', billing:'annual', liveMode:false,
    expiresAt:new Date(Date.now() + 3600000).toISOString(), priceId:null}}),
    checkoutResult:{amount_subtotal:19000, amount_total:19000}});
  assert.equal((await annual.run(checkoutBody)).status, 200);
  const body = annual.calls.find(call => call.method === 'POST').body;
  assert.equal(body.get('line_items[0][price]'), 'price_sa');
  assert.equal(body.has('line_items[1][price]'), false, 'one line item: no setup fee');

  for (const change of [{amount_total:0}, {amount_subtotal:0}, {amount_total:23800}, {currency:'eur'}, {mode:'payment'}, {status:'complete'},
    {client_reference_id:'other'}, {url:'https://evil.example/pay'}, {livemode:true}, {payment_method_collection:'if_required'}]) {
    assert.equal((await fixture({checkoutResult:change}).run(checkoutBody)).status, 503, JSON.stringify(change));
  }
});

test('ownership and identity: only the request owner, verified and signed in, can pay or manage billing', async () => {
  const none = fixture();
  assert.equal((await none.run(checkoutBody, {bearer:false})).status, 401);
  assert.equal(none.calls.length, 0);
  for (const [setup, body, status] of [
    [{user:{id:userId, email_confirmed_at:null}}, checkoutBody, 401],
    [{user:{id:userId, email_confirmed_at:'now', is_anonymous:true}}, checkoutBody, 401],
    [{owner:() => ({error:{code:'42501'}})}, checkoutBody, 403],
    [{owner:() => ({error:{code:'42501'}})}, {operation:'portal', requestId}, 403],
    [{owner:() => ({error:{code:'42501'}})}, {operation:'view', requestId}, 403],
    [{owner:() => ({error:{code:'P0002'}})}, checkoutBody, 404],
    [{owner:() => ({error:{code:'23505'}})}, checkoutBody, 409],
    [{owner:() => ({data:{attemptId, requestId:'00000000-0000-4000-8000-000000000000', plan:'booked', billing:'monthly', liveMode:false, expiresAt:'2099-01-01'}})}, checkoutBody, 503],
    [{owner:() => ({data:{attemptId, requestId, plan:'booked', billing:'monthly', liveMode:true, expiresAt:'2099-01-01'}})}, checkoutBody, 503],
    [{}, {...checkoutBody, plan:'starter'}, 400], [{}, {...checkoutBody, priceId:'price_cheap'}, 400],
    [{}, {operation:'checkout', requestId:'not-a-uuid'}, 400],
    [{config:{RMG_WEBSITE_CHECKOUT_ENABLED:'false'}}, checkoutBody, 503],
    [{config:{RMG_WEBSITE_WEBHOOK_ENABLED:'false'}}, checkoutBody, 503],
    [{config:{STRIPE_SECRET_KEY:'sk_live_fixture'}}, checkoutBody, 503],
    [{config:{VERCEL_TARGET_ENV:'production'}}, checkoutBody, 503],
  ]) {
    const f = fixture(setup);
    assert.equal((await f.run(body)).status, status, JSON.stringify(setup) + JSON.stringify(body));
    assert.equal(stripeWrites(f.calls).length, 0);
  }
});

test('view shows plans.mjs amounts; payment closed still lets subscribers manage billing', async () => {
  const viewed = await (await fixture().run({operation:'view', requestId})).json();
  assert.equal(typeof viewed.offer.expiresAt, 'string');
  assert.deepEqual({...viewed, offer:{...viewed.offer, expiresAt:null}}, {requestId, businessName:'Reel Co',
    offer:{plan:'booked', billing:'monthly', expiresAt:null, amounts:{recurring:3900, currency:'usd'}},
    founding:{reserved:false, spotsLeft:7, cap:10, months:3}, subscription:null, canPay:true, canManage:false});
  const paused = fixture({config:{RMG_WEBSITE_CHECKOUT_ENABLED:'false'}});
  assert.equal((await (await paused.run({operation:'view', requestId})).json()).canPay, false);
  const portal = fixture({config:{RMG_WEBSITE_CHECKOUT_ENABLED:'false', STRIPE_WEBSITE_PORTAL_CONFIGURATION_ID:'bpc_site'}});
  const portalResponse = await portal.run({operation:'portal', requestId});
  assert.deepEqual(await portalResponse.json(), {url:'https://billing.stripe.com/p/session/test_x'});
  assert.deepEqual(Object.fromEntries(portal.calls.find(call => call.path === '/v1/billing_portal/sessions').body),
    {customer:customerId, return_url:'https://guides.example/website-checkout/' + requestId, configuration:'bpc_site'});
  for (const portalResult of [{customer:'cus_other'}, {url:'https://evil.example/x'}, {livemode:true}]) {
    assert.equal((await fixture({portalResult}).run({operation:'portal', requestId})).status, 503);
  }
  assert.equal((await fixture({owner:() => ({data:{requestId, customerId:'acct_x', liveMode:false}})}).run({operation:'portal', requestId})).status, 503);
});

test('pinned prices win over rotated env prices; a pinned price that no longer matches is a conflict', async () => {
  const pinned = op => ({data:{attemptId, requestId, plan:'booked', billing:'monthly', liveMode:false,
    expiresAt:new Date(Date.now() + 3600000).toISOString(), priceId:'price_old'}});
  const old = {...catalog, price_old:recurring('price_old','month',3900,{active:false})};
  const f = fixture({owner:pinned, prices:old});
  assert.equal((await f.run(checkoutBody)).status, 200);
  assert.equal(stripeWrites(f.calls)[0].body.get('line_items[0][price]'), 'price_old');
  const drifted = fixture({owner:pinned, prices:{...catalog, price_old:recurring('price_old','month',12900)}});
  assert.equal((await drifted.run(checkoutBody)).status, 409);
  assert.equal(stripeWrites(drifted.calls).length, 0);
  // A concurrent first pin by another worker returns different ids: they must verify too.
  const raced = fixture({pinResult:{data:{priceId:'price_sm', founding:false}}});
  assert.equal((await raced.run(checkoutBody)).status, 409);
  assert.equal(stripeWrites(raced.calls).length, 0);
  // An inactive configured price never starts a new attempt.
  const inactive = fixture({prices:{...catalog, price_bm:{...catalog.price_bm, active:false}}});
  assert.equal((await inactive.run(checkoutBody)).status, 503);
  assert.equal(inactive.calls.some(call => call.name === 'rmg_website_pin_checkout_v2'), false);
});

test('idempotency conflicts recover the original open session by reads only', async () => {
  const conflict = () => Response.json({error:{type:'idempotency_error'}}, {status:400});
  const page = () => ({data:[{id:'cs_test_prior', object:'checkout.session', livemode:false, client_reference_id:attemptId, status:'open'}], has_more:false});
  const detail = {id:'cs_test_prior', url:'https://checkout.stripe.com/c/pay/cs_test_prior', livemode:false, mode:'subscription', status:'open',
    currency:'usd', amount_subtotal:3900, amount_total:3900, payment_method_collection:'always', client_reference_id:attemptId,
    line_items:{has_more:false, data:[{price:{id:'price_bm'}, quantity:1}]}};
  const f = fixture({checkoutResult:conflict, sessionPage:page, sessionDetail:detail});
  assert.deepEqual(await (await f.run(checkoutBody)).json(), {url:'https://checkout.stripe.com/c/pay/cs_test_prior'});
  assert.equal(stripeWrites(f.calls).length, 1, 'no second write');
  const wrongLines = fixture({checkoutResult:conflict, sessionPage:page,
    sessionDetail:{...detail, line_items:{has_more:false, data:[{price:{id:'price_setup'}, quantity:1}, {price:{id:'price_bm'}, quantity:1}]}}});
  assert.equal((await wrongLines.run(checkoutBody)).status, 503);
  const gone = fixture({checkoutResult:conflict, sessionPage:() => ({data:[], has_more:false})});
  assert.equal((await gone.run(checkoutBody)).status, 409);
});

test('an expired attempt rotates only after Stripe shows no open or completed session for it', async () => {
  const past = new Date(Date.now() - 3600000).toISOString();
  const next = 'b1b2c3d4-e5f6-4789-8abc-def012345678';
  for (const found of ['open', 'complete', 'expired', null]) {
    let reads = 0;
    const f = fixture({
      owner:() => ++reads === 1
        ? {data:{attemptId, requestId, plan:'booked', billing:'monthly', liveMode:false, expiresAt:past, priceId:'price_bm'}}
        : {data:{attemptId:next, requestId, plan:'booked', billing:'monthly', liveMode:false, expiresAt:new Date(Date.now() + 3600000).toISOString(), priceId:null}},
      sessionPage:() => ({data:found ? [{id:'cs_test_old', object:'checkout.session', livemode:false, client_reference_id:attemptId, status:found}] : [], has_more:false}),
    });
    const response = await f.run(checkoutBody);
    if (found === 'open' || found === 'complete') {
      assert.equal(response.status, 409);
      assert.equal(f.calls.some(call => call.name === 'rmg_website_retire_checkout_v1'), false);
      assert.equal(stripeWrites(f.calls).length, 0);
    } else {
      assert.equal(response.status, 200);
      assert.deepEqual(f.calls.find(call => call.name === 'rmg_website_retire_checkout_v1').params, {p_attempt_id:attemptId, p_live_mode:false});
      assert.equal(stripeWrites(f.calls)[0].body.get('client_reference_id'), next);
      assert.equal(stripeWrites(f.calls)[0].headers['Idempotency-Key'], 'rmg-website-checkout-' + next);
    }
  }
});

// ---- Webhook ----

const now = 1710000000;
function sign(payload, secret = env.STRIPE_WEBSITE_WEBHOOK_SECRET, timestamp = now) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {raw, header:'t=' + timestamp + ',v1=' + createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex')};
}
function event(type, object, extra = {}) {
  return {id:'evt_' + type.replace(/[^A-Za-z0-9]/g, ''), object:'event', type, livemode:false, created:now - 5, api_version:'2024-06-20',
    data:{object:{livemode:false, ...object}}, ...extra};
}
function subscription(changes = {}) {
  return {id:subId, object:'subscription', livemode:false, customer:customerId, status:'active', collection_method:'charge_automatically',
    pause_collection:null, cancel_at:null, current_period_end:now + 30 * 86400, metadata:{website_attempt_id:attemptId, website_request_id:requestId},
    current_period_start:now - 10,
    items:{has_more:false, data:[{id:'si_site', quantity:1, price:recurring('price_bm','month',3900)}]},
    latest_invoice:{object:'invoice', id:'in_site', livemode:false, subscription:subId, customer:customerId, status:'paid',
      amount_remaining:0, paid_out_of_band:false, currency:'usd', amount_paid:3900, billing_reason:'subscription_cycle',
      lines:{has_more:false, data:[{type:'subscription', subscription_item:'si_site', price:{id:'price_bm'}, proration:false,
        quantity:1, amount:3900, period:{start:now - 10, end:now + 30 * 86400}}]},
      charge:{object:'charge', id:'ch_site', livemode:false, invoice:'in_site', customer:customerId, currency:'usd',
        paid:true, captured:true, amount_captured:3900, status:'succeeded', amount_refunded:0, disputed:false}},
    ...changes};
}
const binding = (changes = {}) => ({attemptId, requestId, version:0, bound:false, plan:'booked', billing:'monthly',
  priceId:'price_bm', founding:false, ...changes});

function hook({disputes, config = {}, sub = subscription(), lookup = () => ({data:binding()}), session, reconcile = {data:true}, release = {data:true}} = {}) {
  const calls = [];
  const createClient = (url, key) => {
    assert.equal(key, env.SUPABASE_SERVICE_ROLE_KEY);
    return {rpc:async (name, params) => {
      calls.push({name, params});
      if (name === 'rmg_website_billing_version_v1') return lookup(params);
      if (name === 'rmg_website_release_founding_v1') return release;
      assert.equal(name, 'rmg_website_reconcile_subscription_v1');
      return typeof reconcile === 'function' ? reconcile(params) : reconcile;
    }};
  };
  const fetchImpl = async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(options.method, 'GET', 'webhook never writes to Stripe');
    calls.push({path:endpoint.pathname, search:endpoint.search});
    if (endpoint.pathname === '/v1/subscriptions/' + subId) {
      const expanded = endpoint.searchParams.getAll('expand[]');
      const snapshot = structuredClone(sub);
      if (!expanded.includes('items.data.price.currency_options')) delete snapshot.items.data[0].price.currency_options;
      if (!expanded.includes('latest_invoice.charge')) snapshot.latest_invoice.charge = 'ch_site';
      return Response.json(snapshot);
    }
    if (endpoint.pathname === '/v1/charges/ch_site') return Response.json(sub.latest_invoice.charge);
    if (endpoint.pathname === '/v1/invoices/in_site') return Response.json(sub.latest_invoice);
    if (endpoint.pathname === '/v1/disputes' && endpoint.searchParams.get('charge') === 'ch_site' && disputes) return Response.json(disputes);
    if (endpoint.pathname === '/v1/checkout/sessions') return Response.json(session ?? {has_more:false, data:[{object:'checkout.session', livemode:false,
      mode:'subscription', status:'complete', customer:customerId, subscription:subId, client_reference_id:attemptId, currency:'usd', amount_total:3900}]});
    throw Error('unexpected ' + url);
  };
  const run = (payload, {secret, timestamp, header} = {}) => {
    const signed = sign(payload, secret, timestamp);
    return handleWebsiteWebhook(new Request('https://x/api/website-checkout/webhook', {method:'POST',
      headers:{'stripe-signature':header ?? signed.header}, body:signed.raw}),
    {createClient, env:{...env, ...config}, fetchImpl, now:() => now * 1000});
  };
  return {calls, run};
}
const reconciled = calls => calls.filter(call => call.name === 'rmg_website_reconcile_subscription_v1');

test('webhook endpoint subscribes to its own event list and Premium keeps its own', () => {
  assert.deepEqual([...WEBSITE_WEBHOOK_EVENTS].sort(), ['charge.dispute.closed','charge.dispute.created',
    'charge.dispute.updated','charge.refunded','checkout.session.completed','checkout.session.expired',
    'customer.subscription.created','customer.subscription.deleted',
    'customer.subscription.paused','customer.subscription.resumed','customer.subscription.updated',
    'invoice.marked_uncollectible','invoice.paid','invoice.payment_failed','invoice.voided']);
  assert.ok(STRIPE_WEBHOOK_EVENTS.includes('charge.refunded'), 'Premium list unchanged');
});

test('webhook signature: exact bytes, own secret, tolerance and version are enforced before any work', async () => {
  const completed = event('checkout.session.completed', {mode:'subscription', subscription:subId, client_reference_id:attemptId});
  for (const options of [{secret:env.STRIPE_WEBHOOK_SECRET}, {timestamp:now - 301}, {header:'t=' + now + ',v1=' + '0'.repeat(64)}, {header:''}]) {
    const h = hook();
    assert.equal((await h.run(completed, options)).status, 400, JSON.stringify(options));
    assert.equal(h.calls.length, 0);
  }
  const tampered = hook();
  const signed = sign(completed);
  const response = await handleWebsiteWebhook(new Request('https://x', {method:'POST', headers:{'stripe-signature':signed.header},
    body:signed.raw.replace('"livemode":false', '"livemode": false')}), {createClient:() => assert.fail(), env, fetchImpl:() => assert.fail(), now:() => now * 1000});
  assert.equal(response.status, 400);
  for (const bad of [{livemode:true}, {id:'bad'}, {account:'acct_x'}, {object:'other'}]) {
    const h = hook();
    assert.equal((await h.run({...completed, ...bad})).status, 400);
  }
  const versioned = hook();
  assert.equal((await versioned.run({...completed, api_version:'2025-01-01'})).status, 400);
  assert.equal(versioned.calls.length, 0);
  const unsupported = hook();
  assert.equal((await unsupported.run(event('customer.created', {}))).status, 200);
  assert.equal(unsupported.calls.length, 0);
  assert.equal((await hook({config:{RMG_WEBSITE_WEBHOOK_ENABLED:'false'}}).run(completed)).status, 503);
});

test('first payment binds only with a completed Checkout proof and records ids, status and period', async () => {
  const completed = event('checkout.session.completed', {mode:'subscription', subscription:subId, client_reference_id:attemptId});
  const h = hook();
  assert.equal((await h.run(completed)).status, 200);
  assert.deepEqual(h.calls.find(call => call.name === 'rmg_website_billing_version_v1').params,
    {p_attempt_id:attemptId, p_subscription_id:subId, p_live_mode:false});
  assert.deepEqual(reconciled(h.calls)[0].params, {p_attempt_id:attemptId, p_subscription_id:subId, p_customer_id:customerId,
    p_status:'active', p_active:true, p_period_end:new Date((now + 30 * 86400) * 1000).toISOString(),
    p_event_id:completed.id, p_event_created:completed.created, p_expected_version:0, p_live_mode:false});
  for (const session of [{has_more:false, data:[]}, {has_more:false, data:[{object:'checkout.session', livemode:false, mode:'subscription',
    status:'complete', customer:customerId, subscription:subId, client_reference_id:attemptId, currency:'usd', amount_total:0}]},
  {has_more:false, data:[{object:'checkout.session', livemode:false, mode:'subscription', status:'open', customer:customerId,
    subscription:subId, client_reference_id:attemptId, currency:'usd', amount_total:3900}]}]) {
    const unproven = hook({session});
    assert.equal((await unproven.run(completed)).status, 503, 'retry until the checkout is proven');
    assert.equal(reconciled(unproven.calls).length, 0);
  }
  const wrongAttempt = hook({sub:subscription({metadata:{website_attempt_id:'b1b2c3d4-e5f6-4789-8abc-def012345678'}})});
  assert.equal((await wrongAttempt.run(completed)).status, 503);
  assert.equal(reconciled(wrongAttempt.calls).length, 0);
});

test('state transitions: renewals, failures, pauses, wrong plan and cancellation are recorded from a fresh snapshot', async () => {
  const bound = () => ({data:binding({bound:true, version:4})});
  const cases = [
    ['invoice.paid', {subscription:subId}, subscription(), 'active', true],
    ['invoice.payment_failed', {subscription:subId}, subscription({status:'past_due', latest_invoice:{...subscription().latest_invoice, status:'open', amount_remaining:3900}}), 'past_due', false],
    ['customer.subscription.updated', {id:subId, metadata:{website_attempt_id:attemptId}}, subscription({pause_collection:{behavior:'void'}}), 'active', false],
    ['customer.subscription.updated', {id:subId}, subscription({items:{has_more:false, data:[{quantity:1, price:recurring('price_sm','month',1900)}]}}), 'active', false],
    ['customer.subscription.updated', {id:subId}, subscription({items:{has_more:false, data:[{quantity:2, price:recurring('price_bm','month',3900)}]}}), 'active', false],
    ['customer.subscription.updated', {id:subId}, subscription({items:{has_more:false, data:[{quantity:1, price:recurring('price_bm','month',12900)}]}}), 'active', false],
    ['customer.subscription.updated', {id:subId}, subscription({latest_invoice:{...subscription().latest_invoice, paid_out_of_band:true}}), 'active', false],
    ['customer.subscription.deleted', {id:subId}, subscription({status:'canceled'}), 'canceled', false],
    ['customer.subscription.paused', {id:subId}, subscription({status:'paused'}), 'paused', false],
  ];
  for (const [type, object, sub, status, active] of cases) {
    const h = hook({sub, lookup:bound});
    assert.equal((await h.run(event(type, object))).status, 200, type);
    const params = reconciled(h.calls)[0].params;
    assert.equal(params.p_status, status, type);
    assert.equal(params.p_active, active, type + ' ' + JSON.stringify(sub.items.data[0].price.id));
    assert.equal(params.p_expected_version, 4);
    assert.equal(h.calls.some(call => call.path === '/v1/checkout/sessions'), false, 'bound subscriptions skip checkout proof');
  }
  assert.equal(activePeriod(subscription({current_period_end:now - 1}), binding(), false, now), null, 'expired period is not active');
  assert.equal(activePeriod(subscription({cancel_at:now - 1}), binding(), false, now), null);
});

test('foreign subscriptions (Premium or unknown) are acknowledged without writes; races and conflicts are retried', async () => {
  const premiumSub = subscription({metadata:{binding_id:'b76f573a-7e2f-4605-b399-aaa632f08f32'}});
  const foreign = hook({sub:premiumSub, lookup:() => ({data:null})});
  assert.equal((await foreign.run(event('invoice.paid', {subscription:subId}))).status, 200);
  assert.equal(reconciled(foreign.calls).length, 0);
  assert.equal(foreign.calls.filter(call => call.name === 'rmg_website_billing_version_v1').length, 1);
  // Invoice before subscription.created: discover the attempt from subscription metadata.
  let lookups = 0;
  const early = hook({lookup:params => ++lookups === 1 ? {data:null} : (assert.equal(params.p_attempt_id, attemptId), {data:binding()})});
  assert.equal((await early.run(event('invoice.paid', {subscription:subId}))).status, 200);
  assert.equal(reconciled(early.calls).length, 1);
  for (const reconcile of [{error:{code:'40001'}}, {error:{code:'23505'}}, {data:null}]) {
    assert.equal((await hook({reconcile}).run(event('invoice.paid', {subscription:subId}))).status, 503, JSON.stringify(reconcile));
  }
  assert.equal((await hook({lookup:() => ({error:{code:'XX000'}})}).run(event('invoice.paid', {subscription:subId}))).status, 503);
  assert.equal((await hook({sub:subscription({livemode:true})}).run(event('invoice.paid', {subscription:subId}))).status, 503);
  const oneOff = hook();
  assert.equal((await oneOff.run(event('checkout.session.completed', {mode:'payment', subscription:null}))).status, 200);
  assert.equal(oneOff.calls.length, 0);
  const badId = hook();
  assert.equal((await badId.run(event('invoice.paid', {subscription:'sub_../x'}))).status, 503);
  assert.equal(badId.calls.length, 0);
});

test('replayed events are passed through for database de-duplication with the same event id', async () => {
  const seen = new Set();
  const h = hook({lookup:() => ({data:binding({bound:true, version:1})}), reconcile:params => { seen.add(params.p_event_id); return {data:true}; }});
  const paid = event('invoice.paid', {subscription:subId});
  assert.equal((await h.run(paid)).status, 200);
  assert.equal((await h.run(paid)).status, 200);
  assert.deepEqual([...seen], [paid.id]);
  assert.equal(reconciled(h.calls).every(call => call.params.p_event_id === paid.id && call.params.p_event_created === paid.created), true);
});

// ---- Founding guide offer (migration 29) ----

test('founding trial: only the database decides; the trial is sent to Stripe and nothing is due today', async () => {
  const founding = fixture({founding:true});
  const response = await founding.run(checkoutBody);
  assert.deepEqual(await response.json(), {url:'https://checkout.stripe.com/c/pay/cs_test_x'});
  const body = stripeWrites(founding.calls)[0].body;
  assert.equal(body.get('subscription_data[trial_period_days]'), '90');
  assert.equal(body.get('subscription_data[trial_settings][end_behavior][missing_payment_method]'), 'cancel');
  assert.equal(body.get('payment_method_collection'), 'always', 'the card is collected up front');
  assert.equal(body.get('line_items[0][price]'), 'price_bm', 'the trial is on the normal price, not a discounted one');

  const regular = fixture();
  assert.equal((await regular.run(checkoutBody)).status, 200);
  const plain = stripeWrites(regular.calls)[0].body;
  assert.equal(plain.has('subscription_data[trial_period_days]'), false, 'no trial when the database says no spot');
  assert.equal(plain.has('subscription_data[trial_settings][end_behavior][missing_payment_method]'), false);

  // A founding session that would charge today, or a regular session that would not, never reaches the guide.
  assert.equal((await fixture({founding:true, checkoutResult:{amount_subtotal:3900, amount_total:3900}}).run(checkoutBody)).status, 503);
  assert.equal((await fixture({checkoutResult:{amount_subtotal:0, amount_total:0}}).run(checkoutBody)).status, 503);
  // The browser cannot ask for a trial.
  for (const extra of [{founding:true}, {trialDays:90}]) {
    const f = fixture({founding:true});
    assert.equal((await f.run({...checkoutBody, ...extra})).status, 400);
    assert.equal(stripeWrites(f.calls).length, 0);
  }
  // A missing or malformed decision from the database fails closed.
  for (const pinResult of [{data:{priceId:'price_bm'}}, {data:{priceId:'price_bm', founding:'true'}}, {error:{code:'P0002'}}]) {
    const f = fixture({pinResult});
    assert.equal((await f.run(checkoutBody)).status, 503, JSON.stringify(pinResult));
    assert.equal(stripeWrites(f.calls).length, 0);
  }
});

test('founding view: spots left and a reserved spot come from the database; malformed state fails closed', async () => {
  const withFounding = value => fixture({owner:op => ({data:{requestId, businessName:'Reel Co',
    offer:{plan:'booked', billing:'monthly', expiresAt:'2099-01-01T00:00:00Z'}, subscription:null, hasCustomer:false, founding:value}})});
  const reserved = await (await withFounding({cap:10, left:0, reserved:true}).run({operation:'view', requestId})).json();
  assert.deepEqual(reserved.founding, {reserved:true, spotsLeft:0, cap:10, months:3});
  for (const bad of [undefined, null, {cap:10, left:11, reserved:false}, {cap:10, left:-1, reserved:false}, {cap:10, left:2},
    {cap:'10', left:2, reserved:false}]) {
    assert.equal((await withFounding(bad).run({operation:'view', requestId})).status, 503, JSON.stringify(bad));
  }
});

test('founding webhook: a trial counts as active only for a founding attempt with a card on file', async () => {
  const trialEnd = now + 90 * 86400;
  const trialing = (changes = {}) => subscription({status:'trialing', trial_end:trialEnd, current_period_end:trialEnd,
    default_payment_method:'pm_card', latest_invoice:{...subscription().latest_invoice, amount_paid:0}, ...changes});
  const foundingBinding = (changes = {}) => binding({founding:true, ...changes});
  assert.equal(activePeriod(trialing(), foundingBinding(), false, now), new Date(trialEnd * 1000).toISOString());
  assert.equal(activePeriod(trialing(), binding(), false, now), null, 'no free trial for a regular attempt');
  assert.equal(activePeriod(trialing({default_payment_method:null}), foundingBinding(), false, now), null, 'card must be on file');
  assert.equal(activePeriod(trialing({trial_end:now - 1}), foundingBinding(), false, now), null);
  assert.equal(activePeriod(trialing({items:{has_more:false, data:[{quantity:1, price:recurring('price_sm','month',1900)}]}}),
    foundingBinding(), false, now), null, 'trial is on the pinned plan price');
  assert.equal(activePeriod(subscription(), foundingBinding(), false, now) !== null, true, 'after the trial, a paid period is active');

  // First binding proves a $0 Checkout for a founding attempt (and a paid one for a regular attempt).
  const completed = event('checkout.session.completed', {mode:'subscription', subscription:subId, client_reference_id:attemptId});
  const freeSession = {has_more:false, data:[{object:'checkout.session', livemode:false, mode:'subscription', status:'complete',
    customer:customerId, subscription:subId, client_reference_id:attemptId, currency:'usd', amount_total:0}]};
  const h = hook({sub:trialing(), lookup:() => ({data:foundingBinding()}), session:freeSession});
  assert.equal((await h.run(completed)).status, 200);
  const params = reconciled(h.calls)[0].params;
  assert.equal(params.p_status, 'trialing');
  assert.equal(params.p_active, true);
  assert.equal(params.p_period_end, new Date(trialEnd * 1000).toISOString());
  const paidProofForTrial = hook({sub:trialing(), lookup:() => ({data:foundingBinding()})});
  assert.equal((await paidProofForTrial.run(completed)).status, 503, 'a founding attempt must have had nothing due');
  const lookupWithoutFlag = hook({lookup:() => ({data:{...binding(), founding:undefined}})});
  assert.equal((await lookupWithoutFlag.run(completed)).status, 503, 'binding must say whether it is a founding attempt');
});

test('expired Checkout sessions hand their founding spot back through the signed webhook', async () => {
  const expired = event('checkout.session.expired', {object:'checkout.session', mode:'subscription', status:'expired',
    client_reference_id:attemptId, metadata:{website_attempt_id:attemptId}});
  const h = hook();
  assert.equal((await h.run(expired)).status, 200);
  assert.deepEqual(h.calls, [{name:'rmg_website_release_founding_v1', params:{p_attempt_id:attemptId, p_live_mode:false}}]);
  const nothingHeld = hook({release:{data:false}});
  assert.equal((await nothingHeld.run(expired)).status, 200);
  for (const release of [{error:{code:'XX000'}}, {data:null}]) {
    assert.equal((await hook({release}).run(expired)).status, 503, 'retry until the release is recorded');
  }
  for (const object of [{mode:'subscription',status:'expired',client_reference_id:attemptId},
    {mode:'payment', status:'expired', client_reference_id:attemptId},
    {mode:'subscription', status:'open', client_reference_id:attemptId}, {mode:'subscription', status:'expired', client_reference_id:'x'}]) {
    const ignored = hook();
    assert.equal((await ignored.run(event('checkout.session.expired', object))).status, 200);
    assert.equal(ignored.calls.length, 0, JSON.stringify(object));
  }
  const wrongVersion = hook();
  assert.equal((await wrongVersion.run({...expired, api_version:'2025-01-01'})).status, 400);
  assert.equal(wrongVersion.calls.length, 0);
});

test('missing website bindings request redelivery, known historical subscriptions are harmless', async () => {
  const paid = event('invoice.paid', {subscription:subId});
  const missing = hook({lookup:() => ({data:null})});
  assert.equal((await missing.run(paid)).status, 503);
  assert.equal(reconciled(missing.calls).length, 0);
  const old = hook({lookup:() => ({data:{superseded:true}})});
  assert.equal((await old.run(paid)).status, 200);
  assert.equal(old.calls.length, 1);
  const broken = subscription();
  delete broken.items.data[0].price.currency_options;
  const h = hook({sub:broken});
  assert.equal((await h.run(paid)).status, 503);
  assert.equal(reconciled(h.calls).length, 0);
});

const bound = () => ({data:binding({bound:true, version:5})});
test('a regular renewal must cover the current term in full, even on a delayed paid event', async () => {
  for (const change of [
    s => {s.latest_invoice.amount_paid=0}, s => {s.latest_invoice.charge=null},
    s => {s.latest_invoice.charge.captured=false}, s => {s.latest_invoice.charge.amount_captured=1},
    s => {s.latest_invoice.charge.amount_refunded=1}, s => {s.latest_invoice.lines.data[0].period.start--},
    s => {s.latest_invoice.lines.data[0].proration=true}, s => {s.latest_invoice.lines.data[0].price.id='price_other'},
  ]) {
    const sub=subscription();
    change(sub);
    const h=hook({sub,lookup:bound});
    assert.equal((await h.run(event('invoice.paid',{subscription:subId}))).status,200);
    assert.equal(reconciled(h.calls)[0].params.p_active,false,String(change));
  }
});

test('annual renewal uses the pinned yearly amount and caps coverage at scheduled cancellation', async () => {
  const sub=subscription({cancel_at:now+1234,current_period_end:now+365*86400});
  sub.items.data[0].price=catalog.price_sa;
  const invoice=sub.latest_invoice, line=invoice.lines.data[0];
  line.price.id='price_sa';
  line.period.end=sub.current_period_end;
  invoice.amount_paid=invoice.charge.amount_captured=line.amount=19000;
  const h=hook({sub,lookup:()=>({data:binding({bound:true,plan:'starter',billing:'annual',priceId:'price_sa'})})});
  assert.equal((await h.run(event('invoice.payment_failed',{subscription:subId}))).status,200);
  const result=reconciled(h.calls)[0].params;
  assert.equal(result.p_active,true);
  assert.equal(result.p_period_end,new Date(sub.cancel_at*1000).toISOString());
});

test('refund and dispute events reconcile the current charge, including a won dispute and stale refund',async()=>{
  for(const [type,refund,status,active] of [
    ['charge.refunded',3900,null,false],['charge.refunded',0,null,true],
    ['charge.dispute.created',0,'needs_response',false],['charge.dispute.closed',0,'lost',false],
    ['charge.dispute.closed',0,'won',true],['charge.dispute.updated',0,'under_review',false],
  ]){
    const sub=subscription();
    Object.assign(sub.latest_invoice.charge,{amount_refunded:refund,disputed:Boolean(status)});
    const h=hook({lookup:bound,sub,disputes:{has_more:false,data:[{status,charge:'ch_site',livemode:false}]}});
    assert.equal((await h.run(event(type,status?{charge:'ch_site'}:{invoice:'in_site'}))).status,200,type);
    assert.equal(reconciled(h.calls)[0].params.p_active,active,type);
  }
  const foreign=hook();
  assert.equal((await foreign.run(event('charge.refunded',{invoice:null}))).status,200);
  assert.equal(foreign.calls.length,0);
});

test('half-enabled configurations preserve billing access and never create a new checkout',async()=>{
  for(const config of [{RMG_WEBSITE_WEBHOOK_ENABLED:undefined},{RMG_WEBSITE_CHECKOUT_ENABLED:undefined},
    {STRIPE_WEBSITE_BOOKED_ANNUAL_PRICE_ID:undefined}]){
    const h=fixture({config});
    assert.equal((await h.run(offerBody)).status,503);
    assert.equal((await h.run(checkoutBody)).status,503);
    assert.equal((await (await h.run({operation:'view',requestId})).json()).canPay,false);
    assert.equal(stripeWrites(h.calls).length,0);
    assert.equal((await h.run({operation:'portal',requestId})).status,200);
  }
  const h=hook({config:{RMG_WEBSITE_CHECKOUT_ENABLED:undefined},lookup:bound});
  assert.equal((await h.run(event('invoice.paid',{subscription:subId}))).status,200);
  assert.equal(reconciled(h.calls).length,1);
});

test('signature covers the full byte stream and rejects over-limit input before any side effect',async()=>{
  const raw=JSON.stringify(event('customer.created',{name:'café'}),null,2);
  const h=hook();
  assert.equal((await h.run(raw)).status,200);
  assert.equal((await h.run(raw,{timestamp:now+301})).status,400);
  assert.equal((await h.run(raw+' '.repeat(1024*1024))).status,400);
  assert.equal(h.calls.length,0);
});
