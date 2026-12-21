// Trip requests (migration 69): the request goes to ONE guide, only after the visitor pressed Send, only to a guide who
// opted in. These tests drive the real handlers with a fake database and a fake mail transport.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {cardListing, cardProfilePath, detailLines, guideEmail, listingKey, parseTripRequest, validListing} from '../lib/trip-requests/core.mjs';
import {createAcceptingReader, handleAdminTripRequests, handleTripRequest, handleTripRequestJob, handleTripRequestSettings, mailSettings, serviceRpc, tripRequestsEnabled} from '../lib/trip-requests/handler.mjs';

const REQ = '6f1c2f0e-3a4b-4c5d-8e9f-0a1b2c3d4e5f', ROW = '11111111-2222-4333-8444-555555555555';
const GUIDE_EMAIL = 'captain@guide-example.com', SECRET = 's'.repeat(40), RESEND = 're_test_key_not_real';
const body = (over = {}) => ({
  requestId: REQ, consent: true, listing: {jurisdiction: 'US', sourceId: 'fl-captain-rio-s-charters'}, guideName: 'Captain Rio’s Charters',
  profilePath: '/florida/fl-captain-rio-s-charters',
  details: {dates: 'July 12 to 14', partySize: 3, experience: 'first-time', species: 'tarpon', notes: 'Two kids, 9 and 12'},
  customer: {name: 'Dana Angler', email: 'Dana@Example.com'}, ...over,
});
const env = (over = {}) => ({RMG_TRIP_REQUESTS_ENABLED: 'true', VERCEL_ENV: 'production', RMG_REVIEW_ALERT_FROM: 'Rate Your Guide <alerts@auth.rateyourguide.com>',
  RMG_REVIEW_ALERT_RESEND_API_KEY: RESEND, RMG_REVIEW_ALERT_JOB_SECRET: SECRET, GUIDE_FINDER_IP_SALT: 'salt', NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', ...over});
const post = (payload, headers = {}) => new Request('https://rateyourguide.com/api/trip-requests', {method: 'POST',
  headers: {'content-type': 'application/json', origin: 'https://rateyourguide.com', host: 'rateyourguide.com', 'x-real-ip': '203.0.113.7', ...headers},
  body: typeof payload === 'string' ? payload : JSON.stringify(payload)});

/** A fake of the two service functions, with the database's own rules for opt-in and idempotency. */
function fakeDb({accepting = true, status = 'received'} = {}) {
  const calls = [], rows = new Map();
  const rpc = async (name, args) => {
    calls.push({name, args});
    if (name === 'rmg_trip_inquiry_submit_v1') {
      const prior = rows.get(args.p_request_id);
      if (prior) return {data: {id: prior.id, created: false, status: prior.status, ...(['received', 'failed'].includes(prior.status) && accepting ? {guideEmail: GUIDE_EMAIL} : {})}};
      if (!accepting) return {error: {code: 'P0002', status: 400}};
      rows.set(args.p_request_id, {id: ROW, status, args});
      return {data: {id: ROW, created: true, status, guideEmail: GUIDE_EMAIL}};
    }
    if (name === 'rmg_trip_inquiry_mark_v1') { for (const row of rows.values()) if (row.id === args.p_id) row.status = args.p_status; return {data: null}; }
    return {error: {code: 'PGRST202', status: 404}};
  };
  return {rpc, calls, rows};
}
function fakeMail(ok = true) {
  const sent = [];
  const transport = async (url, init) => { sent.push({url, init, body: JSON.parse(init.body)}); return Response.json(ok ? {id: 'email_1'} : {name: 'validation_error'}, {status: ok ? 200 : 422}); };
  return {transport, sent};
}

test('the form payload: consent is required, required details are named, text is tidied', () => {
  assert.deepEqual(parseTripRequest(body({consent: 'true'})), {ok: false, error: 'consent_required', field: 'consent'});
  assert.deepEqual(parseTripRequest(body({consent: undefined})), {ok: false, error: 'consent_required', field: 'consent'});
  for (const [field, change] of [['dates', {details: {...body().details, dates: '  '}}], ['partySize', {details: {...body().details, partySize: 0}}],
    ['partySize', {details: {...body().details, partySize: 61}}], ['experience', {details: {...body().details, experience: 'pro'}}],
    ['name', {customer: {name: '', email: 'a@b.co'}}], ['email', {customer: {name: 'A', email: 'not-an-email'}}], ['listing', {listing: {jurisdiction: 'US', sourceId: 'Bad Id'}}],
    ['listing', {listing: {jurisdiction: 'WA', sourceId: 'wa-144@claim:' + 'a'.repeat(64)}}], ['profilePath', {profilePath: 'https://evil.example/x'}], ['requestId', {requestId: 'abc'}]]) {
    const parsed = parseTripRequest(body(change));
    assert.equal(parsed.ok, false, field); assert.equal(parsed.field, field);
  }
  const parsed = parseTripRequest(body({details: {dates: ' July\n12 <b>', partySize: '4', experience: 'some', budget: '', notes: 'x'.repeat(900)}, extra: 'ignored'}));
  assert.equal(parsed.ok, true);
  assert.deepEqual(Object.keys(parsed.value).sort(), ['customer', 'details', 'guideName', 'listing', 'profilePath', 'requestId']);
  assert.equal(parsed.value.details.dates, 'July 12 b'); assert.equal(parsed.value.details.partySize, 4);
  assert.equal(parsed.value.details.notes.length, 600); assert.equal('budget' in parsed.value.details, false);
  assert.equal(parsed.value.customer.email, 'dana@example.com');
});

test('which cards can take a request: state-page listings and directory profiles, never a charter offering', () => {
  assert.deepEqual(cardListing({origin: 'market', key: 'florida/fl-captain-rio-s-charters'}), {jurisdiction: 'US', sourceId: 'fl-captain-rio-s-charters'});
  assert.deepEqual(cardListing({origin: 'directory', key: 'directory/OG.0001225.F&F', href: '/guides/og-0001225-f-f'}), {jurisdiction: 'OR', sourceId: 'OG.0001225.F&F'});
  assert.deepEqual(cardListing({origin: 'directory', key: 'directory/wa-144', href: '/washington/wa-144'}), {jurisdiction: 'WA', sourceId: 'wa-144'});
  assert.equal(cardListing({origin: 'directory', directoryKind: 'charter-offering', key: 'directory/wa-144', href: '/washington/wa-144'}), null);
  assert.equal(cardListing({origin: 'market', key: 'florida/Not Valid'}), null);
  assert.equal(cardProfilePath({origin: 'market', key: 'florida/fl-captain-rio-s-charters'}), '/florida/fl-captain-rio-s-charters');
  assert.equal(cardProfilePath({origin: 'directory', key: 'directory/wa-144', href: '/washington/wa-144#reviews'}), '/washington/wa-144');
  assert.equal(listingKey({jurisdiction: 'WA', sourceId: 'wa-144'}), 'WA:wa-144');
  assert.equal(validListing({jurisdiction: 'XX', sourceId: 'a'}), false);
});

test('the email to the guide: plain text, reply goes to the angler, says why they got it and how to switch off', () => {
  const mail = guideEmail({guideName: 'Rio Charters', customerName: 'Dana\r\nBcc: x@evil.example', customerEmail: 'dana@example.com',
    details: parseTripRequest(body()).value.details, profileUrl: 'https://rateyourguide.com/florida/fl-captain-rio-s-charters'});
  assert.doesNotMatch(mail.subject, /[\r\n]/);
  assert.match(mail.subject, /^Trip request from Dana Bcc: x@evil.example via Rate Your Guide$/);
  for (const expected of ['Dates: July 12 to 14', 'Group size: 3 people', 'Experience: First time fishing with a guide', 'Fishing for: tarpon', 'Notes: Two kids, 9 and 12',
    'Email: dana@example.com', 'reply to this email', '"Receive trip requests" is switched on for Rio Charters', 'does not take bookings or payments']) assert.ok(mail.text.includes(expected), expected);
  assert.match(guideEmail({guideName: 'G', customerName: 'Dana', customerEmail: 'd@e.co', details: {dates: 'x', partySize: 1, experience: 'some'}, profileUrl: 'u', reminder: true}).subject, /^Reminder: trip request/);
  assert.deepEqual(detailLines({dates: 'x', partySize: 1, experience: 'some'}).map(item => item.value), ['x', '1 person', 'Some fishing experience']);
});

test('flag off: every trip request route answers 404 and nothing is read or stored', async () => {
  const db = fakeDb();
  assert.equal(tripRequestsEnabled({}), false);
  assert.equal((await handleTripRequest(post(body()), {env: env({RMG_TRIP_REQUESTS_ENABLED: ''}), rpc: db.rpc})).status, 404);
  assert.equal((await handleTripRequestSettings(post({}), () => assert.fail('no client'), {})).status, 404);
  assert.equal((await handleTripRequestJob(post({}, {authorization: 'Bearer ' + SECRET}), {env: env({RMG_TRIP_REQUESTS_ENABLED: 'off'}), rpc: db.rpc})).status, 404);
  assert.equal(db.calls.length, 0);
});

test('a request with consent to an opted-in guide: saved, emailed to that one guide with the angler as Reply-To, marked sent', async () => {
  const db = fakeDb(), mail = fakeMail(), logs = [];
  const response = await handleTripRequest(post(body({conversationId: ROW})), {env: env(), rpc: db.rpc, transport: mail.transport, log: line => logs.push(line), limit: async () => true});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {ok: true, status: 'sent'});
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(db.calls.map(call => call.name), ['rmg_trip_inquiry_submit_v1', 'rmg_trip_inquiry_mark_v1']);
  assert.deepEqual(db.calls[0].args, {p_request_id: REQ, p_jurisdiction: 'US', p_source_id: 'fl-captain-rio-s-charters', p_guide_name: 'Captain Rio’s Charters',
    p_profile_path: '/florida/fl-captain-rio-s-charters', p_details: {dates: 'July 12 to 14', partySize: 3, experience: 'first-time', species: 'tarpon', notes: 'Two kids, 9 and 12'},
    p_customer_name: 'Dana Angler', p_customer_email: 'dana@example.com', p_conversation_id: ROW});
  assert.deepEqual(db.calls[1].args, {p_id: ROW, p_status: 'sent', p_email_id: 'email_1'});
  assert.equal(mail.sent.length, 1, 'exactly one email');
  const sent = mail.sent[0];
  assert.equal(sent.url, 'https://api.resend.com/emails');
  assert.deepEqual(sent.body.to, [GUIDE_EMAIL], 'only the chosen guide');
  assert.deepEqual(sent.body.reply_to, ['dana@example.com']);
  assert.equal(sent.body.from, 'Rate Your Guide <alerts@auth.rateyourguide.com>');
  assert.deepEqual(Object.keys(sent.body).sort(), ['from', 'reply_to', 'subject', 'text', 'to'], 'no cc or bcc');
  assert.equal(sent.init.headers['Idempotency-Key'], 'trip-request/' + ROW);
  assert.ok(sent.body.text.includes('https://rateyourguide.com/florida/fl-captain-rio-s-charters'));
  // The browser and the log never see the guide's address, the angler's details or a key.
  const visible = JSON.stringify(logs);
  assert.deepEqual(logs.map(line => JSON.parse(line)), [{evt: 'trip_request', outcome: 'sent', jurisdiction: 'US'}]);
  for (const secret of [GUIDE_EMAIL, 'dana@example.com', 'Dana', RESEND, '203.0.113.7']) assert.ok(!visible.includes(secret), secret);
});

test('no consent, no send: without the Send press nothing is stored or emailed', async () => {
  for (const change of [{consent: false}, {consent: undefined}, {consent: 'yes'}]) {
    const db = fakeDb(), mail = fakeMail();
    const response = await handleTripRequest(post(body(change)), {env: env(), rpc: db.rpc, transport: mail.transport});
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {error: 'consent_required', field: 'consent'});
    assert.equal(db.calls.length + mail.sent.length, 0);
  }
});

test('a guide who has not opted in: 409, nothing stored, no email', async () => {
  const db = fakeDb({accepting: false}), mail = fakeMail(), logs = [];
  const response = await handleTripRequest(post(body()), {env: env(), rpc: db.rpc, transport: mail.transport, log: line => logs.push(line)});
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {error: 'not_accepting'});
  assert.equal(db.rows.size, 0); assert.equal(mail.sent.length, 0);
  assert.equal(JSON.parse(logs[0]).outcome, 'not_accepting');
});

test('pressing Send twice delivers once; a failed delivery can be retried with the same request', async () => {
  const db = fakeDb(), mail = fakeMail();
  const deps = {env: env(), rpc: db.rpc, transport: mail.transport};
  assert.equal((await handleTripRequest(post(body()), deps)).status, 200);
  const again = await handleTripRequest(post(body()), deps);
  assert.deepEqual(await again.json(), {ok: true, status: 'sent'});
  assert.equal(mail.sent.length, 1, 'the second press sends nothing');

  const db2 = fakeDb(), failing = fakeMail(false), working = fakeMail();
  const failed = await handleTripRequest(post(body()), {env: env(), rpc: db2.rpc, transport: failing.transport});
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {error: 'delivery_failed'});
  assert.equal([...db2.rows.values()][0].status, 'failed');
  const retried = await handleTripRequest(post(body()), {env: env(), rpc: db2.rpc, transport: working.transport});
  assert.equal(retried.status, 200);
  assert.equal(working.sent.length, 1);
  assert.equal(working.sent[0].init.headers['Idempotency-Key'], failing.sent[0].init.headers['Idempotency-Key'], 'the mail provider also sees one message');
  assert.equal([...db2.rows.values()][0].status, 'sent');
});

test('preview and local builds never email a guide: the request is held for the admin', async () => {
  for (const vercelEnv of ['preview', 'development', undefined]) {
    const db = fakeDb(), mail = fakeMail();
    const response = await handleTripRequest(post(body()), {env: env({VERCEL_ENV: vercelEnv}), rpc: db.rpc, transport: mail.transport});
    assert.deepEqual(await response.json(), {ok: true, status: 'held'});
    assert.equal(mail.sent.length, 0);
    assert.deepEqual(db.calls[1].args, {p_id: ROW, p_status: 'held', p_email_id: null});
  }
  assert.equal(mailSettings(env({RMG_REVIEW_ALERT_RESEND_API_KEY: ''})).ready, false);
});

test('abuse limits and bad input: cross-origin, honeypot, IP limit, database caps, size and type', async () => {
  const db = fakeDb(), mail = fakeMail();
  const deps = {env: env(), rpc: db.rpc, transport: mail.transport};
  assert.equal((await handleTripRequest(post(body(), {origin: 'https://evil.example'}), deps)).status, 403);
  const trapped = await handleTripRequest(post({...body(), website: 'https://spam.example'}), deps);
  assert.deepEqual(await trapped.json(), {ok: true, status: 'sent'}, 'a bot is told nothing useful');
  assert.equal((await handleTripRequest(post(body(), {'content-type': 'text/plain'}), deps)).status, 415);
  assert.equal((await handleTripRequest(post('{'), deps)).status, 400);
  assert.equal((await handleTripRequest(post(JSON.stringify({...body(), pad: 'x'.repeat(9000)})), deps)).status, 413);
  assert.equal((await handleTripRequest(new Request('https://rateyourguide.com/api/trip-requests'), deps)).status, 405);
  assert.equal(db.calls.length + mail.sent.length, 0, 'none of those reached the database or the mail provider');

  const seen = [];
  const limited = await handleTripRequest(post(body()), {...deps, limit: async hash => { seen.push(hash); return false; }});
  assert.equal(limited.status, 429);
  assert.match(seen[0], /^[0-9a-f]{32}$/); assert.ok(!seen[0].includes('203'));
  assert.equal((await handleTripRequest(post(body()), {...deps, limit: async () => { throw new Error('store down'); }})).status, 429, 'a broken counter fails closed');
  assert.equal(db.calls.length, 0);
  for (const [code, status] of [['P4290', 429], ['22023', 400], ['PGRST202', 503], ['unreachable', 503]]) {
    assert.equal((await handleTripRequest(post(body()), {...deps, rpc: async () => ({error: {code, status: 400}})})).status, status, code);
  }
  assert.equal(mail.sent.length, 0);
});

test('the owner switch: needs a signed-in owner, passes the claim source through, never invents a state', async () => {
  const seen = [];
  const client = reply => (url, key, options) => ({rpc: async (name, args) => { seen.push({url, key, token: options.global.headers.Authorization, name, args}); return reply; }});
  const call = (payload, reply, headers = {authorization: 'Bearer user.jwt.token'}) => handleTripRequestSettings(post(payload, headers), client(reply), env());
  assert.equal((await call({jurisdiction: 'US', sourceId: 'fl-x'}, {}, {})).status, 401);
  assert.equal((await call({jurisdiction: 'US', sourceId: 'Bad Id'}, {})).status, 400);
  assert.equal((await call({jurisdiction: 'WA', sourceId: 'wa-144'}, {})).status, 400, 'Washington owners send the claim form of the id');
  assert.equal((await call({jurisdiction: 'US', sourceId: 'fl-x', accepts: 'yes'}, {})).status, 400);
  assert.equal(seen.length, 0);
  const on = await call({jurisdiction: 'WA', sourceId: 'wa-144@claim:' + 'a'.repeat(64), accepts: true}, {data: {accepts: true, live: true, deliverTo: 'owner@example.com'}, error: null});
  assert.deepEqual(await on.json(), {accepts: true, live: true, deliverTo: 'owner@example.com'});
  assert.deepEqual(seen[0], {url: 'https://db.example.test', key: 'sb_publishable_test', token: 'Bearer user.jwt.token', name: 'rmg_trip_request_settings_v1',
    args: {p_operation: 'set', p_jurisdiction: 'WA', p_source_id: 'wa-144@claim:' + 'a'.repeat(64), p_accepts: true}});
  await call({jurisdiction: 'OR', sourceId: 'OG.0001225'}, {data: {accepts: false, live: false, deliverTo: 'o@e.co'}, error: null});
  assert.deepEqual(seen[1].args, {p_operation: 'get', p_jurisdiction: 'OR', p_source_id: 'OG.0001225', p_accepts: null});
  assert.equal((await call({jurisdiction: 'US', sourceId: 'fl-x'}, {data: null, error: {code: '42501'}})).status, 403);
  assert.equal((await call({jurisdiction: 'US', sourceId: 'fl-x'}, {data: null, error: {code: 'P0002'}})).status, 404);
  const missing = await call({jurisdiction: 'US', sourceId: 'fl-x'}, {data: null, error: {code: 'PGRST202'}});
  assert.equal(missing.status, 503); assert.deepEqual(await missing.json(), {error: 'not_installed'});
});

test('the admin list: the database decides who is an admin; rows are trimmed to known fields', async () => {
  const client = replies => () => ({rpc: async name => replies[name]});
  const request = headers => new Request('https://rateyourguide.com/api/admin-trip-requests', {method: 'POST', headers});
  assert.equal((await handleAdminTripRequests(request({}), client({}), env())).status, 401);
  const refused = await handleAdminTripRequests(request({authorization: 'Bearer t'}), client({rmg_admin_trip_inquiries_v1: {error: {code: '42501'}}, rmg_admin_guide_finder_conversations_v1: {data: {conversations: []}}}), env());
  assert.equal(refused.status, 403);
  const ok = await handleAdminTripRequests(request({authorization: 'Bearer t'}), client({
    rmg_admin_trip_inquiries_v1: {data: {accepting: 2, inquiries: [{id: ROW, createdAt: '2026-12-20T00:00:00Z', status: 'sent', guideName: 'Rio', profilePath: '/florida/x', customerName: 'Dana', customerEmail: 'dana@example.com',
      details: {dates: 'July'}, guideEmail: GUIDE_EMAIL, secret: 'x'}]}},
    rmg_admin_guide_finder_conversations_v1: {data: {conversations: [{id: ROW, updatedAt: '2026-12-20T00:00:00Z', path: '/oregon', ip: '203.0.113.7', turns: [{question: 'q', answer: 'a', mode: 'assistant', cards: ['A (x/y)', 5], ip: 'x'}]}]}},
  }), env());
  const data = await ok.json();
  assert.equal(data.accepting, 2);
  assert.ok(!JSON.stringify(data).includes(GUIDE_EMAIL) && !JSON.stringify(data).includes('203.0.113.7') && !('secret' in data.inquiries[0]));
  assert.deepEqual(data.conversations[0].turns[0], {at: null, question: 'q', answer: 'a', mode: 'assistant', cards: ['A (x/y)']});
});

test('the scheduled job: needs the job secret; one reminder per due request, to the guide, with the angler as Reply-To', async () => {
  const due = {reminders: [{id: ROW, guideName: 'Rio', profilePath: '/florida/x', details: {dates: 'July 12', partySize: 2, experience: 'some'}, customerName: 'Dana', customerEmail: 'dana@example.com', guideEmail: GUIDE_EMAIL},
    {id: 'not-a-uuid', guideEmail: GUIDE_EMAIL, details: {}}]};
  const calls = [], rpc = async name => { calls.push(name); return {data: due}; };
  const job = (headers, extra = {}) => handleTripRequestJob(new Request('https://rateyourguide.com/api/private/trip-requests', {method: 'POST', headers}), {env: env(), rpc, ...extra});
  assert.equal((await job({})).status, 404);
  assert.equal((await job({authorization: 'Bearer wrong'})).status, 404);
  assert.equal(calls.length, 0, 'the database is not touched without the secret');
  const mail = fakeMail();
  assert.equal((await job({authorization: 'Bearer ' + SECRET}, {transport: mail.transport})).status, 204);
  assert.deepEqual(calls, ['rmg_trip_inquiries_due_v1']);
  assert.equal(mail.sent.length, 1);
  assert.deepEqual(mail.sent[0].body.to, [GUIDE_EMAIL]); assert.deepEqual(mail.sent[0].body.reply_to, ['dana@example.com']);
  assert.match(mail.sent[0].body.subject, /^Reminder: trip request from Dana/);
  assert.equal(mail.sent[0].init.headers['Idempotency-Key'], 'trip-request-reminder/' + ROW);
  // Outside production the job still expires old requests but emails nobody.
  const quiet = fakeMail();
  assert.equal((await handleTripRequestJob(new Request('https://x.test/api/private/trip-requests', {method: 'POST', headers: {authorization: 'Bearer ' + SECRET}}), {env: env({VERCEL_ENV: 'preview'}), rpc, transport: quiet.transport})).status, 204);
  assert.equal(quiet.sent.length, 0);
});

test('which listings accept requests: public ids only, cached briefly, empty on any trouble', async () => {
  let fetches = 0, clock = 0, reply = () => Response.json({listings: [{jurisdiction: 'US', sourceId: 'fl-x'}, {jurisdiction: 'WA', sourceId: 'wa-144'}, {jurisdiction: 'WA', sourceId: 'wa-144@claim:' + 'a'.repeat(64)}, {jurisdiction: 'ZZ', sourceId: 'x'}]});
  const fetcher = async (url, init) => { fetches += 1; assert.equal(url, 'https://db.example.test/rest/v1/rpc/rmg_trip_request_listings_v1'); assert.equal(init.headers.apikey, 'sb_publishable_test'); return reply(); };
  const read = createAcceptingReader(() => env(), {fetcher, now: () => clock});
  assert.deepEqual([...await read()].sort(), ['US:fl-x', 'WA:wa-144']);
  await read(); assert.equal(fetches, 1, 'cached');
  clock = 61_000; reply = () => new Response('nope', {status: 500});
  assert.equal((await read()).size, 0); assert.equal(fetches, 2);
  const off = createAcceptingReader(() => env({RMG_TRIP_REQUESTS_ENABLED: undefined}), {fetcher});
  assert.equal((await off()).size, 0); assert.equal(fetches, 2, 'flag off: no request at all');
  const broken = createAcceptingReader(() => env(), {fetcher: async () => { throw new Error('network'); }});
  assert.equal((await broken()).size, 0);
});

test('service calls use the service-role key by name and report failures without detail', async () => {
  const seen = [];
  const rpc = serviceRpc({SUPABASE_URL: 'https://db.example.test/', SUPABASE_SERVICE_ROLE_KEY: 'service_key_test'}, async (url, init) => { seen.push({url, init}); return Response.json({code: 'P0002', message: 'secret detail'}, {status: 400}); });
  assert.deepEqual(await rpc('rmg_x', {a: 1}), {error: {code: 'P0002', status: 400}});
  assert.equal(seen[0].url, 'https://db.example.test/rest/v1/rpc/rmg_x');
  assert.equal(seen[0].init.headers.authorization, 'Bearer service_key_test');
  assert.deepEqual(await serviceRpc({}, async () => assert.fail('no call'))('rmg_x', {}), {error: {code: 'not_configured', status: 0}});
});

test('source checks: routes are thin, the form asks before sending, the migration keeps its privacy rules', async () => {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const [route, form, sql, privacy, claim, admin, workflow] = await Promise.all([read('app/api/trip-requests/route.ts'), read('components/TripRequestForm.tsx'),
    read('supabase/review-candidates/69-trip-requests.sql'), read('app/privacy/page.tsx'), read('components/launch/ClaimProfile.tsx'), read('components/launch/AdminConsole.tsx'),
    read('.github/workflows/private-trip-requests.yml')]);
  assert.match(route, /handleTripRequest\(/); assert.match(route, /SupabaseCounterStore/);
  // The only network call in the form is inside send(), and send() is only reachable from the "Send to <guide>" button on the summary.
  assert.equal(form.match(/fetch\(/g).length, 1);
  assert.match(form, /onClick=\{send\}[^>]*>\{step === 'sending' \? 'Sending…' : `Send to \$\{card\.name\}`\}/);
  assert.match(form, /consent: true as const/);
  assert.match(form, /to \{card\.name\} and no one else/);
  assert.doesNotMatch(form, /localStorage|sessionStorage|document\.cookie/);
  assert.match(sql, /consent_at timestamptz NOT NULL/);
  assert.match(sql, /accepts boolean NOT NULL DEFAULT false/);
  for (const table of ['trip_request_settings_v1', 'trip_inquiries_v1', 'guide_finder_conversations_v1']) {
    assert.match(sql, new RegExp(`ALTER TABLE rmg_private\\.${table} ENABLE ROW LEVEL SECURITY`));
    assert.match(sql, new RegExp(`REVOKE ALL ON rmg_private\\.${table} FROM PUBLIC, anon, authenticated, service_role`));
  }
  assert.doesNotMatch(sql.replace(/--.*$/gm, '').match(/CREATE TABLE rmg_private\.guide_finder_conversations_v1 \([^;]+;/)[0], /\bip\b|user_agent|user_id|cookie/i);
  assert.match(sql, /interval '30 days'/); assert.match(sql, /interval '180 days'/);
  assert.match(privacy, /press <strong>Send<\/strong>/); assert.match(privacy, /up to 30 days/); assert.match(privacy, /up to 180 days/);
  assert.match(claim, /status==='approved'&&<TripRequestSettings/, 'only an approved owner sees the switch');
  assert.match(admin, /<AdminTripRequests /);
  assert.match(workflow, /RMG_TRIP_REQUEST_JOB_ENABLED/); assert.match(workflow, /api\/private\/trip-requests/); assert.doesNotMatch(workflow, /Bearer [A-Za-z0-9]{20,}/);
});
