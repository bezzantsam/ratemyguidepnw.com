import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  amenityFields, amenityKeys, amenitySections, amenitySummary, amenityFacts, amenityQueryFacts, amenitiesMatch,
  boatTypes, boatTypeValues, electronics, fishCare, languages, lifeJacketTypes, licenseSales, normalizeAmenities, rodTypes,
  rodsProvided, validAmenities,
} from '../lib/guide-amenities/schema.mjs';
import {handleGuideAmenities, parseOwnerState, parsePublicProfile} from '../lib/guide-amenities/handler.mjs';
import {createAmenitiesIndex, readPublishedAmenities} from '../lib/guide-amenities/server.mjs';
import {fishingGearGroups} from '../lib/captain-fishing/catalog.mjs';

const sql = readFileSync(new URL('../supabase/review-candidates/28-guide-amenities.sql', import.meta.url), 'utf8');
// Migration 32 replaced the payload validator; its rules are checked against the current one.
const validatorSql = readFileSync(new URL('../supabase/review-candidates/32-claim-intake.sql', import.meta.url), 'utf8');
const ch = code => String.fromCharCode(code);

// ---------- validation ----------
test('unknown keys, wrong types and bad list values are rejected', () => {
  assert.equal(validAmenities({}), true);
  assert.equal(validAmenities({heated: true, wifi: true}), false);
  assert.equal(validAmenities({heated: 'yes'}), false);
  assert.equal(validAmenities({heated: null}), false);
  assert.equal(validAmenities([]), false);
  assert.equal(validAmenities(null), false);
  assert.equal(validAmenities({boatType: 'Yacht'}), false);
  assert.equal(validAmenities({lifeJacketTypes: []}), false, 'an empty list is "not answered" and must be omitted');
  assert.equal(validAmenities({lifeJacketTypes: ['foam', 'foam']}), false);
  assert.equal(validAmenities({rodTypes: ['spinning', 'trolling']}), false);
  assert.equal(validAmenities({electronics: ['forward-facing-sonar', 'fishfinders']}), true);
  assert.equal(normalizeAmenities({heated: true, extra: 1}), null);
});

test('party size is an integer from 1 to 60; minimum age needs kid-friendly', () => {
  for (const ok of [1, 6, 60]) assert.equal(validAmenities({maxParty: ok}), true, String(ok));
  for (const bad of [0, 61, 6.5, -1, '6', NaN, Infinity]) assert.equal(validAmenities({maxParty: bad}), false, String(bad));
  assert.equal(validAmenities({kidFriendly: true, minAge: 6}), true);
  assert.equal(validAmenities({minAge: 6}), false);
  assert.equal(validAmenities({kidFriendly: false, minAge: 6}), false);
  assert.equal(validAmenities({kidFriendly: true, minAge: 18}), false);
  assert.equal(validAmenities({boatLengthFt: 24.5}), true);
  assert.equal(validAmenities({boatLengthFt: 3}), false);
  assert.equal(validAmenities({lifeJackets: false, lifeJacketTypes: ['foam']}), false);
  assert.equal(validAmenities({lifeJackets: false, kidsLifeJackets: true}), false);
  assert.equal(validAmenities({lifeJackets: true, lifeJacketTypes: ['auto-inflating'], kidsLifeJackets: true}), true);
});

test('free text: limits, control/bidi rejection, no contact details', () => {
  assert.equal(validAmenities({note: 'x'.repeat(280)}), true);
  assert.equal(validAmenities({note: 'x'.repeat(281)}), false);
  assert.equal(validAmenities({note: '\u{1F3A3}'.repeat(280)}), true, 'length counts code points, as char_length does');
  assert.equal(validAmenities({gearBrands: 'x'.repeat(121)}), false);
  assert.equal(validAmenities({languagesOther: 'x'.repeat(61)}), false);
  assert.equal(validAmenities({note: ''}), false);
  assert.equal(validAmenities({note: ' padded '}), false, 'stored text is trimmed');
  for (const code of [0x0a, 0x0d, 0x09, 0x00, 0x1b, 0x7f, 0x85, 0x200b, 0x200e, 0x2028, 0x202e, 0x2066, 0xfeff]) {
    assert.equal(validAmenities({note: `Bring${ch(code)}layers`}), false, code.toString(16));
  }
  for (const contact of ['email me at cap@reel.example', 'see https://x.example', 'www.reel.example', 'call 503-555-0100', 'call 503 555 0100']) {
    assert.equal(validAmenities({note: contact}), false, contact);
  }
  assert.equal(validAmenities({note: 'Bring <b>layers</b>'}), false);
  assert.deepEqual(normalizeAmenities({note: '  Bring layers  '}), {note: 'Bring layers'});
});

test('"not answered" stays distinct from "no"', () => {
  const draft = {heated: undefined, covered: null, restroom: false, kidFriendly: true, rodTypes: [], note: '   ', maxParty: 6};
  const saved = normalizeAmenities(draft);
  assert.deepEqual(saved, {restroom: false, kidFriendly: true, maxParty: 6});
  assert.equal(Object.hasOwn(saved, 'heated'), false);
  const summary = amenitySummary(saved);
  assert.deepEqual(summary.groups.find(g => g.id === 'boat').items, ['no restroom', 'up to 6 anglers']);
  assert.ok(!JSON.stringify(summary).includes('heat'));
  assert.deepEqual(amenityFacts(saved).sort(), ['kid-friendly', 'max-party:6', 'no:restroom'].sort());
  // Unanswered never matches a filter; "no" never matches the positive filter.
  assert.equal(amenitiesMatch(saved, [['heated']]), false);
  assert.equal(amenitiesMatch(saved, [['restroom']]), false);
  assert.equal(amenitiesMatch(saved, [['kid-friendly']]), true);
  assert.deepEqual(amenitySummary({}), {groups: [], note: null, business: null});
});

test('compact public summary groups answered items, attributed separately', () => {
  const a = {heated: true, covered: true, restroom: true, kidFriendly: true, minAge: 6, maxParty: 6, boatType: 'Drift boat',
    lifeJackets: true, lifeJacketTypes: ['auto-inflating', 'foam'], uscgLicensed: true, rodsProvided: 'provided', rodTypes: ['fly'],
    electronics: ['forward-facing-sonar'], languages: ['english', 'spanish'], fishCare: ['Filleting'], hotelPickup: false, note: 'Bring layers.'};
  const {groups, note} = amenitySummary(a);
  const line = id => groups.find(g => g.id === id).items.join(' · ');
  assert.equal(line('boat'), 'drift boat / river dory (McKenzie style) · heated · covered · restroom · up to 6 anglers');
  assert.equal(line('safety'), 'life jackets provided (auto-inflating, foam (Type II/III)) · USCG-licensed captain (self-declared)');
  assert.match(line('gear'), /^rods & reels provided \(fly\) · forward-facing sonar/);
  assert.equal(line('suits'), 'kid-friendly (ages 6+) · speaks English, Spanish');
  assert.equal(line('extras'), 'fish care: cleaning / filleting · no hotel pickup');
  assert.equal(note, 'Bring layers.');
});

// ---------- catalogs reused, and pinned in SQL ----------
test('boat styles keep the stored trip-editor values; both dories are clearly worded', () => {
  assert.deepEqual(boatTypeValues, ['Sled / jet boat', 'Ocean charter boat', 'Drift boat', 'Raft', 'Surf-launched dory', 'Catamaran', 'Other / varies']);
  assert.equal(boatTypes.find(t => t.value === 'Drift boat').label, 'Drift boat / river dory (McKenzie style)');
  assert.equal(boatTypes.find(t => t.value === 'Surf-launched dory').label, 'Surf-launched dory (Pacific City style)');
  const editor = readFileSync(new URL('../components/launch/CaptainTripFields.tsx', import.meta.url), 'utf8');
  const editorTypes = editor.match(/const vesselTypes = \[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(v => v.slice(1, -1));
  assert.deepEqual(boatTypeValues, editorTypes, 'checklist stores exactly the trip editor vessel types');
  assert.deepEqual(electronics.map(e => e.value), fishingGearGroups.find(g => g.id === 'electronics').options.map(o => o.id));
  assert.deepEqual(fishCare.map(f => f.value), ['Bleeding', 'Icing', 'Filleting', 'Bagging']);
});

test('search phrases: dory/dories/drift boat, kids + heated, auto-inflating', () => {
  // Patch 32: "dory" also matches the surf-dory trip style and dory fishing; "drift boat" the drift-boat trip style.
  const both = ['boat-type:drift-boat', 'boat-type:surf-launched-dory', 'trip-style:surf-dory', 'method:dory-fishing'];
  assert.deepEqual(amenityQueryFacts('dory'), [both]);
  assert.deepEqual(amenityQueryFacts('Dories on the coast'), [both]);
  assert.deepEqual(amenityQueryFacts('drift boat'), [['boat-type:drift-boat', 'trip-style:drift-boat']]);
  assert.deepEqual(amenityQueryFacts('McKenzie river boat'), [['boat-type:drift-boat', 'trip-style:drift-boat']]);
  assert.deepEqual(amenityQueryFacts('Pacific City dory'), [['boat-type:surf-launched-dory', 'trip-style:surf-dory']]);
  assert.deepEqual(amenityQueryFacts('guide good with kids with a heated boat'), [['kid-friendly'], ['heated']]);
  const groups = amenityQueryFacts('auto-inflating life jackets');
  assert.ok(groups.some(g => g.includes('life-jacket-type:auto-inflating')));
  const surf = {boatType: 'Surf-launched dory', lifeJackets: true, lifeJacketTypes: ['auto-inflating']};
  assert.equal(amenitiesMatch(surf, amenityQueryFacts('dory')), true);
  assert.equal(amenitiesMatch(surf, amenityQueryFacts('drift boat')), false);
  assert.equal(amenitiesMatch(surf, groups), true);
  assert.deepEqual(amenityQueryFacts('nice guide near me'), []);
});

test('every enum, list, boolean and text limit matches the migration', () => {
  const quoted = list => list.map(v => `'${v.replace(/'/g, "''")}'`).join(',');
  const squash = s => s.replace(/\s+/g, '');
  for (const list of [boatTypes, rodsProvided, licenseSales, lifeJacketTypes, rodTypes, electronics, languages, fishCare]) {
    assert.ok(squash(validatorSql).includes(squash(quoted(list.map(v => v.value)))), list.map(v => v.value).join('|'));
  }
  const bools = amenityFields.filter(f => f.kind === 'boolean').map(f => f.key);
  const sqlBools = validatorSql.match(/bools CONSTANT text\[\] := ARRAY\[([^\]]+)\]/)[1].match(/'([A-Za-z]+)'/g).map(s => s.slice(1, -1));
  assert.deepEqual(sqlBools, bools);
  for (const f of amenityFields.filter(f => f.kind === 'text')) {
    assert.match(validatorSql, new RegExp(`'${f.key}'[^\\n]*\\n\\s*IF NOT rmg_private\\.amenity_text_v1\\(v, ${f.max}\\)`), f.key);
  }
  for (const key of amenityKeys) assert.ok(validatorSql.includes(`'${key}'`), key);
  assert.equal(new Set(amenityKeys).size, amenityKeys.length);
  assert.equal(amenitySections.length, 7);
  assert.match(validatorSql, /maxParty[\s\S]{0,120}> 60/);
  assert.match(validatorSql, /minAge[\s\S]{0,120}> 17/);
});

test('migration house rules: definer functions, empty search_path, grants, error codes', () => {
  const functions = sql.match(/CREATE FUNCTION[\s\S]*?\$f\$;/g);
  assert.ok(functions.length >= 9);
  for (const body of functions) assert.match(body, /SET search_path = ''/);
  for (const name of ['rmg_guide_amenities_owner_v1', 'rmg_guide_amenities_admin_v1', 'rmg_guide_amenities_public_v1']) {
    assert.match(sql, new RegExp(`CREATE FUNCTION public\\.${name}[\\s\\S]*?SECURITY DEFINER`));
  }
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rmg_guide_amenities_public_v1\(text,jsonb\) TO anon, authenticated;/);
  assert.doesNotMatch(sql, /owner_v1\([^)]*\)[^;]*TO anon/);
  for (const code of ['P4090', 'P4290', 'P5030', '42501', '22023']) assert.ok(sql.includes(`'${code}'`), code);
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\(actor::text/);
  assert.match(sql, /public\.is_site_admin\(\)/);
  // Publish-on-approval: the only public path is the published view, which requires the claim to be approved.
  assert.match(sql, /JOIN public\.guide_claims c ON c\.id = a\.claim_id AND c\.guide_id = a\.guide_id AND c\.status = 'approved'/);
  assert.match(sql, /status = 'approved'\) = 1/);
  const publicBody = functions.find(body => body.includes('FUNCTION public.rmg_guide_amenities_public_v1'));
  assert.ok(publicBody.includes('rmg_private.guide_amenities_published_v1()'));
  assert.doesNotMatch(publicBody, /rmg_private\.guide_amenities_v1\b/, 'the public function reads only the published view');
});

// ---------- handler ----------
const env = {RMG_GUIDE_AMENITIES_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true', RMG_WA_CLAIMS_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'};
const user = {id: 'u', email_confirmed_at: '2026-01-01', is_anonymous: false};
const rid = '11111111-1111-4111-8111-111111111111';
const sha = 'a'.repeat(64);
const versionFor = (id, kind) => kind === 'catalog' && id === 'wa-123' ? sha : undefined;
const national = new Map([['ak-homer-halibut-hunters', '/alaska/ak-homer-halibut-hunters']]);
const state = (over = {}) => ({claimStatus: 'pending', revision: 1, amenities: {heated: true}, published: false, updatedAt: '2026-12-09T00:00:00Z', ...over});
function fake({rpc = {data: state(), error: null}, authUser = user} = {}) {
  const calls = [];
  return {calls, createClient: () => ({
    auth: {getUser: async () => ({data: {user: authUser}, error: authUser ? null : {status: 401}})},
    rpc: async (name, args) => { calls.push([name, args]); return typeof rpc === 'function' ? rpc(name, args) : rpc; },
  })};
}
const req = (body, headers = {}) => new Request('https://x/api/guide-amenities', {method: 'POST',
  headers: {'content-type': 'application/json', authorization: 'Bearer t', ...headers}, body: JSON.stringify(body)});
const save = (over = {}) => ({operation: 'owner_save', jurisdiction: 'OR', sourceId: 'OG.0000047', requestId: rid, expectedRevision: 0,
  amenities: {heated: true}, ...over});
const call = (body, f = fake(), e = env, headers) => handleGuideAmenities(req(body, headers), f.createClient, e, versionFor, national);

test('owner save sends exactly the validated payload and request id', async () => {
  const f = fake();
  const res = await call(save(), f);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), state());
  assert.deepEqual(f.calls, [['rmg_guide_amenities_owner_v1', {p_operation: 'save', p_jurisdiction: 'OR', p_source_id: 'OG.0000047',
    p_request_id: rid, p_expected_revision: 0, p_amenities: {heated: true}}]]);
});

test('Washington ids become the versioned claim source; national ids must be published cards', async () => {
  const f = fake();
  assert.equal((await call({operation: 'owner_get', jurisdiction: 'WA', sourceId: 'wa-123'}, f)).status, 200);
  assert.equal(f.calls[0][1].p_source_id, `wa-123@claim:${sha}`);
  assert.equal((await call({operation: 'owner_get', jurisdiction: 'WA', sourceId: 'wa-999'})).status, 403);
  assert.equal((await call({operation: 'owner_get', jurisdiction: 'US', sourceId: 'zz-unknown'})).status, 404);
  const pub = await call({operation: 'public_profile', jurisdiction: 'US', sourceId: 'zz-unknown'});
  assert.deepEqual(await pub.json(), {amenities: null});
});

test('input, sign-in and switch failures', async () => {
  assert.equal((await call(save({amenities: {heated: true, wifi: true}}))).status, 400);
  assert.equal((await call(save({amenities: {maxParty: 61}}))).status, 400);
  assert.equal((await call(save({requestId: 'nope'}))).status, 400);
  assert.equal((await call(save({extra: 1}))).status, 400);
  assert.equal((await call(save({jurisdiction: 'CA'}))).status, 400);
  assert.equal((await call(save(), fake(), env, {authorization: ''})).status, 401);
  assert.equal((await call(save(), fake({authUser: null}))).status, 401);
  assert.equal((await call(save(), fake({authUser: {...user, email_confirmed_at: null}}))).status, 401);
  assert.equal((await call(save(), fake({authUser: {...user, is_anonymous: true}}))).status, 401);
  assert.equal((await call(save(), fake(), {...env, RMG_GUIDE_AMENITIES_ENABLED: 'false'})).status, 503);
  assert.equal((await call(save(), fake(), {...env, RMG_CLAIMS_ENABLED: 'false'})).status, 503);
  const off = await call({operation: 'public_profile', jurisdiction: 'OR', sourceId: 'OG.0000047'}, fake(), {...env, RMG_GUIDE_AMENITIES_ENABLED: ''});
  assert.deepEqual(await off.json(), {amenities: null});
  assert.equal((await handleGuideAmenities(new Request('https://x', {method: 'POST', body: '{}'}), fake().createClient, env, versionFor)).status, 415);
});

test('database errors map to safe statuses', async () => {
  const cases = {P4090: [409, 'conflict'], '23505': [409, 'conflict'], P4290: [429, 'rate_limited'], P5030: [503, 'paused'],
    '42501': [403, 'forbidden'], P0002: [404, 'not_found'], '22023': [400, 'invalid_input'], XX000: [503, 'service_unavailable']};
  for (const [code, [status, error]] of Object.entries(cases)) {
    const res = await call(save(), fake({rpc: {data: null, error: {code}}}));
    assert.equal(res.status, status, code);
    assert.deepEqual(await res.json(), {error}, code);
  }
  assert.equal((await call(save(), fake({rpc: {data: {nope: 1}, error: null}}))).status, 503);
  assert.equal((await call(save({expectedRevision: 3}), fake({rpc: {data: state({revision: 3}), error: null}}))).status, 409,
    'a save that did not advance the revision is a conflict');
  assert.equal((await call(save(), fake({rpc: async () => { throw new Error('network'); }}))).status, 503);
});

test('publish on approval: pending answers never read as published, public reads only published rows', async () => {
  assert.equal(parseOwnerState(state({published: true})), null, 'a pending claim can never be published');
  assert.deepEqual(parseOwnerState(state({claimStatus: 'approved', published: true})).published, true);
  assert.equal(parseOwnerState(state({amenities: {wifi: true}})), null);
  assert.deepEqual(parsePublicProfile({amenities: null}), {amenities: null});
  assert.equal(parsePublicProfile({amenities: {}, updatedAt: 'x'}), undefined, 'an empty checklist is not a published one');
  const f = fake({rpc: {data: {amenities: {heated: true}, updatedAt: '2026-12-09T00:00:00Z'}, error: null}});
  const res = await call({operation: 'public_profile', jurisdiction: 'WA', sourceId: 'wa-123'}, f, env, {authorization: ''});
  assert.deepEqual(await res.json(), {amenities: {heated: true}, updatedAt: '2026-12-09T00:00:00Z'});
  assert.deepEqual(f.calls[0], ['rmg_guide_amenities_public_v1', {p_operation: 'profile', p_input: {jurisdiction: 'WA', sourceId: `wa-123@claim:${sha}`}}]);
  const bad = await call({operation: 'public_profile', jurisdiction: 'OR', sourceId: 'OG.0000047'},
    fake({rpc: {data: {amenities: {wifi: 1}, updatedAt: 'x'}, error: null}}));
  assert.equal(bad.status, 503);
});

test('admin operations go to the admin function and echo the claim', async () => {
  const claimId = '22222222-2222-4222-8222-222222222222';
  const f = fake({rpc: {data: {claimId, ...state({claimStatus: 'approved', published: true})}, error: null}});
  const res = await call({operation: 'admin_clear', claimId, requestId: rid}, f);
  assert.equal(res.status, 200);
  assert.deepEqual(f.calls[0], ['rmg_guide_amenities_admin_v1', {p_operation: 'clear', p_claim_id: claimId, p_request_id: rid}]);
  assert.equal((await call({operation: 'admin_get', claimId}, fake({rpc: {data: {claimId: rid, ...state()}, error: null}}))).status, 503);
});

// ---------- search helper ----------
function batchDb(pages) {
  const calls = [];
  return {calls, rpc(name, args) { calls.push(args.p_input); return Promise.resolve(pages[calls.length - 1]); }};
}
test('server helper pages through published rows and matches plain-language queries', async () => {
  const item = (j, s, amenities) => ({jurisdiction: j, sourceId: s, amenities, updatedAt: '2026-12-09T00:00:00Z'});
  const db = batchDb([
    {data: {items: [item('OR', 'OG.0000047', {kidFriendly: true, heated: true}), item('US', 'ak-a', {wifi: true})], nextCursor: 'US:ak-a'}, error: null},
    {data: {items: [item('WA', 'wa-123', {boatType: 'Surf-launched dory'})], nextCursor: null}, error: null},
  ]);
  const map = await readPublishedAmenities(db);
  assert.deepEqual([...map.keys()], ['OR:OG.0000047', 'WA:wa-123'], 'invalid rows are skipped');
  assert.deepEqual(db.calls, [{after: null, limit: 200}, {after: 'US:ak-a', limit: 200}]);
  await assert.rejects(readPublishedAmenities(batchDb([{data: {items: [item('OR', 'OG.0000047', {})], nextCursor: 'bad cursor'}, error: null}])));
  await assert.rejects(readPublishedAmenities(batchDb([{data: null, error: {code: 'P0001'}}])));

  let reads = 0;
  const createClient = () => { reads++; return batchDb([{data: {items: [item('OR', 'OG.0000047', {kidFriendly: true, heated: true}),
    item('WA', 'wa-123', {boatType: 'Surf-launched dory'})], nextCursor: null}, error: null}]); };
  const index = createAmenitiesIndex(createClient, env);
  assert.deepEqual((await index.search('guide good with kids with a heated boat')).keys, ['OR:OG.0000047']);
  assert.deepEqual((await index.search('dories')).keys, ['WA:wa-123']);
  assert.deepEqual((await index.search('steelhead')).keys, [], 'patch 32: species are searchable; nobody here guides for them');
  assert.equal((await index.search('nice guide')).keys, null);
  assert.equal((await index.forGuide('WA', 'wa-123')).amenities.boatType, 'Surf-launched dory');
  assert.equal(reads, 1, 'cached between calls');
  const off = createAmenitiesIndex(createClient, {...env, RMG_GUIDE_AMENITIES_ENABLED: 'false'});
  assert.equal((await off.get()).size, 0);
});
