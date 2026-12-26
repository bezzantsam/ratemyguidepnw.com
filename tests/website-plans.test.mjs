import test from 'node:test';
import assert from 'node:assert/strict';
import {handleWebsiteRequests, parseSubmission, phone, websiteUrl} from '../lib/website-plans/handler.mjs';
import * as plans from '../lib/website-plans/plans.mjs';

const {WEBSITE_PLANS, annualPrice, FOUNDING_OFFER, US_STATES} = plans;

const env = {NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'};
const user = {id: 'u', email_confirmed_at: '2026-01-01', is_anonymous: false};
const rid = '11111111-1111-4111-8111-111111111111';
const good = {operation: 'submit', requestId: rid, plan: 'starter', billing: 'monthly', businessName: ' Reel Deal Charters ',
  state: 'OR', currentWebsite: 'https://reeldeal.example', phone: '(503) 555-0100', notes: 'Line one\nLine two'};

function fake({rpcResult = {data: {id: rid, status: 'new'}, error: null}, authUser = user} = {}) {
  const calls = [];
  return {calls, createClient: () => ({
    auth: {getUser: async () => ({data: {user: authUser}, error: authUser ? null : {status: 401}})},
    rpc: async (name, args) => { calls.push([name, args]); return typeof rpcResult === 'function' ? rpcResult(name, args) : rpcResult; },
  })};
}
const req = (body, headers = {}) => new Request('https://x/api/website-requests', {method: 'POST',
  headers: {'content-type': 'application/json', authorization: 'Bearer t', ...headers}, body: JSON.stringify(body)});

test('prices: Starter $19 ($190/year), Booked $39 ($390/year), no setup fee, founding trial 90 days', () => {
  assert.deepEqual(WEBSITE_PLANS.map(p => [p.id, p.monthly, annualPrice(p.monthly)]), [['starter', 19, 190], ['booked', 39, 390]]);
  assert.equal('SETUP_FEE' in plans, false, 'no setup fee constant');
  assert.deepEqual({...FOUNDING_OFFER}, {trialDays: 90, months: 3});
  assert.equal(US_STATES.length, 50);
});

test('Founding 10 conversion copy: live demo, next-step confirmation, and edit scope', async () => {
  const {readFileSync} = await import('node:fs');
  const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(plans.GUIDE_SITE_DEMO_URL, 'https://sites.rateyourguide.com');
  assert.match(WEBSITE_PLANS[0].features.join('\n'), /Founding 10: text and photo updates included during the founding offer/);
  assert.match(WEBSITE_PLANS[0].features.join('\n'), /After that, changes stay available on request/);
  for (const file of ['app/for-guides/page.tsx', 'components/WebsitePlans.tsx', 'components/WebsiteRequestForm.tsx']) {
    assert.match(read(file), /GUIDE_SITE_DEMO_URL/, file);
  }
  const plansUi = read('components/WebsitePlans.tsx');
  assert.match(plansUi, /Preview a live guide site/);
  assert.match(plansUi, /personally review your request and email a checkout link/);
  assert.match(plansUi, /No setup fee\. Monthly plans can be cancelled any time\./);
  const form = read('components/WebsiteRequestForm.tsx');
  assert.match(form, /personally review your request and email you a checkout link/);
  assert.match(form, /FOUNDING_OFFER\.trialDays/);
  assert.match(form, /Nothing is charged during that trial/);
  assert.match(read('lib/guide-finder/site-knowledge.ts'), /GUIDE_SITE_DEMO_URL/);
});

test('only Starter is open: Booked is coming soon and cannot be requested, but stored Booked rows stay readable', () => {
  assert.deepEqual(plans.OPEN_WEBSITE_PLANS.map(p => p.id), ['starter']);
  assert.equal(plans.isOpenPlan('booked'), false);
  assert.equal(plans.isPlan('booked'), true);
  assert.equal(parseSubmission({...good, plan: 'booked'}), null);
  assert.equal(parseSubmission({...good, plan: 'starter'}).p_plan, 'starter');
});

test('no setup fee is left in the site copy', async () => {
  const {readFileSync} = await import('node:fs');
  for (const file of ['components/WebsitePlans.tsx', 'components/WebsiteRequestForm.tsx', 'components/WebsiteCheckout.tsx',
    'components/launch/WebsiteRequestQueue.tsx', 'app/for-guides/page.tsx', 'lib/website-plans/checkout.mjs']) {
    const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(src.replace(/No setup fee/g, ''), /setup fee|SETUP_FEE|\$79|\$129|\$199/i, file);
  }
});

test('field validation', () => {
  assert.equal(websiteUrl('https://a.example/x'), 'https://a.example/x');
  assert.equal(websiteUrl('javascript:alert(1)'), undefined);
  assert.equal(websiteUrl('https://u:p@a.example'), undefined);
  assert.equal(phone('555'), undefined);
  assert.equal(phone('+1 503 555 0100'), '+1 503 555 0100');
  assert.equal(parseSubmission({...good, plan: 'gold'}), null);
  assert.equal(parseSubmission({...good, state: 'XX'}), null);
  assert.equal(parseSubmission({...good, extra: 1}), null);
  assert.equal(parseSubmission({...good, businessName: 'x'}), null);
  assert.equal(parseSubmission(good).p_business_name, 'Reel Deal Charters');
  assert.equal(parseSubmission({...good, currentWebsite: null, phone: '', notes: null}).p_phone, null);
});

test('submit calls the database function with cleaned fields', async () => {
  const f = fake();
  const res = await handleWebsiteRequests(req(good), f.createClient, env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {id: rid, status: 'new'});
  assert.equal(f.calls[0][0], 'rmg_website_request_v1');
  assert.equal(f.calls[0][1].p_notes, 'Line one\nLine two');
});

test('sign-in, input and database errors map to safe statuses', async () => {
  assert.equal((await handleWebsiteRequests(req(good, {authorization: ''}), fake().createClient, env)).status, 401);
  assert.equal((await handleWebsiteRequests(req(good), fake({authUser: null}).createClient, env)).status, 401);
  assert.equal((await handleWebsiteRequests(req(good), fake({authUser: {...user, email_confirmed_at: null}}).createClient, env)).status, 401);
  assert.equal((await handleWebsiteRequests(req({...good, plan: 'x'}), fake().createClient, env)).status, 400);
  assert.equal((await handleWebsiteRequests(req(good), fake({rpcResult: {data: null, error: {code: 'P4290'}}}).createClient, env)).status, 429);
  assert.equal((await handleWebsiteRequests(req(good), fake({rpcResult: {data: null, error: {code: 'P4090'}}}).createClient, env)).status, 409);
  
  assert.equal((await handleWebsiteRequests(req(good), fake({rpcResult: {data: {id: 'bad'}, error: null}}).createClient, env)).status, 503);
  assert.equal((await handleWebsiteRequests(req(good), fake().createClient, {})).status, 503);
  const get = new Request('https://x/api/website-requests');
  assert.equal((await handleWebsiteRequests(get, fake().createClient, env)).status, 405);
});

test('admin queue and status changes', async () => {
  const row = {id: rid, plan: 'booked', billing: 'annual', businessName: 'A Co', state: 'WA', currentWebsite: 'javascript:x',
    phone: null, notes: null, email: 'a@b.example', status: 'new', createdAt: '2026-12-08T00:00:00Z'};
  let res = await handleWebsiteRequests(req({operation: 'queue'}), fake({rpcResult: {data: [row], error: null}}).createClient, env);
  assert.equal(res.status, 200);
  const {items} = await res.json();
  assert.equal(items[0].currentWebsite, null, 'unsafe links are dropped');
  res = await handleWebsiteRequests(req({operation: 'queue'}), fake({rpcResult: {data: null, error: {code: '42501'}}}).createClient, env);
  assert.equal(res.status, 403);
  res = await handleWebsiteRequests(req({operation: 'status', id: rid, status: 'contacted'}),
    fake({rpcResult: {data: {id: rid, status: 'contacted'}, error: null}}).createClient, env);
  assert.equal(res.status, 200);
  res = await handleWebsiteRequests(req({operation: 'status', id: rid, status: 'paid'}), fake().createClient, env);
  assert.equal(res.status, 400);
});

test('sign-in return for the website form carries no fragment (auth appends its tokens as one)', async () => {
  const {readFileSync} = await import('node:fs');
  const src = readFileSync(new URL('../components/AuthPanel.tsx', import.meta.url), 'utf8');
  const line = src.split('\n').find(l => l.includes("returnPath==='/for-guides'"));
  assert.ok(line && !line.includes('#'), 'redirect for /for-guides must not include #');
  assert.match(line, /\/for-guides\?intent=website/);
});

test('paused requests and bidi/control characters', async () => {
  const f = fake({rpcResult: {data: null, error: {code: 'P5030'}}});
  const res = await handleWebsiteRequests(req(good), f.createClient, env);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), {error: 'paused'});
  assert.equal(parseSubmission({...good, businessName: 'Bad‮Name'}), null);
  assert.equal(parseSubmission({...good, notes: 'x\u0085y'}), null);
  assert.equal(parseSubmission({...good, notes: 'a\r\nb\tc'}).p_notes, 'a\r\nb\tc');
  const conflict = fake({rpcResult: {data: null, error: {code: 'P4090'}}});
  assert.equal((await handleWebsiteRequests(req(good), conflict.createClient, env)).status, 409);
  const generic = fake({rpcResult: {data: null, error: {code: 'P0001'}}});
  assert.equal((await handleWebsiteRequests(req(good), generic.createClient, env)).status, 503);
});

test('a saved request emails the owner once, with the guide as reply-to; a failed email never fails the request', async () => {
  const {sendWebsiteRequestAlert} = await import('../lib/website-plans/alert.mjs');
  const mailEnv = {VERCEL_ENV: 'production', RMG_REVIEW_ALERT_OWNER_EMAIL: 'owner@site.example', RMG_REVIEW_ALERT_FROM: 'Site <alerts@site.example>',
    RMG_REVIEW_ALERT_RESEND_API_KEY: 're_x', RMG_REVIEW_ALERT_DB_KEY: 'a'.repeat(64)};
  let details;
  const withEmail = {...user, email: 'guide@boat.example'};
  const res = await handleWebsiteRequests(req(good), fake({authUser: withEmail}).createClient, env, {submitted: d => { details = d; }});
  assert.equal(res.status, 200);

  const sent = [];
  const reply = (status, body) => new Response(JSON.stringify(body), {status});
  const ok = async (url, init) => { sent.push({key: init.headers['Idempotency-Key'], ...JSON.parse(init.body)}); return reply(200, {id: rid}); };
  assert.equal(await sendWebsiteRequestAlert(details, mailEnv, ok), 'sent');
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, sent[0].reply_to, sent[0].key], [['owner@site.example'], ['guide@boat.example'], 'website-request/' + rid]);
  assert.match(sent[0].subject, /Reel Deal Charters/);
  assert.match(sent[0].text, /\(503\) 555-0100[\s\S]*Line one\nLine two/);

  let tries = 0;
  const flaky = async (...a) => ++tries < 3 ? reply(500, {}) : ok(...a);
  assert.equal(await sendWebsiteRequestAlert(details, mailEnv, flaky, async () => {}), 'sent');
  assert.equal(sent[1].key, sent[0].key, 'a retry reuses the same key');
  assert.equal(await sendWebsiteRequestAlert(details, mailEnv, async () => reply(500, {}), async () => {}), 'failed');
  assert.equal(await sendWebsiteRequestAlert(details, {...mailEnv, VERCEL_ENV: 'preview'}, ok), 'skipped');
  assert.equal(sent.length, 2, 'previews never email');

  const broken = await handleWebsiteRequests(req(good), fake().createClient, env, {submitted: () => { throw Error('mail down'); }});
  assert.equal(broken.status, 200);
  let called = false;
  await handleWebsiteRequests(req(good), fake({rpcResult: {data: null, error: {code: 'P4290'}}}).createClient, env, {submitted: () => { called = true; }});
  assert.equal(called, false, 'nothing is emailed when nothing was saved');
});
