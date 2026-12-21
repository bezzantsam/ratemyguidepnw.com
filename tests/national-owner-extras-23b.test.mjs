// Patch 23b: national (US) cards get captain trips and gear, review-to-trip linking, saved guides, search-card
// rating summaries, Dock Talk and review alerts, as Oregon listings do. The database side is migration 23b.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {handleGuideOfferings} from '../lib/guide-offerings/handler.mjs';
import {handleLaunch} from '../lib/backend-launch/handler.mjs';
import {validate} from '../lib/backend-launch/validation.mjs';
import * as catalog from '../lib/captain-fishing/catalog.mjs';
import * as tripFeaturesValidation from '../lib/trip-features/model.mjs';
import * as search from '../lib/national-profiles/search.mjs';

const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, ...globals, require: key => { assert.ok(Object.hasOwn(imports, key), path + ': unexpected dependency ' + key); return imports[key]; }});
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const seaHunterPath = '/alabama/al-sea-hunter';
const national = new Map([['al-sea-hunter', seaHunterPath]]);
const env = {RMG_GUIDE_OFFERINGS_ENABLED: 'true', RMG_OWNER_EQUIPMENT_UPDATES_ENABLED: 'true', RMG_TRIP_DISCOVERY_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-test'};
const user = {data: {user: {id: 'u', email_confirmed_at: '2026-01-01', is_anonymous: false}}, error: null};

function offerings(respond) {
  const calls = [];
  const factory = () => ({auth: {getUser: async () => user}, rpc: async (name, params) => { calls.push([name, plain(params)]); return {data: respond(name, params), error: null}; }});
  const post = (body, token) => handleGuideOfferings(new Request('https://example.invalid/api/guide-offerings', {method: 'POST',
    headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {})}, body: JSON.stringify(body)}),
  factory, env, () => [], national);
  return {calls, post};
}

const trip = {id: 'p1', title: 'Offshore day', jurisdiction: 'US', waterway: 'Gulf of Mexico', launchArea: 'Orange Beach', species: ['Tuna'],
  months: [5, 6], methodIds: ['trolling'], gearIds: [], vesselId: null, duration: 'full_day', bookingStyle: 'call_to_confirm'};
const usProfile = {jurisdiction: 'US', sourceId: 'al-sea-hunter', publishedVersion: 1, attribution: 'captain_declared', vessels: [], offerings: [trip]};

test('the trips API accepts only published national card ids', async () => {
  const {calls, post} = offerings(name => name === 'rmg_guide_offerings_public_v1' ? {profile: usProfile} : {draft: {revision: 0, vessels: [], offerings: []}, proposal: null, publishedVersion: null});
  const res = await post({operation: 'public_profile', jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).profile.jurisdiction, 'US');
  assert.deepEqual(calls.at(-1), ['rmg_guide_offerings_public_v1', {p_operation: 'public_profile', p_input: {jurisdiction: 'US', sourceId: 'al-sea-hunter'}}]);
  // An unpublished card id never reaches the database.
  const before = calls.length;
  assert.deepEqual(await (await post({operation: 'public_profile', jurisdiction: 'US', sourceId: 'al-no-such-card'})).json(), {profile: null});
  assert.equal((await post({operation: 'owner_get', jurisdiction: 'US', sourceId: 'al-no-such-card'}, 'token')).status, 404);
  assert.equal(calls.length, before);
  for (const sourceId of ['AL-Sea', 'OG.0000359', 'al_sea', 'x'.repeat(101)]) {
    assert.equal((await post({operation: 'public_profile', jurisdiction: 'US', sourceId})).status, 400, sourceId);
  }
  assert.equal((await post({operation: 'owner_get', jurisdiction: 'US', sourceId: 'al-sea-hunter'}, 'token')).status, 200);
  assert.equal(calls.at(-1)[0], 'rmg_guide_offerings_authorized_v1');
  // Owner equipment follows the Oregon path for a national card.
  assert.equal((await post({operation: 'owner_equipment_get', jurisdiction: 'US', sourceId: 'al-sea-hunter'}, 'token')).status, 200);
  assert.equal(calls.at(-1)[0], 'rmg_guide_offerings_owner_equipment_v1');
});

test('the trip moderation queue links a national card only to its registry page', async () => {
  const {post} = offerings(() => ({items: [
    {id: '00000000-0000-4000-8000-000000000001', jurisdiction: 'US', sourceId: 'al-sea-hunter', revision: 1, draft: {}},
    {id: '00000000-0000-4000-8000-000000000002', jurisdiction: 'US', sourceId: 'al-unknown', revision: 1, draft: {}},
    {id: '00000000-0000-4000-8000-000000000003', jurisdiction: 'OR', sourceId: 'OG.0000359', revision: 1, draft: {}},
  ], offset: 0, limit: 10}));
  const items = (await (await post({operation: 'moderator_list', offset: 0, limit: 10}, 'token')).json()).items;
  assert.deepEqual(items.map(item => item.profilePath), [seaHunterPath, undefined, undefined]);
  const queue = read('components/launch/TripProposalQueue.tsx');
  assert.ok(queue.includes("row.profilePath.endsWith('/' + row.sourceId)"));
});

test('a national profile reads its published trips; the directory batch keeps Oregon and Washington trips only', async () => {
  const bodies = [];
  const client = load('lib/public-captain-trips.ts', {'./captain-fishing/catalog.mjs': catalog, './trip-features/model.mjs': tripFeaturesValidation}, {
    fetch: async (_path, options) => {
      const body = JSON.parse(options.body); bodies.push(body);
      if (body.operation === 'public_profile') return {ok: true, json: async () => ({profile: usProfile})};
      return {ok: true, json: async () => ({items: [{...usProfile, jurisdiction: 'OR', sourceId: 'OG.0000359', offerings: [trip, {...trip, id: 'p2', jurisdiction: 'OR'}]}], nextCursor: null})};
    },
  });
  const signal = new AbortController().signal;
  assert.equal(client.isCaptainTripSource('US', 'al-sea-hunter'), true);
  assert.equal(client.isCaptainTripSource('US', 'OG.0000359'), false);
  const profile = await client.fetchCaptainTripsForProfile({jurisdiction: 'US', sourceId: 'al-sea-hunter'}, signal);
  assert.equal(profile.offerings[0].jurisdiction, 'US');
  await assert.rejects(client.fetchCaptainTripsForProfile({jurisdiction: 'US', sourceId: 'ak-other'}, signal));
  const directory = await client.fetchCaptainTripsForDirectory(signal);
  assert.deepEqual(plain(directory.get('OR:OG.0000359')).map(t => t.id), ['p2']);
  assert.deepEqual(bodies.filter(b => b.operation !== 'public_profile').map(b => b.operation), ['public_batch']);
});

test('trip editing and review linking are open to national cards', () => {
  const fields = read('components/launch/CaptainTripFields.tsx');
  assert.ok(fields.includes("jurisdiction:'OR'|'WA'|'US'"));
  assert.ok(fields.includes("{trip.jurisdiction!=='US'&&<div><label htmlFor={id+'-state'}>State</label>"), 'no Oregon/Washington picker on a national trip');
  assert.ok(read('components/launch/CurrentGearEditor.tsx').includes('fetchCaptainTripsForProfile({jurisdiction,sourceId}'));
  assert.ok(read('components/launch/SubmissionViews.tsx').includes('const canLinkEquipmentTrip=canEditFishing&&!!draftScope;'));
  assert.ok(read('components/launch/captain-trips-client.ts').includes("trip.jurisdiction==='US'"));
});

test('public rating summaries include published national cards', async () => {
  assert.equal(validate({operation: 'public_review_summaries', guides: [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}, {jurisdiction: 'OR', sourceId: 'OG.0000359'}]}), true);
  assert.equal(validate({operation: 'public_review_summaries', guides: [{jurisdiction: 'US', sourceId: 'al-sea-hunter '}]}), false);
  const calls = [];
  const factory = () => ({auth: {getUser: async () => user}, rpc: async (name, params) => { calls.push([name, plain(params)]);
    return {data: {items: [{jurisdiction: 'US', sourceId: 'al-sea-hunter', count: 1, averageQuality: 5}, {jurisdiction: 'OR', sourceId: 'OG.0000359', count: 0, averageQuality: null}]}, error: null}; }});
  const response = await handleLaunch(new Request('https://example.invalid/api/launch', {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({operation: 'public_review_summaries', guides: [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}, {jurisdiction: 'US', sourceId: 'al-unknown'}, {jurisdiction: 'OR', sourceId: 'OG.0000359'}]})}),
  factory, {...env, RMG_LAUNCH_ENABLED: 'true'}, undefined, undefined, [], national);
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [['rmg_public_review_summaries_v1', {p_guides: [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}, {jurisdiction: 'OR', sourceId: 'OG.0000359'}]}]]);
  assert.deepEqual((await response.json()).items.map(i => i.jurisdiction + ':' + i.count), ['US:1', 'OR:0']);
  const ratings = read('lib/public-guide-ratings.ts');
  assert.ok(ratings.includes("item.jurisdiction !== 'US'"));
});

test('saved guides keep national cards and look up their pages by id on the server', async () => {
  const saved = load('lib/saved-guides.ts', {}, {});
  const result = saved.decodeAccountShortlist({status: 'saved', items: [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}, {jurisdiction: 'OR', sourceId: 'OG.0000359'}]}, 'save');
  assert.equal(result.items.length, 2);
  assert.throws(() => saved.decodeAccountShortlist({status: 'saved', items: [{jurisdiction: 'US', sourceId: 'OG.0000359'}]}, 'save'));

  const index = JSON.parse(read('lib/national-profiles/profiles-index.json'));
  const searchServer = load('lib/national-profiles/search-server.ts', {'./profiles-index.json': index, './search.mjs': search});
  const route = load('app/api/national-search/route.ts', {'@/lib/national-profiles/search-server': searchServer}, {Response});
  const found = await route.GET(new Request('https://example.invalid/api/national-search?ids=al-sea-hunter,al-no-such-card')).json();
  assert.deepEqual(found.items.map(item => [item.id, item.path]), [['al-sea-hunter', seaHunterPath]]);
  for (const bad of ['', '?q=Sea+Hunter', '?ids=', '?ids=AL', '?ids=a&q=b', '?ids=a&ids=b', '?ids=' + Array.from({length: 51}, (_, i) => 'a' + i).join(',')]) {
    assert.equal(route.GET(new Request('https://example.invalid/api/national-search' + bad)).status, 400, bad);
  }
  const list = read('components/SavedGuides.tsx');
  assert.ok(list.includes('fetchNationalSavedCards(') && list.includes("card?.state ?? 'National'"));
});

test('Dock Talk names a national review by its card and state', () => {
  const dock = read('lib/dock-talk.ts');
  assert.ok(dock.includes("jurisdiction: 'US', sourceId: card.id, guideName: card.name, profilePath: card.path, stateName: card.state"));
  assert.ok(read('components/DockReviews.tsx').includes("review.jurisdiction === 'US' ? review.stateName ?? 'United States'"));
});

