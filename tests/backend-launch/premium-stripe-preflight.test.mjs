import assert from 'node:assert/strict';
import test from 'node:test';
import {checkMerchant} from '../../scripts/premium-stripe-preflight.mjs';
import {STRIPE_VERSION} from '../../lib/guide-premium/stripe.mjs';
import {STRIPE_WEBHOOK_EVENTS} from '../../lib/guide-premium/webhook.mjs';

function fixture(mode = 'test') {
  const live = mode === 'live';
  const env = {
    RMG_PREMIUM_STRIPE_MODE: mode, STRIPE_SECRET_KEY: 'sk_' + mode + '_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_example', NEXT_PUBLIC_SITE_URL: 'https://merchant.example',
    STRIPE_PREMIUM_ANNUAL_PRICE_ID: 'price_pinned', STRIPE_PREMIUM_EXPECTED_ANNUAL_CENTS: '1999',
  };
  const account = {object: 'account', charges_enabled: true, capabilities: {card_payments: 'active'}};
  const price = {
    object: 'price', active: true, id: 'price_pinned', livemode: live, currency: 'usd', unit_amount: 1999,
    currency_options: null, unit_amount_decimal: '1999.00', billing_scheme: 'per_unit', type: 'recurring',
    recurring: {interval: 'year', interval_count: 1, usage_type: 'licensed'},
    product: {object: 'product', active: true, livemode: live},
  };
  const endpoint = {
    id: 'we_current', object: 'webhook_endpoint', url: env.NEXT_PUBLIC_SITE_URL + '/api/guide-premium/webhook',
    status: 'enabled', api_version: STRIPE_VERSION, livemode: live, enabled_events: [...STRIPE_WEBHOOK_EVENTS],
  };
  const portal = {object: 'billing_portal.configuration', active: true, is_default: true, livemode: live,
    features: {subscription_cancel: {enabled: true, mode: 'at_period_end'}}};
  const list = data => ({object: 'list', has_more: false, data});
  const routes = new Map([
    ['/v1/account', account], ['/v1/prices/price_pinned?expand[]=product&expand[]=currency_options', price],
    ['/v1/webhook_endpoints?limit=100', list([endpoint])],
    ['/v1/billing_portal/configurations?is_default=true&limit=2', list([portal])],
  ]);
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({url, options});
    const {pathname, search} = new URL(url);
    const body = routes.get(pathname + search);
    return Response.json(body ?? {message: env.STRIPE_SECRET_KEY}, {status: body ? 200 : 403});
  };
  const run = () => checkMerchant(env, fetchImpl);
  return {env, routes, requests, price, endpoint, portal, account, list, run};
}

for (const mode of ['test', 'live']) {
  test('reads the complete ' + mode + ' merchant configuration with GET requests', async () => {
    const {env, run, requests} = fixture(mode);
    if (mode === 'test') {
      delete env.RMG_PREMIUM_STRIPE_MODE;
      delete env.STRIPE_PREMIUM_EXPECTED_ANNUAL_CENTS;
    }
    const report = await run();
    assert.ok(report.every(check => check.ok), JSON.stringify(report));
    assert.equal(requests.length, 4);
    for (const {url, options} of requests) {
      assert.equal(new URL(url).origin, 'https://api.stripe.com');
      assert.equal(options.headers.Authorization, 'Bearer ' + env.STRIPE_SECRET_KEY);
      assert.equal(options.headers['Stripe-Version'], STRIPE_VERSION);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.body, undefined);
    }
  });
}

test('bad local configuration stops the affected reads and keeps secrets out of output', async () => {
  const {env, requests, run, routes} = fixture();
  env.RMG_PREMIUM_STRIPE_MODE = 'live';
  assert.equal((await run())[0].ok, false);
  assert.equal(requests.length, 0);
  env.RMG_PREMIUM_STRIPE_MODE = 'test';
  env.NEXT_PUBLIC_SITE_URL = 'https://user:private@merchant.example';
  env.STRIPE_WEBHOOK_SECRET = 'invalid-private-signing-secret';
  env.STRIPE_PREMIUM_EXPECTED_ANNUAL_CENTS = '999';
  routes.delete('/v1/account');
  const report = await run();
  assert.deepEqual(report.filter(check => !check.ok).map(check => check.label), [
    'Merchant charges', 'Annual price', 'Webhook endpoint', 'Webhook signing secret format',
  ]);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(report), /sk_test_example|invalid-private|user:private/);
});

test('requires the configured price, mode, product and exact fixed USD annual charge', async () => {
  for (const wrong of [
    {id: 'price_other'}, {active: false}, {livemode: true}, {product: {active: false}}, {unit_amount: 2000},
    {currency: 'cad'}, {currency_options: {cad: {unit_amount: '1999'}}}, {currency_options: {usd: {unit_amount: 999}}}, {unit_amount_decimal: '1999.01'}, {billing_scheme: 'tiered'}, {transform_quantity: {divide_by: 2}}, {type: 'one_time'},
    {recurring: {interval: 'month', interval_count: 12, usage_type: 'licensed'}},
    {recurring: {interval: 'year', interval_count: 2, usage_type: 'licensed'}},
    {recurring: {interval: 'year', interval_count: 1, usage_type: 'metered'}},
  ]) {
    const {price, run} = fixture();
    Object.assign(price, wrong);
    assert.equal((await run()).find(check => check.label === 'Annual price').ok, false, JSON.stringify(wrong));
  }
});

test('checks merchant charge readiness and the actual default portal cancellation policy', async () => {
  for (const change of [
    f => { f.account.charges_enabled = false; }, f => { f.account.capabilities.card_payments = 'pending'; },
    f => { f.portal.features.subscription_cancel.enabled = false; },
    f => { f.portal.features.subscription_cancel.mode = 'immediately'; }, f => { f.portal.active = false; },
    f => { f.portal.livemode = true; }, f => { f.portal.is_default = false; },
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await f.run()).filter(check => !check.ok).length, 1);
  }
});

test('finds the configured webhook across pages and fails ambiguous or incompatible destinations', async () => {
  const f = fixture();
  f.routes.set('/v1/webhook_endpoints?limit=100', {
    ...f.list([{...f.endpoint, id: 'we_old', url: 'https://other.example/'}]), has_more: true,
  });
  f.routes.set('/v1/webhook_endpoints?limit=100&starting_after=we_old', f.list([f.endpoint]));
  assert.ok((await f.run()).every(check => check.ok));
  const webhookCheck = async () => (await f.run()).find(check => check.label === 'Webhook endpoint');
  for (const wrong of [
    {api_version: null}, {status: 'disabled'}, {livemode: true}, {url: f.endpoint.url + '/'},
    {enabled_events: STRIPE_WEBHOOK_EVENTS.filter(type => type !== 'charge.dispute.closed')},
  ]) {
    f.routes.set('/v1/webhook_endpoints?limit=100', f.list([{...f.endpoint, ...wrong}]));
    const result = await webhookCheck();
    assert.equal(result.ok, false, JSON.stringify(wrong));
    if (wrong.enabled_events) assert.match(result.message, /charge.dispute.closed/);
  }
  f.routes.set('/v1/webhook_endpoints?limit=100', f.list([f.endpoint, {...f.endpoint, id: 'we_another'}]));
  assert.match((await webhookCheck()).message, /Multiple enabled/);
  f.routes.set('/v1/webhook_endpoints?limit=100', f.list([{...f.endpoint, enabled_events: ['*']}]));
  assert.equal((await webhookCheck()).ok, true);
});
