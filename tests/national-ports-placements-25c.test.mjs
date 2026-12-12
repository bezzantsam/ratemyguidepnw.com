// Patch 25c: national ('US') captain trips can list departure ports in any state, and national cards can hold a Premium
// sponsored search placement (the placements API and the national search). The database side is migration 25c.
// Run from the repository root:  node --test tests/national-ports-placements-25c.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as model from '../lib/trip-features/model.mjs';
import * as ports from '../lib/trip-features/ports.mjs';
import * as catalog from '../lib/captain-fishing/catalog.mjs';

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, Response, Request, AbortController, AbortSignal, ...globals,
    require: key => { assert.ok(Object.hasOwn(imports, key), path + ': unexpected dependency ' + key); return imports[key]; }});
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));

// ---- departure ports ---------------------------------------------------------------------------------------------------

const alPorts = {ports: [{state: 'AL', name: 'Orange Beach'}, {state: 'FL', name: 'Pensacola'}]};

test('a national trip may name departure ports in any state; Oregon, Washington and angler features keep OR/WA', () => {
  assert.equal(model.usPortStates.length, 51);
  assert.ok(model.usPortStates.includes('DC') && model.usPortStates.includes('OR') && model.usPortStates.includes('WA'));
  assert.deepEqual([...model.tripPortStates('OR')], ['OR', 'WA']);
  assert.deepEqual([...model.tripPortStates(undefined)], ['OR', 'WA']);
  assert.equal(model.tripPortStates('US'), model.usPortStates);

  assert.equal(model.validTripFeatures(alPorts, 'guide', [], 'US'), true);
  assert.equal(model.validGuideTripFeaturesDraft(alPorts, [], 'US'), true);
  assert.equal(model.validTripFeatures({ports: [{state: 'OR', name: 'Astoria'}]}, 'guide', [], 'US'), true);
  for (const jurisdiction of ['OR', 'WA', undefined]) {
    assert.equal(model.validTripFeatures(alPorts, 'guide', [], jurisdiction), false, String(jurisdiction));
    assert.equal(model.validGuideTripFeaturesDraft(alPorts, [], jurisdiction), false, String(jurisdiction));
  }
  assert.equal(model.validTripFeatures({ports: [{state: 'OR', name: 'Newport'}]}, 'guide', [], 'OR'), true);
  // Angler review features never take a national port, whatever is passed.
  assert.equal(model.validTripFeatures(alPorts, 'angler', [], 'US'), false);
  // The same rules as an OR/WA port name: no unknown state, no duplicates, no contact details, at most 16.
  for (const bad of [
    [{state: 'XX', name: 'Somewhere'}], [{state: 'al', name: 'Orange Beach'}], [{state: 'US', name: 'Orange Beach'}],
    [{state: 'AL', name: 'Orange Beach'}, {state: 'AL', name: 'orange beach'}], [{state: 'AL', name: 'call 251-555-1234'}],
    [{state: 'AL', name: 'Orange Beach', extra: 1}], [],
    Array.from({length: 17}, (_, i) => ({state: 'TX', name: 'Port ' + i})),
  ]) assert.equal(model.validTripFeatures({ports: bad}, 'guide', [], 'US'), false, JSON.stringify(bad).slice(0, 60));
});

test('only Oregon names are canonicalized; a national port keeps the name as entered', () => {
  assert.equal(ports.canonicalDepartureName('Charleston Harbor', 'OR'), 'Charleston');
  assert.equal(ports.canonicalDepartureName('Charleston Harbor'), 'Charleston');
  assert.equal(ports.canonicalDepartureName('Charleston Harbor', 'WA'), 'Charleston Harbor');
  assert.equal(ports.canonicalDepartureName('Charleston Harbor', 'SC'), 'Charleston Harbor');
  // No invented port list: the sourced suggestions are Oregon and Washington only.
  assert.deepEqual([...new Set(ports.tripDeparturePorts.map(port => port.state))].sort(), ['OR', 'WA']);
});

const trip = {id: 'p1', title: 'Offshore day', jurisdiction: 'US', waterway: 'Gulf of Mexico', launchArea: 'Orange Beach', species: ['Tuna'],
  months: [5, 6], methodIds: ['trolling'], gearIds: [], vesselId: null, duration: 'full_day', bookingStyle: 'call_to_confirm', tripFeatures: alPorts};

test('a national profile reads its trips with their ports; an Oregon trip with an out-of-state port is not shown', async () => {
  const profile = {jurisdiction: 'US', sourceId: 'al-sea-hunter', publishedVersion: 1, attribution: 'captain_declared', vessels: [], offerings: [trip]};
  let answer = profile;
  const client = load('lib/public-captain-trips.ts', {'./captain-fishing/catalog.mjs': catalog, './trip-features/model.mjs': model}, {
    fetch: async () => ({ok: true, json: async () => ({profile: answer})}),
  });
  const signal = new AbortController().signal;
  const read = await client.fetchCaptainTripsForProfile({jurisdiction: 'US', sourceId: 'al-sea-hunter'}, signal);
  assert.deepEqual(plain(read.offerings[0].tripFeatures.ports), alPorts.ports);
  const oregon = {...profile, jurisdiction: 'OR', sourceId: 'OG.0000359', offerings: [{...trip, jurisdiction: 'OR', tripFeatures: {ports: [{state: 'OR', name: 'Newport'}]}}]};
  answer = oregon;
  assert.equal((await client.fetchCaptainTripsForProfile({jurisdiction: 'OR', sourceId: 'OG.0000359'}, signal)).offerings.length, 1);
  answer = {...oregon, offerings: [{...oregon.offerings[0], tripFeatures: alPorts}]};
  await assert.rejects(client.fetchCaptainTripsForProfile({jurisdiction: 'OR', sourceId: 'OG.0000359'}, signal));
});

test('the trip editor, its checks and the public trip card pass the trip jurisdiction to the port rules', () => {
  const fields = read('components/launch/CaptainTripFields.tsx');
  assert.ok(fields.includes('<TripFeaturesEditor role="guide" tripJurisdiction={trip.jurisdiction}'));
  assert.ok(fields.includes('<TripFeaturesSummary role="guide" tripJurisdiction={trip.jurisdiction}'));
  assert.ok(read('components/CaptainTripCards.tsx').includes('<TripFeaturesSummary role="guide" tripJurisdiction={trip.jurisdiction}'));
  assert.ok(read('components/launch/CaptainTripsEditor.tsx').includes('validGuideTripFeaturesDraft(trip.tripFeatures,trip.gearIds,trip.jurisdiction)'));
  assert.ok(read('components/launch/captain-trips-client.ts').includes('validGuideTripFeaturesDraft(trip.tripFeatures,trip.gearIds,trip.jurisdiction)'));
  const editor = read('components/launch/TripFeaturesEditor.tsx');
  assert.ok(editor.includes('const portStates=tripPortStates(tripJurisdiction);'));
  assert.ok(editor.includes("tripJurisdiction={role==='guide'?tripJurisdiction:undefined}"), 'angler port picker stays OR/WA');
  assert.ok(editor.includes('{state&&!available.length&&<p>Type the marina, ramp or town you leave from.</p>}'));
  // Directory discovery still uses Oregon and Washington departures only.
  assert.ok(read('lib/directory-query.ts').includes("port is {state:'OR'|'WA';name:string}=>port.state===trip.jurisdiction"));
});

// ---- sponsored placements ----------------------------------------------------------------------------------------------

const env = {RMG_PREMIUM_SEARCH_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-test'};
const published = new Set(['al-sea-hunter', 'tx-gulf-runner']);
function sponsoredModule({respond, pilot = true, processEnv = env}) {
  const calls = [];
  const db = {rpc: (name, params) => { calls.push([name, plain(params ?? null)]); const result = respond(name, params);
    return {abortSignal: async () => result}; }};
  const module = load('lib/guide-premium/sponsored-search.ts', {
    '@supabase/supabase-js': {createClient: () => db},
    '@/lib/guide-premium/flags': {premiumPilotEnabled: () => pilot},
    '@/lib/premium-booking/source': {premiumListingSource: (jurisdiction, id) =>
      jurisdiction === 'US' ? (published.has(id) ? id : null) : jurisdiction === 'WA' ? id + '@claim:' + 'a'.repeat(64) : id},
  }, {process: {env: processEnv}});
  return {module, calls};
}

test('search card ids are classified without overlap', () => {
  const {module} = sponsoredModule({respond: () => ({data: [], error: null})});
  assert.equal(module.placementJurisdiction('OG.0000359'), 'OR');
  assert.equal(module.placementJurisdiction('OG.0000359.A&B'), 'OR');
  assert.equal(module.placementJurisdiction('wa-051'), 'WA');
  assert.equal(module.placementJurisdiction('al-sea-hunter'), 'US');
  assert.equal(module.placementJurisdiction('x'.repeat(100)), 'US');
  for (const bad of ['x'.repeat(101), 'AL-Sea', 'al_sea', 'al--sea', '-al', 'wa-abc', 'wa-051@claim:x', 'og.0000359', ''])
    assert.equal(module.placementJurisdiction(bad), null, bad);
});

test('the placements API answers national card ids next to Oregon and Washington ids', async () => {
  const {module, calls} = sponsoredModule({respond: (_name, params) => ({data: params.p_sources.filter(s => s === 'al-sea-hunter' || s === 'OG.0000359'), error: null})});
  const route = load('app/api/guide-premium/placements/route.ts', {'@/lib/guide-premium/sponsored-search': module});
  const get = query => route.GET(new Request('https://example.invalid/api/guide-premium/placements?' + query));
  const ok = await get('id=al-sea-hunter&id=OG.0000359&id=wa-051&id=al-unpublished');
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).ids.sort(), ['OG.0000359', 'al-sea-hunter']);
  // An unpublished card id never reaches the database.
  assert.deepEqual(calls, [['rmg_sponsored_search_matches_v1', {p_sources: ['al-sea-hunter', 'OG.0000359', 'wa-051@claim:' + 'a'.repeat(64)]}]]);
  for (const bad of ['id=AL-Sea', 'id=' + 'x'.repeat(101), 'id=a&q=b', '', Array.from({length: 101}, (_, i) => 'id=a' + i).join('&')])
    assert.equal((await get(bad)).status, 400, bad.slice(0, 40));
  assert.equal(calls.length, 1);
  const none = await get('id=al-unpublished');
  assert.deepEqual([none.status, (await none.json()).ids], [200, []]);
  const failing = sponsoredModule({respond: () => ({data: null, error: {message: 'down'}})});
  const failingRoute = load('app/api/guide-premium/placements/route.ts', {'@/lib/guide-premium/sponsored-search': failing.module});
  assert.equal((await failingRoute.GET(new Request('https://example.invalid/api/guide-premium/placements?id=al-sea-hunter'))).status, 503);
  const off = sponsoredModule({respond: () => ({data: [], error: null}), pilot: false});
  const offRoute = load('app/api/guide-premium/placements/route.ts', {'@/lib/guide-premium/sponsored-search': off.module});
  assert.equal((await offRoute.GET(new Request('https://example.invalid/api/guide-premium/placements?id=al-sea-hunter'))).status, 404);
});

test('the national search reads every placed national card once and keeps only published card ids', async () => {
  const {module, calls} = sponsoredModule({respond: () => ({data: ['al-sea-hunter', 'al-unpublished', 'OG.0000359', 7, 'tx-gulf-runner'], error: null})});
  const signal = new AbortController().signal;
  assert.deepEqual([...await module.sponsoredNationalCards(signal)], ['al-sea-hunter', 'tx-gulf-runner']);
  assert.deepEqual(calls, [['rmg_sponsored_national_sources_v1', null]]);
  for (const options of [{pilot: false}, {processEnv: {...env, RMG_PREMIUM_SEARCH_ENABLED: 'false'}}]) {
    const off = sponsoredModule({respond: () => ({data: ['al-sea-hunter'], error: null}), ...options});
    assert.equal((await off.module.sponsoredNationalCards(signal)).size, 0);
    assert.equal(off.calls.length, 0);
  }
  const failing = sponsoredModule({respond: () => { throw new Error('network'); }});
  assert.equal((await failing.module.sponsoredNationalCards(signal)).size, 0);
});

const core = (() => {
  const code = ts.transpileModule(read('lib/scoped-search/core.ts'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}}).outputText;
  const exports = {};
  new Function('exports', 'require', code)(exports, key => { assert.equal(key, './species-groups.json'); return json('lib/scoped-search/species-groups.json'); });
  return exports;
})();
const macro = json('lib/national-profiles/macro-regions.json');
const geo = {regions: macro.macro_regions, stateRegion: macro.states};
const alabama = json('lib/national-profiles/profiles-index.json').filter(profile => profile.state === 'Alabama');

test('a placed national card is listed first in a national browse, marked, and never in a name search', () => {
  const {records} = core.buildRecords([], alabama, geo);
  const scope = core.resolveScope('alabama', geo);
  const query = {scope, q: '', species: '', water: '', page: 1};
  const organic = core.runScopedSearch(records, geo, query);
  const target = organic.ids.at(-1);
  assert.notEqual(organic.ids[0], target);
  const placed = core.runScopedSearch(records, geo, query, {sponsored: new Set([target, 'tx-not-in-scope'])});
  assert.equal(placed.total, organic.total);
  assert.deepEqual(placed.ids, [target, ...organic.ids.filter(id => id !== target)]);
  assert.equal(placed.rows[0].sponsored, true);
  assert.equal(placed.rows.filter(row => row.sponsored).length, 1);
  assert.equal(records.find(record => record.id === target).sponsored, undefined, 'the shared record is not changed');
  // A name search keeps its closest-match order.
  const name = records.find(record => record.id === target).name;
  const byName = {...query, q: name};
  assert.deepEqual(core.runScopedSearch(records, geo, byName, {sponsored: new Set([target])}).ids, core.runScopedSearch(records, geo, byName).ids);
  // A directory (Oregon/Washington) record is never placed by the national read.
  const withDirectory = core.buildRecords([{id: 'og-0000001', name: 'Dana Rivers', business: null, states: ['Oregon'], href: '/guides/og-0000001'}], [], geo).records;
  const all = {scope: core.ALL_US, q: '', species: '', water: '', page: 1};
  assert.equal(core.runScopedSearch(withDirectory, geo, all, {sponsored: new Set(['og-0000001'])}).rows[0].sponsored, undefined);
});

test('the national search page asks for placements only when browsing and labels them', () => {
  const page = read('app/search/page.tsx');
  assert.ok(page.includes('const sponsored = query.q ? undefined : await sponsoredNationalCards(AbortSignal.timeout(1500));'));
  assert.ok(page.includes('searchScoped(query, sponsored, captain)'), 'patch 35: captain facts ride along; placements are unchanged');
  const view = read('components/ScopedSearchView.tsx');
  assert.ok(view.includes('{record.sponsored ? <span className="state-tag">Sponsored</span> : null}'));
  assert.ok(view.includes("{result.rows[0]?.sponsored ? ' · Sponsored first' : ''}"));
});
