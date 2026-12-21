import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {premiumMode} from '../../lib/guide-premium/deployment.mjs';
import {handleBilling} from '../../lib/guide-premium/billing.mjs';
import {handleStripeWebhook} from '../../lib/guide-premium/webhook.mjs';
import {billingEnabled, portalEnabled, portalLoginUrl} from '../../lib/guide-premium/stripe.mjs';

const env = {
  RMG_PREMIUM_BILLING_ENABLED:'true', RMG_PREMIUM_WEBHOOK_ENABLED:'true', NEXT_PUBLIC_SUPABASE_URL:'http://localhost:9876',
  NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-public', SUPABASE_SERVICE_ROLE_KEY:'fixture-service',
  NEXT_PUBLIC_SITE_URL:'https://guides.example', STRIPE_SECRET_KEY:'sk_test_fixture',
  STRIPE_WEBHOOK_SECRET:'whsec_fixture', STRIPE_PREMIUM_ANNUAL_PRICE_ID:'price_annual',
};
const bindingId = 'b76f573a-7e2f-4605-b399-aaa632f08f32';
const actorId = '57578464-b87f-4144-b3bb-8bccfd086ce6';
const customerId = 'cus_example';
const subId = 'sub_example';
const sourceId = 'wa-1234';
const source = sourceId + '@claim:' + 'f'.repeat(64);
const owner = {action:'checkout', jurisdiction:'WA', sourceId};
const timestamp = 1710000000;
const end = timestamp + 365 * 86400;
const expiresAt = new Date(Date.now() + 23 * 3600000).toISOString();
const price = {
  id:'price_annual', object:'price', active:true, livemode:false, type:'recurring',
  currency:'usd', billing_scheme:'per_unit', currency_options:null,
  recurring:{interval:'year', interval_count:1, usage_type:'licensed'}, unit_amount:1999,
};

function billingFixture({config = {}, user = {id:actorId,email_confirmed_at:'today', is_anonymous:false},
  rpcResult = {data:{bindingId, expiresAt, customerId, liveMode:false}}, priceResult = price,
  checkoutResult = {}, portalResult = {}, enabled = true,
  sessionPage, sessionDetail, pinResult, retireResult = {data:true}} = {}) {
  const calls = [];
  const createClient = (url, key, opts) => {
    if (key === env.SUPABASE_SERVICE_ROLE_KEY) {
      assert.equal(opts.global, undefined);
      return {rpc:async (name,params) => {
        calls.push({name,params});
        if (name === 'rmg_pin_premium_price_v1') return pinResult ?? {data:params.p_price_id};
        assert.equal(name,'rmg_expire_premium_checkout_v1');
        return retireResult;
      }};
    }
    assert.equal(key, env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    assert.equal(opts.global.headers.Authorization, 'Bearer ownerToken');
    return {auth:{getUser:async token => {
      assert.equal(token, 'ownerToken');
      calls.push('auth'); return {data:{user}};
    }}, rpc:async (name, params) => {
      calls.push({name,params}); return typeof rpcResult === 'function' ? rpcResult() : rpcResult;
    }};
  };
  const fetchImpl = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://api.stripe.com');
    assert.equal(options.headers.Authorization, 'Bearer ' + (config.STRIPE_SECRET_KEY ?? env.STRIPE_SECRET_KEY));
    const endpoint = new URL(url);
    assert.equal(options.headers['Stripe-Version'], '2024-06-20');
    calls.push({path:new URL(url).pathname, ...options});
    if (sessionPage && options.method === 'GET' && new URL(url).pathname.endsWith('/checkout/sessions')) {
      return Response.json(sessionPage(new URL(url).searchParams));
    }
    if (sessionDetail && endpoint.pathname.startsWith('/v1/checkout/sessions/')) {
      assert.equal(endpoint.searchParams.get('expand[]'), 'line_items');
      return Response.json(sessionDetail);
    }
    if (endpoint.pathname.startsWith('/v1/prices/')) {
      assert.equal(endpoint.searchParams.get('expand[]'), 'currency_options');
      return Response.json(typeof priceResult === 'function' ? priceResult(endpoint.pathname.split('/').at(-1)) : priceResult);
    }
    if (url.endsWith('/billing_portal/sessions')) return Response.json({
      customer:customerId, livemode:false, url:'https://billing.stripe.com/p/session/test', ...portalResult,
    });
    if (typeof checkoutResult === 'function') return checkoutResult(options);
    return Response.json({url:'https://checkout.stripe.com/c/pay/test', livemode:false,
      mode:'subscription', status:'open', currency:'usd', amount_subtotal:1999, amount_total:1999,
      client_reference_id:options.body.get('client_reference_id'), ...checkoutResult});
  };
  return {calls, run:(body = owner, bearer = true) => handleBilling(new Request('https://spoof.example/api', {
    method:'POST', headers:{'Content-Type':'application/json', ...(bearer && {Authorization:'Bearer ownerToken'})},
    body:JSON.stringify(body),
  }), {createClient, env:{...env,...config}, pilotEnabled:enabled,
    resolveSource:(jurisdiction, id) => jurisdiction === 'WA' && id === sourceId ? source : null, fetchImpl})};
}

test('owner checkout fixes listing, plan and return URL on the server and retries with one Stripe session key', async () => {
  const {run, calls} = billingFixture();
  const responses = await Promise.all([run(), run()]);
  for (const response of responses) assert.deepEqual(await response.json(), {url:'https://checkout.stripe.com/c/pay/test'});
  const rpc = calls.filter(call => call.name === 'rmg_premium_owner_v1');
  const pins = calls.filter(call => call.name === 'rmg_pin_premium_price_v1');
  assert.equal(pins.length, 2);
  for (const call of pins) assert.deepEqual(call.params,{p_binding_id:bindingId,p_actor_id:actorId,p_price_id:price.id,p_live_mode:false});
  for (const call of rpc) assert.deepEqual(call, {name:'rmg_premium_owner_v1', params:{
    p_action:'checkout', p_jurisdiction:'WA', p_source_id:source,
  }});
  const sessions = calls.filter(call => call.path?.endsWith('/checkout/sessions'));
  assert.equal(sessions.length, 2);
  for (const call of sessions) {
    assert.equal(call.headers['Idempotency-Key'], 'rmg-premium-annual-' + bindingId);
    assert.deepEqual(Object.fromEntries(call.body), {
      mode:'subscription', 'line_items[0][price]':price.id, 'line_items[0][quantity]':'1', 'payment_method_types[0]':'card',
      client_reference_id:bindingId, 'subscription_data[metadata][binding_id]':bindingId,
      cancel_url:'https://guides.example/claim/wa-1234/checkout-return?premium=cancelled', success_url:'https://guides.example/claim/wa-1234/checkout-return?premium=return',
      expires_at:String(Math.floor(Date.parse(expiresAt) / 1000)),currency:'usd','adaptive_pricing[enabled]':'false',
    });
  }
});

test('owner, identity, immutable annual price, disabled/test and hosted redirect boundaries', async () => {
  for (const [setup, body, status] of [
    [{user:{is_anonymous:true,email_confirmed_at:'now'}},owner,401],
    [{user:{}},owner,401], [{rpcResult:{error:{code:'42501'}}},owner,403],
    [{rpcResult:{error:{code:'23505'}}},owner,409],
    [{rpcResult:{data:{bindingId,expiresAt,liveMode:true}}},owner,503],
    [{},{...owner,sourceId:'wa-99999'},403],
    [{},{...owner,metadata:{binding_id:bindingId}},400], [{},{...owner,price:'price_other'},400],
    [{config:{STRIPE_SECRET_KEY:'sk_live_fixture'}},owner,503],
    [{config:{RMG_PREMIUM_BILLING_ENABLED:undefined}},owner,503], [{config:{RMG_PREMIUM_WEBHOOK_ENABLED:undefined}},owner,503],
    [{pinResult:{data:null}},owner,503],
    [{config:{VERCEL_TARGET_ENV:'production'}},owner,503], [{config:{VERCEL_ENV:'production'}},owner,503],
    [{enabled:false},owner,503],
    [{priceResult:{...price,active:false}},owner,503],
    [{priceResult:{...price,livemode:true}},owner,503],
    [{priceResult:{...price,unit_amount:0}},owner,503],
    [{priceResult:{...price,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}},owner,503],
  ]) {
    const fixture = billingFixture(setup);
    assert.equal((await fixture.run(body)).status, status);
    assert.equal(fixture.calls.some(call => call.method === 'POST'), false);
  }
  const unauthenticated = billingFixture();
  assert.equal((await unauthenticated.run(owner, false)).status, 401);
  assert.equal(unauthenticated.calls.length, 0);
  assert.equal((await billingFixture({checkoutResult:{url:'https://other.example/checkout'}}).run()).status, 503);
});

test('portal uses only the customer from the current approved owner binding', async () => {
  const {calls, run} = billingFixture();
  assert.deepEqual(await (await run({...owner,action:'portal'})).json(), {url:'https://billing.stripe.com/p/session/test'});
  assert.deepEqual(Object.fromEntries(calls.at(-1).body), {customer:customerId,return_url:'https://guides.example/claim/wa-1234'});
  assert.equal((await run({...owner,action:'portal',customerId:'cus_other'})).status, 400);
  assert.equal((await billingFixture({portalResult:{customer:'cus_other'}}).run({...owner,action:'portal'})).status, 503);
});

function subscription() {
  return {
    object:'subscription', id:subId, customer:customerId, status:'active', livemode:false, pause_collection:null,
    collection_method:'charge_automatically', metadata:{binding_id:bindingId}, current_period_start:timestamp - 60, current_period_end:end,
    items:{has_more:false, data:[{id:'si_one',price:{...structuredClone(price), unit_amount:2500},quantity:1}]},
    latest_invoice:{
      id:'in_paid',object:'invoice',livemode:false,subscription:subId,customer:customerId,status:'paid',
      paid_out_of_band:false, amount_paid:2500,amount_remaining:0,
      charge:{id:'ch_paid',object:'charge',livemode:false,customer:customerId,invoice:'in_paid',status:'succeeded',
        paid:true,captured:true,amount_refunded:0,disputed:false},
      lines:{data:[{type:'subscription',subscription_item:'si_one',price:{id:price.id},proration:false,
        amount:2500,quantity:1,period:{start:timestamp - 60,end}}]},
    },
  };
}
function event(type = 'customer.subscription.updated', object = {id:subId,metadata:{binding_id:bindingId}}) {
  return {id:'evt_record',object:'event',created:timestamp - 5,type,api_version:'2024-06-20',livemode:false,data:{object}};
}
function signedRequest(data, options = {}) {
  const body = JSON.stringify(data, null, 2);
  const time = options.time ?? timestamp;
  const hash = createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update(time + '.').update(body).digest('hex');
  return new Request('https://guides.example/api', {method:'POST',body:options.tampered ? body + ' ' : body,
    headers:{'Stripe-Signature':options.signature ?? ('t=' + time + ',v1=' + '0'.repeat(64) + ',v1=' + hash)}});
}
function webhookFixture({sub = subscription(), versionResult = {data:{bindingId,priceId:price.id,version:0}},
  applyResult = {data:true}, sessionResult = {}, config = {}, disputes = [],
  eventInvoice = sub.latest_invoice, invoicePage, invoiceLines, fetchStatus = 200} = {}) {
  const calls = [];
  const createClient = (url, key, opts) => {
    assert.equal(key, env.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(opts.global, undefined);
    return {rpc:async (name, params) => {
      calls.push({name,params});
      return name === 'rmg_premium_reconcile_version_v1' ?
        (typeof versionResult === 'function' ? versionResult(params) : versionResult) : applyResult;
    }};
  };
  const fetchImpl = async (address) => {
    const url = new URL(address);
    calls.push({path:url.pathname});
    if (fetchStatus !== 200) return new Response(null, {status:fetchStatus});
    if (url.pathname === '/v1/checkout/sessions') return Response.json({has_more:false,data:[{
      object:'checkout.session',livemode:false,mode:'subscription',status:'complete',subscription:subId,
      customer:customerId, client_reference_id:bindingId, ...sessionResult,
    }]});
    if (url.pathname === '/v1/disputes') return Response.json({has_more:false,data:disputes});
    if (url.pathname === '/v1/charges/ch_paid') return Response.json(eventInvoice.charge);
    if (url.pathname === '/v1/invoices/' + eventInvoice.id) return Response.json(eventInvoice);
    if (url.pathname === '/v1/invoices' && invoicePage) {
      assert.equal(url.searchParams.get('subscription'), subId);
      assert.equal(url.searchParams.get('customer'), customerId);
      assert.equal(url.searchParams.get('status'), null);
      assert.equal(url.searchParams.get('limit'),'25');
      assert.equal(url.searchParams.get('expand[]'),'data.charge');
      return Response.json(invoicePage(url.searchParams.get('starting_after')));
    }
    if (url.pathname.endsWith('/lines') && invoiceLines) {
      assert.equal(url.searchParams.get('limit'),'100');
      return Response.json(invoiceLines(url.pathname.split('/').at(-2)));
    }
    assert.equal(url.pathname, '/v1/subscriptions/' + subId);
    assert.equal(url.searchParams.get('expand[]'), 'latest_invoice.charge');
    return Response.json(sub);
  };
  return {calls, run:(data = event(), options = {}) => handleStripeWebhook(signedRequest(data,options), {
    createClient,env:{...env,...config},fetchImpl,now:() => timestamp * 1000,
  })};
}

test('signed webhook reads a current snapshot after binding version, proves first checkout and records the paid period', async () => {
  const {calls, run} = webhookFixture();
  assert.equal((await run(event('customer.subscription.updated',{id:subId,status:'canceled',metadata:{binding_id:bindingId}}))).status, 200);
  assert.deepEqual(calls.map(call => call.path || call.name), [
    'rmg_premium_reconcile_version_v1','/v1/subscriptions/' + subId,'/v1/checkout/sessions','rmg_reconcile_premium_subscription_v1',
  ]);
  assert.deepEqual(calls.at(-1).params, {p_binding_id:bindingId,p_subscription_id:subId,p_customer_id:customerId,
    p_event_id:'evt_record',p_event_created:timestamp-5,p_expected_version:0,p_active:true,
    p_valid_until:new Date(end * 1000).toISOString(),p_terminal:false,p_live_mode:false});
});

test('raw signature, tolerance, mode, webhook version, and unsupported events do not invoke reconciliation', async () => {
  for (const [data, options, setup, status] of [
    [event(),{tampered:true},{},400], [event(),{signature:'v1=xxx'},{},400],
    [event(),{time:timestamp - 301},{},400], [event(),{time:timestamp + 301},{},400],
    [{...event(),livemode:true},{},{},400], [{...event(),account:'acct_other'},{},{},400],
    [{...event(),api_version:'other'},{},{},400], [event('invoice.created',{}),{},{},200],
    [event(),{},{config:{RMG_PREMIUM_WEBHOOK_ENABLED:undefined}},503], [event(),{},{config:{VERCEL_ENV:'production'}},503],
    [event(),{},{config:{STRIPE_SECRET_KEY:'sk_live_fixture'}},503],
  ]) {
    const {calls,run} = webhookFixture(setup);
    assert.equal((await run(data, options)).status, status);
    assert.deepEqual(calls, []);
  }
});

test('retryable Stripe/CAS failures, missing checkout proof, discovery, duplicate and stale receipt handling', async () => {
  assert.equal((await webhookFixture({fetchStatus:503}).run()).status,503);
  assert.equal((await webhookFixture({applyResult:{error:{code:'40001'}}}).run()).status,503);
  for (const sessionResult of [{status:'open'},{customer:'cus_other'},{client_reference_id:'another'}]) {
    const {calls,run} = webhookFixture({sessionResult});
    assert.equal((await run()).status,503);
    assert.equal(calls.some(call => call.name === 'rmg_reconcile_premium_subscription_v1'), false);
  }
  const {run, calls} = webhookFixture({
    versionResult:({p_binding_id}) => ({data:p_binding_id ? {bindingId,priceId:price.id,version:0} : null}),
  });
  assert.equal((await run(event('invoice.paid',{subscription:subId}))).status,200);
  assert.equal(calls.filter(call => call.name === 'rmg_premium_reconcile_version_v1').length,2);
  for (const data of [false,true]) {
    const repeat = webhookFixture({applyResult:{data},versionResult:{data:{bindingId,priceId:price.id,version:3}}});
    assert.equal((await repeat.run()).status,200);
    assert.equal(repeat.calls.at(-1).params.p_expected_version,3);
  }
});

test('terminal status, failed invoices, wrong plans or bindings, stale periods, refunds and disputes remove access', async () => {
  for (const mutate of [
    sub => {sub.status='canceled'}, sub => {sub.status='incomplete_expired'}, sub => {sub.status='past_due'},
    sub => {sub.metadata={}}, sub => {sub.items.data[0].price.id='price_another'}, sub => {sub.pause_collection={behavior:'void'}},
    sub => {sub.latest_invoice.amount_paid=0}, sub => {sub.latest_invoice.status='open'},
    sub => {sub.latest_invoice.paid_out_of_band=true}, sub => {sub.latest_invoice.charge.customer='cus_other'},
    sub => {sub.latest_invoice.lines.data[0].period.end=timestamp}, sub => {sub.latest_invoice.charge.amount_refunded=1},
    sub => {sub.latest_invoice.charge.disputed=true},
  ]) {
    const sub = subscription(); mutate(sub);
    const {calls,run} = webhookFixture({sub,versionResult:{data:{bindingId,priceId:price.id,version:4}}});
    assert.equal((await run(event('invoice.payment_succeeded',{subscription:subId}))).status,200);
    const params = calls.at(-1).params;
    assert.equal(params.p_active,false); assert.equal(params.p_valid_until,null);
    assert.equal(params.p_terminal,['canceled','incomplete_expired'].includes(sub.status));
  }
  const sub = subscription(); sub.cancel_at = timestamp + 60;
  const scheduled = webhookFixture({sub});
  await scheduled.run();
  assert.equal(scheduled.calls.at(-1).params.p_valid_until,new Date(sub.cancel_at * 1000).toISOString());
});

test('refund and dispute events reconcile their invoice subscription and verify the current charge outcome', async () => {
  const sub = subscription(); sub.latest_invoice.charge.amount_refunded = 10;
  const refund = webhookFixture({sub});
  await refund.run(event('charge.refunded',{invoice:'in_paid'}));
  assert.equal(refund.calls.at(-1).params.p_active,false);
  sub.latest_invoice.charge.amount_refunded = 0;
  sub.latest_invoice.charge.disputed = true;
  for (const [status, active] of [['won',true],['lost',false],['needs_response',false]]) {
    const {calls, run} = webhookFixture({sub,disputes:[{charge:'ch_paid',livemode:false,status}]});
    assert.equal((await run(event('charge.dispute.closed',{charge:'ch_paid'}))).status,200);
    assert.equal(calls.at(-1).params.p_active,active);
  }
});

test('an expired reservation rotates only after proving the entire Checkout creation window has no completed/open session', async () => {
  const old = new Date(Date.now() - 3600000).toISOString();
  const nextId = bindingId.replace(/^b/,'c');
  const expiredBinding = {data:{bindingId,expiresAt:old,liveMode:false}};
  const another = {id:'cs_test_another',object:'checkout.session',livemode:false,client_reference_id:nextId,status:'complete'};
  for (const expected of ['complete','open','expired','absent','incomplete','racing']) {
    let reads = 0;
    let pages = 0;
    const {calls,run} = billingFixture({
      rpcResult:() => ++reads === 1 ? expiredBinding : {data:{bindingId:nextId,expiresAt,liveMode:false}},
      retireResult:{data:expected !== 'racing'},
      sessionPage:query => {
        pages++;
        const deadline = Math.floor(Date.parse(old)/1000);
        assert.equal(query.get('created[gte]'),String(deadline - 23*3600 - 300));
        assert.equal(query.get('created[lte]'),String(deadline + 300));
        if (!query.has('starting_after') || expected === 'incomplete') return {data:[another],has_more:true};
        const data = expected === 'absent' ? [] : [{...another,client_reference_id:bindingId,status:expected === 'racing' ? 'expired' : expected}];
        return {data,has_more:false};
      },
    });
    const response = await run();
    if (expected === 'expired' || expected === 'absent') {
      assert.equal(response.status,200);
      assert.equal(calls.filter(call => call.name === 'rmg_premium_owner_v1').length,2);
      assert.deepEqual(calls.find(call => call.name === 'rmg_expire_premium_checkout_v1').params,
        {p_binding_id:bindingId,p_live_mode:false});
      assert.equal(calls.at(-1).body.get('client_reference_id'),nextId);
    } else {
      assert.equal(response.status,expected === 'incomplete' ? 503 : 409);
      assert.equal(calls.some(call => call.method === 'POST'),false);
      assert.equal(calls.some(call => call.name === 'rmg_expire_premium_checkout_v1'),expected === 'racing');
    }
    assert.equal(pages, expected === 'incomplete' ? 5 : 2);
  }
});

test('the public Billing link accepts only the sandbox portal login and works without claim or database access', () => {
  const origin = 'https://billing.stripe.com';
  const path = '/p/login/test_fixture';
  const url = origin + path;
  const config = {RMG_PREMIUM_BILLING_ENABLED:'true', STRIPE_SECRET_KEY:'sk_test_fixture', STRIPE_TEST_BILLING_PORTAL_LOGIN_URL:url};
  assert.equal(portalLoginUrl(config,true),url);
  assert.equal(portalLoginUrl(config,false),null);
  assert.equal(portalLoginUrl({...config,RMG_PREMIUM_BILLING_ENABLED:undefined},true),url);
  for (const override of [
    {STRIPE_SECRET_KEY:undefined},
    {STRIPE_SECRET_KEY:'sk_live_fixture'}, {VERCEL_ENV:'production'}, {VERCEL_TARGET_ENV:'production'},
  ]) assert.equal(portalLoginUrl({...config,...override},true),null);
  for (const value of [
    undefined, '', origin + '/p/login/live_id', origin + '/p/login/fixture', origin + '/p/session/test_fixture',
    'http://billing.stripe.com' + path, 'https://billing.stripe.com.example.org' + path,
    'https://billing.stripe.com@other.example.org' + path, 'https://user@billing.stripe.com' + path,
    origin + ':443' + path, url + '?prefilled_email=fixture', url + '#extra', url + '/', url + '\n',
    origin + '/p/login/test_', origin + '/p/login/test_%2fother',
  ]) assert.equal(portalLoginUrl({...config,STRIPE_TEST_BILLING_PORTAL_LOGIN_URL:value},true),null);
});

test('price rotation respects a pending reservation, concurrent first-price selection and the original idempotency key', async () => {
  const oldId = 'price_founding';
  const nextId = 'price_new';
  const priceResult = id => ({...price,id,active:id === nextId});
  for (const existing of [true,false]) {
    const {calls,run} = billingFixture({
      config:{STRIPE_PREMIUM_ANNUAL_PRICE_ID:nextId}, priceResult, pinResult:{data:oldId},
      rpcResult:{data:{bindingId,expiresAt,liveMode:false,priceId:existing ? oldId : null}},
    });
    assert.equal((await run()).status,200);
    assert.deepEqual(calls.find(call => call.name === 'rmg_pin_premium_price_v1').params, {
      p_binding_id:bindingId,p_actor_id:actorId,p_price_id:existing ? oldId : nextId,p_live_mode:false,
    });
    assert.equal(calls.at(-1).body.get('line_items[0][price]'),oldId);
    assert.equal(calls.at(-1).headers['Idempotency-Key'],'rmg-premium-annual-' + bindingId);
  }
});

test('initial and renewal webhooks honor the immutable price while sales and publishing are paused', async () => {
  const paused = {RMG_PREMIUM_BILLING_ENABLED:'false',RMG_PREMIUM_BOOKING_ENABLED:'false',
    STRIPE_PREMIUM_ANNUAL_PRICE_ID:undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY:undefined};
  for (const version of [0,6]) {
    for (const [pinned, eligible] of [[price.id,true],['price_different',false],[null,false]]) {
      const sub = subscription();
      sub.items.data[0].price.active = false; // Archived founding rate still belongs to this subscriber.
      sub.metadata.price_id = price.id; // Provider metadata cannot override a mismatched/missing pin.
      const {calls,run} = webhookFixture({config:paused,sub,versionResult:{data:{bindingId,version,priceId:pinned}}});
      assert.equal((await run(event('invoice.paid',{subscription:subId}))).status,200);
      assert.equal(calls.at(-1).params.p_active,eligible);
    }
  }
  const changed = webhookFixture({config:{STRIPE_PREMIUM_ANNUAL_PRICE_ID:'price_new'},versionResult:{data:{bindingId,version:5,priceId:price.id}}});
  assert.equal((await changed.run()).status,200);
  assert.equal(changed.calls.at(-1).params.p_active,true);
  for (const type of ['charge.refunded','customer.subscription.deleted']) {
    const sub = subscription();
    if (type === 'charge.refunded') sub.latest_invoice.charge.amount_refunded = sub.latest_invoice.amount_paid;
    else sub.status = 'canceled';
    const {calls,run} = webhookFixture({sub,config:paused,versionResult:{data:{bindingId,version:2,priceId:price.id}}});
    assert.equal((await run(event(type, type === 'charge.refunded' ? {invoice:'in_paid'} : {id:subId}))).status,200);
    assert.equal(calls.at(-1).params.p_active,false);
    assert.equal(calls.at(-1).params.p_terminal,type === 'customer.subscription.deleted');
  }
});

function adjustment(id = 'in_adjust') {
  return {id,object:'invoice',customer:customerId,subscription:subId,livemode:false,billing_reason:'subscription_update',
    status:'paid',amount_due:0,amount_paid:0,amount_remaining:0,charge:null,lines:{has_more:false,data:[
      {type:'invoiceitem',proration:false,amount:0}, {type:'subscription',proration:true,amount:-20},
    ]}};
}

test('one-off adjustments and zero-dollar add-on invoices preserve a separately paid annual term', async () => {
  const sub = subscription();
  const annual = sub.latest_invoice;
  for (const latest of [adjustment(),{...adjustment(),billing_reason:'subscription_cycle',lines:{has_more:false,data:[
    {type:'subscription',subscription_item:'si_addon',price:{id:'price_extra',unit_amount:0},amount:0,proration:false},
  ]}}]) {
    sub.latest_invoice = latest;
    const {calls,run} = webhookFixture({sub,eventInvoice:annual,invoicePage:cursor => {
      if (cursor === 'in_adjust') return {data:[adjustment('in_mid')],has_more:true};
      assert.equal(cursor,'in_mid'); return {data:[annual],has_more:false};
    }});
    assert.equal((await run(event('invoice.paid',{subscription:subId}))).status,200);
    assert.equal(calls.at(-1).params.p_active,true);
    assert.equal(calls.at(-1).params.p_valid_until,new Date(end * 1000).toISOString());
    assert.equal(calls.filter(call => call.path === '/v1/invoices').length,2);
  }
});

test('refunded, disputed, failed and free annual renewals outrank any older paid invoice after adjustments', async () => {
  for (const kind of ['refund','dispute','open','free','previousTerm','differentPrice','differentCustomer','differentSubscription']) {
    const sub = subscription(); const annual = sub.latest_invoice;
    const older = structuredClone(annual);
    older.id = 'in_previous'; older.charge.invoice = older.id;
    older.lines.data[0].period = {start:sub.current_period_start - 1000000,end:sub.current_period_start};
    annual.billing_reason = 'subscription_cycle';
    if (kind === 'refund') annual.charge.amount_refunded=annual.amount_paid;
    if (kind === 'dispute') annual.charge.disputed=true;
    if (kind === 'open') {annual.status='open'; annual.charge=null; annual.amount_paid=0;}
    if (kind === 'free') {annual.lines.data[0].amount=0; annual.amount_paid=0;}
    if (kind === 'previousTerm') annual.lines.data[0].period = older.lines.data[0].period;
    if (kind === 'differentPrice') annual.lines.data[0].price.id='price_another';
    if (kind === 'differentCustomer') annual.customer='cus_another';
    if (kind === 'differentSubscription') annual.subscription='sub_another';
    sub.latest_invoice = adjustment();
    const previousInvoice = subscription().latest_invoice;
    previousInvoice.id = 'in_superseded'; previousInvoice.charge.invoice = previousInvoice.id;
    const snapshot = webhookFixture({sub,eventInvoice:annual,invoicePage:() => ({data:[annual,previousInvoice,older],has_more:true}),
      disputes:[{charge:'ch_paid',livemode:false,status:'needs_response'}]});
    const trigger = kind === 'refund' ? event('charge.refunded',{invoice:'in_paid'}) :
      kind === 'dispute' ? event('charge.dispute.created',{charge:'ch_paid'}) : event();
    assert.equal((await snapshot.run(trigger)).status,200);
    assert.equal(snapshot.calls.at(-1).params.p_active,false,kind);
    assert.equal(snapshot.calls.filter(call => call.path === '/v1/invoices').length,1);
  }
});

test('invoice history and line expansion have fixed budgets and incomplete evidence cannot grant access', async () => {
  const sub = subscription(); const annual = sub.latest_invoice;
  sub.latest_invoice = adjustment();
  let pages=0;
  const exhausted = webhookFixture({sub,invoicePage:() => ({data:[adjustment('in_adjust' + (++pages))],has_more:true})});
  assert.equal((await exhausted.run()).status,200); assert.equal(pages,2);
  assert.equal(exhausted.calls.at(-1).params.p_active,false);

  sub.latest_invoice.lines.has_more = true;
  for (const [allLines,active] of [[annual.lines.data,true], [sub.latest_invoice.lines.data,false]]) {
    sub.latest_invoice = active ? {...annual,lines:{data:[],has_more:true}} : adjustment();
    sub.latest_invoice.lines.has_more = true;
    const snapshot = webhookFixture({sub,invoiceLines:() => ({data:allLines,has_more:true})});
    assert.equal((await snapshot.run()).status,200);
    assert.equal(snapshot.calls.at(-1).params.p_active,active);
    assert.equal(snapshot.calls.filter(call => call.path?.endsWith('/lines')).length,1);
  }
  sub.latest_invoice = adjustment(); sub.latest_invoice.lines.has_more=true;
  const more = {...adjustment('in_second'),lines:{data:[],has_more:true}};
  const third = {...adjustment('in_third'),lines:{data:[],has_more:true}};
  const limited = webhookFixture({sub,invoicePage:() => ({data:[more,third,annual],has_more:false}),
    invoiceLines:() => ({data:[],has_more:false})});
  assert.equal((await limited.run()).status,200);
  assert.equal(limited.calls.filter(call => call.path?.endsWith('/lines')).length,2);
  assert.equal(limited.calls.at(-1).params.p_active,false);
});

test('existing subscribers can open the hosted portal and email login throughout a new-sales pause', async () => {
  const loginUrl = 'https://billing.stripe.com/p/login/test_recovery';
  const paused = {RMG_PREMIUM_BILLING_ENABLED:'false',STRIPE_PREMIUM_ANNUAL_PRICE_ID:undefined,
    RMG_PREMIUM_WEBHOOK_ENABLED:undefined,STRIPE_WEBHOOK_SECRET:undefined,SUPABASE_SERVICE_ROLE_KEY:undefined,
    STRIPE_TEST_BILLING_PORTAL_LOGIN_URL:loginUrl};
  const preview = {...env,...paused};
  assert.equal(billingEnabled(preview,true),false);
  assert.equal(portalEnabled(preview,true),true);
  assert.equal(portalLoginUrl(preview,true),loginUrl);
  const {calls,run} = billingFixture({config:paused});
  assert.equal((await run(owner)).status,503);
  assert.deepEqual(calls,[]);
  assert.equal((await run({...owner,action:'portal'})).status,200);
  assert.deepEqual(Object.fromEntries(calls.at(-1).body),{customer:customerId,return_url:'https://guides.example/claim/wa-1234'});
  assert.equal((await billingFixture({config:paused,rpcResult:{error:{code:'42501'}}}).run({...owner,action:'portal'})).status,403);
  for (const override of [{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{STRIPE_SECRET_KEY:'sk_live_fixture'}]) {
    const config = {...preview,...override};
    assert.equal(portalEnabled(config,true),false);
    assert.equal(portalLoginUrl(config,true),null);
    assert.equal((await billingFixture({config}).run({...owner,action:'portal'})).status,503);
  }
  assert.equal(portalEnabled({...preview,NEXT_PUBLIC_SUPABASE_ANON_KEY:undefined},true),false);
  assert.equal(portalLoginUrl({...preview,NEXT_PUBLIC_SUPABASE_ANON_KEY:undefined},true),loginUrl);
});

const liveConfig = {
  RMG_PREMIUM_STRIPE_MODE:'live', VERCEL_ENV:'production', VERCEL_TARGET_ENV:'production',
  NEXT_PUBLIC_SITE_URL:'https://rateyourguide.com', NEXT_PUBLIC_SUPABASE_URL:'https://kdzwyjizvskyonjrrogt.supabase.co',
  STRIPE_SECRET_KEY:'rk_live_fixture', STRIPE_LIVE_BILLING_PORTAL_LOGIN_URL:'https://billing.stripe.com/p/login/livefixture',
};

function liveSubscription() {
  const sub = subscription();
  sub.livemode = true;
  sub.items.data[0].price.livemode = true;
  sub.latest_invoice.livemode = true;
  sub.latest_invoice.charge.livemode = true;
  return sub;
}

test('live Checkout and customer portal use the merchant mode and live database binding', async () => {
  const trusted = {config:liveConfig,rpcResult:{data:{bindingId,customerId,expiresAt,liveMode:true}},
    priceResult:{...price,livemode:true},checkoutResult:{livemode:true},portalResult:{livemode:true}};
  const {run,calls} = billingFixture(trusted);
  assert.equal((await run()).status,200);
  assert.equal(calls.at(-1).body.get('success_url'),'https://rateyourguide.com/claim/wa-1234/checkout-return?premium=return');
  assert.equal(calls.find(call=>call.name==='rmg_pin_premium_price_v1').params.p_live_mode,true);
  assert.equal((await run({...owner,action:'portal'})).status,200);
  for (const patch of [
    {rpcResult:{data:{bindingId,customerId,expiresAt,liveMode:false}}},
    {priceResult:{...price,livemode:false}}, {checkoutResult:{livemode:false}},
  ]) assert.equal((await billingFixture({...trusted,...patch}).run()).status,503);
  const portal = billingFixture({...trusted,portalResult:{livemode:false}});
  assert.equal((await portal.run({...owner,action:'portal'})).status,503);
});

test('live billing needs the explicit production mode, canonical return origin and matching key', () => {
  const ready = {...env,...liveConfig};
  assert.equal(premiumMode(ready),'live');
  assert.equal(premiumMode({...env,NEXT_PUBLIC_SUPABASE_URL:ready.NEXT_PUBLIC_SUPABASE_URL}),null);
  assert.equal(billingEnabled(ready,true),true);
  assert.equal(portalLoginUrl(ready,true),liveConfig.STRIPE_LIVE_BILLING_PORTAL_LOGIN_URL);
  for (const overrides of [
    {RMG_PREMIUM_STRIPE_MODE:undefined}, {RMG_PREMIUM_STRIPE_MODE:'test'}, {RMG_PREMIUM_STRIPE_MODE:'LIVE'},
    {VERCEL_ENV:'preview'}, {VERCEL_ENV:undefined}, {VERCEL_TARGET_ENV:'staging'},
    {NEXT_PUBLIC_SITE_URL:'https://preview.example'}, {STRIPE_SECRET_KEY:'sk_test_fixture'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://isolated-qa.supabase.co'},
  ]) assert.equal(billingEnabled({...ready,...overrides},true),false);
  assert.equal(portalLoginUrl({...ready,STRIPE_LIVE_BILLING_PORTAL_LOGIN_URL:'https://billing.stripe.com/p/login/test_fixture'},true),null);
  assert.equal(portalLoginUrl({...env,STRIPE_TEST_BILLING_PORTAL_LOGIN_URL:'https://billing.stripe.com/p/login/livefixture'},true),null);
});

test('signed live payments use live receipts and reject sandbox snapshots, prices, invoices and charges', async () => {
  const signed = {...event(),livemode:true};
  const setup = () => ({config:liveConfig,sub:liveSubscription(),sessionResult:{livemode:true}});
  const valid = webhookFixture(setup());
  assert.equal((await valid.run(signed)).status,200);
  assert.equal(valid.calls.find(call=>call.name==='rmg_premium_reconcile_version_v1').params.p_live_mode,true);
  assert.equal(valid.calls.at(-1).params.p_live_mode,true);
  assert.equal(valid.calls.at(-1).params.p_active,true);
  assert.equal((await valid.run(event())).status,400);
  assert.equal((await valid.run({...signed,data:{object:{id:subId,livemode:false}}})).status,400);
  assert.equal((await webhookFixture().run(signed)).status,400);
  for (const [mutate, expectedStatus] of [
    [value=>{value.sub.livemode=false},503], [value=>{value.sessionResult.livemode=false},503],
    [value=>{value.sub.items.data[0].price.livemode=false},200],
    [value=>{value.sub.latest_invoice.livemode=false},200], [value=>{value.sub.latest_invoice.charge.livemode=false},200],
  ]) {
    const candidate=setup(); mutate(candidate);
    const {run,calls}=webhookFixture(candidate);
    assert.equal((await run(signed)).status,expectedStatus);
    assert.equal(calls.some(call=>call.params?.p_active===true),false);
  }
  const refunded = setup(); refunded.sub.latest_invoice.charge.amount_refunded=refunded.sub.latest_invoice.amount_paid;
  const revoked = webhookFixture(refunded);
  assert.equal((await revoked.run({...event('charge.refunded',{invoice:'in_paid'}),livemode:true})).status,200);
  assert.equal(revoked.calls.at(-1).params.p_live_mode,true);
  assert.equal(revoked.calls.at(-1).params.p_active,false);
});

test('a pre-upgrade session resumes by exact binding and price in either mode, with no legacy write', async () => {
  for (const live of [false,true]) {
    const id = live ? 'cs_live_current' : 'cs_test_current';
    const prior = {id,object:'checkout.session',client_reference_id:bindingId,livemode:live,status:'open'};
    const line_items = {data:[{quantity:1,price:{id:price.id}}],has_more:false};
    const detail = {...prior,mode:'subscription',currency:'usd',amount_subtotal:1999,amount_total:1999,line_items,
      url:'https://checkout.stripe.com/c/pay/original'};
    const setup = {config:live ? liveConfig : {},rpcResult:{data:{liveMode:live,bindingId,priceId:price.id,expiresAt}},
      priceResult:{...price,active:false,livemode:live},sessionPage:() => ({data:[prior],has_more:false}),
      checkoutResult:() => Response.json({error:{type:'idempotency_error'}},{status:400})};
    for (const [change,status] of [
      [{},200],[{currency:'cad'},503],[{amount_total:2500},503],[{client_reference_id:actorId},503],
      [{status:'complete'},503],[{id:'cs_test_someoneelse'},503],[{livemode:!live},503],
      [{line_items:{...line_items,data:[{price:{id:'price_other'},quantity:1}]}},503],
    ]) {
      const {run,calls} = billingFixture({...setup,sessionDetail:{...detail,...change}});
      const response=await run();
      assert.equal(response.status,status);
      if (status === 200) assert.deepEqual(await response.json(),{url:detail.url});
      const attempts=calls.filter(call=>call.method==='POST');
      assert.equal(attempts.length,1);
      assert.equal(attempts[0].headers['Idempotency-Key'],'rmg-premium-annual-' + bindingId);
      assert.equal(attempts[0].body.get('currency'),'usd');
    }
  }
});

test('an ambiguous old key never creates another session if its original outstanding checkout cannot be proved', async () => {
  for (const session of [null, {status:'complete',client_reference_id:bindingId}, {status:'open',client_reference_id:actorId}]) {
    const {run,calls}=billingFixture({rpcResult:{data:{liveMode:false,bindingId,priceId:price.id,expiresAt}},
      checkoutResult:()=>Response.json({error:{type:'idempotency_error'}},{status:400}),
      sessionPage:()=>({data:session ? [{...session,object:'checkout.session',livemode:false,id:'cs_test_old'}] : [],has_more:false})});
    assert.equal((await run()).status,409);
    assert.equal(calls.filter(call=>call.method==='POST').length,1);
  }
});

test('founding checkout requires the fixed USD 19.99 licensed annual price before creating or pinning', async () => {
  for (const change of [
    {unit_amount:2500},{currency:'eur'},{billing_scheme:'tiered'},{tiers_mode:'volume'},
    {unit_amount_decimal:'1999.01'},{custom_unit_amount:{minimum:1999}},{transform_quantity:{divide_by:2,round:'down'}},
    {currency_options:{eur:{unit_amount:1999}}},{currency_options:{usd:{unit_amount:2500}}},
    {currency_options:undefined},{currency_options:{usd:{unit_amount:1999,custom_unit_amount:{minimum:1}}}},
    {recurring:{...price.recurring,interval_count:2}},{recurring:{...price.recurring,usage_type:'metered'}},
    {recurring:{...price.recurring,trial_period_days:14}},
  ]) {
    const {run,calls} = billingFixture({priceResult:{...price,...change}});
    assert.equal((await run()).status,503,JSON.stringify(change));
    assert.equal(calls.some(call=>call.name==='rmg_pin_premium_price_v1'||call.method==='POST'),false);
  }
  const opts={usd:{unit_amount:1999,unit_amount_decimal:'1999.000000000000',custom_unit_amount:null}};
  assert.equal((await billingFixture({priceResult:{...price,currency_options:opts}}).run()).status,200);
  for (const change of [{currency:'gbp'},{amount_total:2000},{amount_subtotal:1000}]) {
    assert.equal((await billingFixture({checkoutResult:change}).run()).status,503);
  }
});

test('a stale or concurrently pinned old price never creates a new checkout at its old amount', async () => {
  const oldId='price_prior';
  for (const existing of [true,false]) {
    const {run,calls}=billingFixture({rpcResult:{data:{liveMode:false,bindingId,expiresAt,priceId:existing ? oldId : null}},
      pinResult:{data:oldId},priceResult:id=>({...price,id,unit_amount:id===oldId ? 2500 : 1999})});
    assert.equal((await run()).status,409);
    assert.equal(calls.some(call=>call.method==='POST'),false);
  }
});

test('live checkout retires only expired live reservations and uses live Stripe pagination cursors', async () => {
  const old = new Date(Date.now() - 3600000).toISOString();
  const next = bindingId.replace(/^b/,'c');
  for (const mode of ['live','test']) {
    let reads = 0;
    const fixture = billingFixture({
      config:liveConfig,priceResult:{...price,livemode:true},checkoutResult:{livemode:true},
      rpcResult:() => ({data:++reads === 1 ? {bindingId,expiresAt:old,liveMode:true} : {bindingId:next,expiresAt,liveMode:true}}),
      sessionPage:query => query.has('starting_after') ? {data:[],has_more:false} :
        {data:[{object:'checkout.session',livemode:true,id:'cs_' + mode + '_cursor',status:'expired'}],has_more:true},
    });
    assert.equal((await fixture.run()).status,mode === 'live' ? 200 : 503);
    const release = fixture.calls.find(call=>call.name==='rmg_expire_premium_checkout_v1');
    if (mode === 'live') assert.deepEqual(release.params,{p_binding_id:bindingId,p_live_mode:true});
    else assert.equal(release,undefined);
  }
});
