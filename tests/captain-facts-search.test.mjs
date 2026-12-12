// Patch 35: captains' published facts ("From the captain") drive the main search and Guide Finder, and /search reads a
// place + species phrase so that it never finds fewer guides than the directory search for the same words.
// Run from the application root: node --test tests/captain-facts-search.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
// One CommonJS graph, same realm as the test: TypeScript through the transpiler, .mjs / .json and packages through Node.
const modules = new Map();
function load(file) {
  const path = resolve(file);
  if (modules.has(path)) return modules.get(path).exports;
  const module = {exports: {}};
  modules.set(path, module);
  const localRequire = createRequire(path);
  const code = ts.transpileModule(read(path), {fileName: path, compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, resolveJsonModule: true}}).outputText;
  const requireFrom = spec => {
    const name = spec.startsWith('@/') ? resolve(spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(path), spec) : spec;
    if (/\.(json|mjs)$/.test(name) || !(spec.startsWith('.') || spec.startsWith('@/'))) return localRequire(name);
    const found = ['.ts', '.tsx', '/index.ts'].map(ext => name + ext).find(existsSync);
    if (!found) throw new Error(`${path}: cannot resolve ${spec}`);
    return load(found);
  };
  new Function('exports', 'require', 'module', 'process', code)(module.exports, requireFrom, module, {env: {}});
  return module.exports;
}

const core = load('lib/scoped-search/core.ts');
const live = load('lib/scoped-search/live.ts');
const phrase = load('lib/scoped-search/phrase.ts');
const {buildCaptainFacts, captainKeyOf} = load('lib/scoped-search/captain.ts');
const {filterDirectoryEntries} = load('lib/directory-query.ts');
const {directoryEntries} = load('lib/directory.ts');
const {createAmenitiesIndex} = await import('../lib/guide-amenities/server.mjs');

const geo = live.scopeGeo;
const {records, pairs} = live.scopedJoin();
const byId = new Map(records.map(record => [record.id, record]));
const directoryCount = (words, state = 'All') => filterDirectoryEntries(directoryEntries, {state, sourceZone: 'All areas', advertisedWater: 'All advertised waters', query: words}).length;

// Published checklists, as the public batch read returns them, on real listings: two Oregon guides (one is Rova's backfilled
// intake), a Washington guide who fishes Tillamook Bay and an Alaska state-page card.
const NORDLING = 'OG.0000410', ROVA = 'OG.0003138', WA = 'wa-013', AK = 'ketchikan-sport-fishing-llc-ketchikan';
const checklists = {
  [NORDLING]: {jurisdiction: 'OR', amenities: {homePort: 'Milwaukie, OR', waters: ['or-clackamas-river'], species: ['Steelhead'], tripStyles: ['drift-boat', 'sled'], heated: true}},
  [ROVA]: {jurisdiction: 'OR', amenities: {businessName: "Rova's Guide Service", homePort: 'Lincoln City', waters: ['or-siletz-river', 'or-alsea-river'],
    species: ['Chinook Salmon', 'Steelhead'], boatType: 'Drift boat', lifeJackets: true, lifeJacketTypes: ['auto-inflating'], kidFriendly: true}},
  [WA]: {jurisdiction: 'WA', amenities: {heated: true, covered: true, boatType: 'Surf-launched dory'}},
  [AK]: {jurisdiction: 'US', amenities: {heated: true, restroom: true}},
};
const published = Object.entries(checklists).map(([sourceId, {jurisdiction, amenities}]) => ({jurisdiction, sourceId, amenities}));
const captain = buildCaptainFacts(published, records, pairs);
/** facts: null searches without any published facts. */
const search = (text, facts = captain) => {
  const interpretation = phrase.interpretPhrase(text, records, geo, facts ?? undefined);
  return {read: interpretation, result: core.runScopedSearch(records, geo, interpretation.query, facts ? {captain: facts} : {})};
};
const told = result => result.rows.filter(record => record.captain).map(record => record.id);

test('fixtures: every checklist sits on a real listing of the search, under the key the batch read uses', () => {
  for (const [id, {jurisdiction}] of Object.entries(checklists)) {
    assert.ok(byId.has(id), id);
    assert.equal(captainKeyOf(byId.get(id)), `${jurisdiction}:${id}`);
  }
});

// ---- captain facts are found, ranked up and explained ---------------------------------------------------------------

test('captain facts include guides no listing text would find, and say why', () => {
  const heated = search('heated boat in Oregon');
  assert.deepEqual(heated.result.ids, [NORDLING], 'only the Oregon guide whose captain said so');
  assert.equal(heated.result.rows[0].captain, 'heated boat');

  const jackets = search('auto-inflate life jackets');
  assert.deepEqual(told(jackets.result), [ROVA]);
  assert.equal(jackets.result.rows[0].captain, 'auto-inflating life jackets');

  const milwaukie = search('Milwaukie');
  assert.equal(milwaukie.read.query.scope.name, 'Oregon', 'a captain\'s own home town is a place, and never "corrected" to Milwaukee');
  assert.equal(milwaukie.read.clean, true);
  assert.equal(milwaukie.result.rows[0].id, NORDLING);
  assert.equal(milwaukie.result.rows[0].captain, 'out of Milwaukie, OR');
  assert.equal(search('Milwaukie', null).read.query.scope.name, 'Wisconsin', 'without published facts the old reading stands');

  const business = search("Rova's Guide Service");
  assert.equal(business.result.rows[0].id, ROVA);
});

test('a captain match ranks right after name matches, ahead of guides found only by their listing text', () => {
  for (const [text, first] of [['Siletz', [ROVA]], ['dory', [ROVA, WA]], ['drift boat Oregon', [NORDLING, ROVA]]]) {
    const {result} = search(text);
    const named = record => [record.name, record.service ?? ''].some(name => core.normalize(name).includes(core.normalize(text).split(' ')[0]));
    const lead = result.rows.filter(record => !named(record)).slice(0, first.length);
    assert.deepEqual(lead.map(record => record.id).sort(), [...first].sort(), `${text}: after any name match, the captain matches come first`);
    assert.ok(lead.every(record => record.captain), text);
    assert.ok(result.rows.filter(record => !named(record)).slice(first.length).every(record => !record.captain), `${text}: the rest are listing-text matches`);
    const lastCaptain = result.rows.findLastIndex(record => record.captain);
    assert.ok(result.rows.slice(0, lastCaptain).every(record => record.captain || named(record)), `${text}: only name matches rank above a captain match`);
  }
  // Captain facts only add: every guide the words found before is still found.
  for (const text of ['Siletz', 'dory', 'Tillamook salmon', 'steelhead Clackamas']) {
    const without = new Set(search(text, null).result.ids);
    const withFacts = new Set(search(text).result.ids);
    for (const id of without) assert.ok(withFacts.has(id), `${text}: ${id} kept`);
    assert.ok(withFacts.size >= directoryCount(text), `${text}: at least the directory's ${directoryCount(text)}`);
  }
  // An exact name still leads: a captain's facts never push a guide above the guide the angler named.
  const small = core.buildRecords([
    {id: 'og-9000001', name: 'Siletz Sam', business: null, states: ['Oregon'], href: '/guides/og-9000001', areas: ['Siletz River']},
    {id: 'og-9000002', name: 'Pat Plain', business: null, states: ['Oregon'], href: '/guides/og-9000002', areas: ['Siletz River']},
    {id: 'og-9000003', name: 'Avery Able', business: null, states: ['Oregon'], href: '/guides/og-9000003', areas: ['Siletz River']},
  ], [], geo).records;
  const facts = buildCaptainFacts([{jurisdiction: 'OR', sourceId: 'og-9000002', amenities: {waters: ['or-siletz-river'], heated: true}}], small, []);
  const order = core.runScopedSearch(small, geo, {scope: core.ALL_US, q: 'siletz', species: '', water: '', page: 1}, {captain: facts}).ids;
  assert.deepEqual(order, ['og-9000001', 'og-9000002', 'og-9000003'], 'name match, then the captain match, then the rest');
});

test('"who" and "when" words only rank; a captain phrase nobody published is left out with a plain note', () => {
  const kids = search('kids Siletz');
  assert.equal(kids.result.rows[0].id, ROVA);
  assert.equal(kids.result.rows[0].captain, 'kid-friendly · Siletz River');
  assert.ok(kids.result.total > 1, 'guides that have not said are not ruled out');

  const family = search('family trip Seattle');
  assert.equal(family.read.query.q, 'seattle');
  assert.match(family.read.note, /There is no filter for “family” yet, so it was left out\./);

  const nobody = search('heated boat Siletz');
  assert.equal(nobody.read.query.q, 'siletz', 'the water stays');
  assert.equal(nobody.read.clean, false);
  assert.match(nobody.read.note, /No captain here has said “heated boat” yet, so it was left out\./);
});

test('reasons render on the /search card and on Guide Finder cards', async () => {
  const React = createRequire(import.meta.url)('react');
  const {renderToStaticMarkup} = createRequire(import.meta.url)('react-dom/server');
  const view = load('components/ScopedSearchView.tsx');
  const {result} = search('heated boat in Oregon');
  const card = renderToStaticMarkup(React.createElement(view.ResultCard, {record: result.rows[0]}));
  assert.match(card, /<p class="scoped-captain"><strong>From the captain:<\/strong> heated boat<\/p>/);
  const page = renderToStaticMarkup(React.createElement(view.ScopedSearchView, {result, geo}));
  assert.match(page, /“From the captain” is described by the captain who claimed the listing\. Not checked by Rate Your Guide\./);
  const plain = renderToStaticMarkup(React.createElement(view.ScopedSearchView, {result: search('Siletz', null).result, geo}));
  assert.doesNotMatch(plain, /From the captain/, 'no captain facts, no line and no note');

  const finder = load('lib/guide-finder/scoped.ts');
  const {getCatalog} = load('lib/guide-finder/search.ts');
  const source = {geo, run: async query => core.runScopedSearch(records, geo, query, {captain}), interpret: async text => phrase.interpretPhrase(text, records, geo, captain)};
  const directory = {cardByKey: async key => ({key, origin: 'directory', originLabel: 'Oregon and Washington guide directory', name: key, state: 'Oregon', href: '/', stateHref: '/guides', region: {title: '', href: '/guides'}, locations: [], sources: []})};
  const answer = await finder.captainSearch('guide with auto-inflating life jackets on the Siletz', source, getCatalog(), directory, 5);
  assert.equal(answer.status, 'ok');
  assert.equal(answer.rows[0].key, `directory/${ROVA}`);
  assert.deepEqual(answer.rows[0].details[0], {label: 'From the captain', value: 'auto-inflating life jackets · Siletz River', unverified: true}, 'the captain\'s own statement, not checked by Rate Your Guide');
  assert.match(answer.scopedLink.href, /^\/search\?scope=oregon&q=/);
  assert.equal(await finder.captainSearch('steelhead in Oregon', source, getCatalog(), directory, 5), undefined, 'a fish alone stays the ordinary search');
});

// ---- state scope ----------------------------------------------------------------------------------------------------

test('state scope: a named place keeps captain matches inside it; no place at all asks where (Guide Finder)', async () => {
  assert.deepEqual(search('heated boat Washington').result.ids, [WA]);
  assert.deepEqual(search('heated boat Alaska').result.ids, [AK]);
  assert.deepEqual(search('heated boat in the Pacific Northwest').result.ids.sort(), [NORDLING, WA].sort());
  const anywhere = search('heated boat');
  assert.equal(anywhere.read.placeNamed, false);
  assert.deepEqual(anywhere.result.ids.sort(), [AK, NORDLING, WA].sort(), 'the page lists every place a captain said so, each card marked');

  const finder = load('lib/guide-finder/scoped.ts');
  const {getCatalog} = load('lib/guide-finder/search.ts');
  const source = {geo, run: async query => core.runScopedSearch(records, geo, query, {captain}), interpret: async text => phrase.interpretPhrase(text, records, geo, captain)};
  const directory = {cardByKey: async key => ({key, origin: 'directory', originLabel: 'x', name: key, state: '', href: '/', stateHref: '/', region: {title: '', href: '/'}, locations: [], sources: []})};
  const ask = await finder.captainSearch('find me a guide with a heated boat', source, getCatalog(), directory, 5);
  assert.equal(ask.status, 'needs_place', 'nationally only when asked');
  assert.match(ask.message, /^Where would you like to fish\? Guides whose captains say so are listed in Alaska \(1\), Oregon \(1\), Washington \(1\)\./);
  const oregon = await finder.captainSearch('heated boat in Oregon', source, getCatalog(), directory, 5);
  assert.deepEqual(oregon.rows.map(card => card.key), [`directory/${NORDLING}`]);
});

// ---- only published facts --------------------------------------------------------------------------------------------

test('unapproved or unpublished facts never appear: only the public batch read, only valid rows, only listed records', async () => {
  // The batch read is the only call, with the publishable key; it is the function that returns approved-claim rows only.
  const calls = [], clients = [];
  const env = {RMG_GUIDE_AMENITIES_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk', SUPABASE_SERVICE_ROLE_KEY: 'never'};
  const item = (jurisdiction, sourceId, amenities) => ({jurisdiction, sourceId, amenities, updatedAt: '2026-12-09T00:00:00Z'});
  const createClient = (url, key) => { clients.push(key); return {rpc: async (name, args) => { calls.push([name, args.p_operation]); return {data: {items: [item('OR', NORDLING, {heated: true})], nextCursor: null}, error: null}; }}; };
  const index = createAmenitiesIndex(createClient, env);
  assert.equal((await index.get()).size, 1);
  assert.deepEqual(calls, [['rmg_guide_amenities_public_v1', 'batch']]);
  assert.deepEqual(clients, ['pk']);
  assert.equal((await createAmenitiesIndex(createClient, {...env, RMG_GUIDE_AMENITIES_ENABLED: 'false'}).get()).size, 0, 'feature off: nothing is read');

  // Rows the search cannot show, or that are not a valid published checklist, attach to nothing.
  const facts = buildCaptainFacts([
    {jurisdiction: 'OR', sourceId: NORDLING, amenities: {heated: true}},
    {jurisdiction: 'OR', sourceId: 'OG.9999999', amenities: {heated: true}},
    {jurisdiction: 'OR', sourceId: ROVA, amenities: {heated: 'yes'}},
    {jurisdiction: 'WA', sourceId: WA, amenities: {}},
    {jurisdiction: 'OR', sourceId: WA, amenities: {heated: true}},
  ], records, pairs);
  assert.equal(facts.has(NORDLING, 'heated'), true);
  for (const id of [ROVA, WA, 'OG.9999999']) assert.equal(facts.has(id, 'heated'), false, id);
  assert.deepEqual(core.runScopedSearch(records, geo, {scope: core.ALL_US, q: 'heated boat', species: '', water: '', page: 1}, {captain: facts}).ids, [NORDLING]);
  assert.equal(buildCaptainFacts([], records, pairs), undefined, 'nothing published: search runs on the listings alone');

  // A withdrawn checklist is gone from the next read; a read older than two cache periods is never served.
  let now = 0, fail = false;
  const flaky = () => ({rpc: async () => (fail ? {data: null, error: {code: 'P0001'}} : {data: {items: [item('OR', NORDLING, {heated: true})], nextCursor: null}, error: null})});
  const cached = createAmenitiesIndex(flaky, env, {ttlMs: 1000, retryMs: 0, now: () => now});
  assert.equal((await cached.get()).size, 1);
  fail = true; now = 1500;
  assert.equal((await cached.get()).size, 1, 'within two cache periods the last good read is served while a new one is tried');
  await new Promise(resolve => setTimeout(resolve, 0));
  now = 2500;
  assert.equal((await cached.get()).size, 0, 'past two cache periods with the database unreachable: nothing');

  // Nothing in the search path holds a key, reads a private table or calls the owner or admin functions.
  for (const file of ['lib/scoped-search/captain.ts', 'lib/scoped-search/captain-live.ts', 'lib/scoped-search/core.ts', 'lib/scoped-search/phrase.ts', 'lib/guide-amenities-server.ts', 'lib/guide-amenities/server.mjs', 'app/search/page.tsx', 'lib/guide-finder/scoped.ts']) {
    assert.doesNotMatch(read(file), /SERVICE_ROLE|service_role|rmg_private|_owner_v1|_admin_v1/, file);
  }
  for (const file of ['components/ScopedSearchView.tsx', 'components/GuideFinder.tsx']) assert.doesNotMatch(read(file), /captain-live|guide-amenities-server|supabase/, `${file} stays free of the read`);
  // The batch read returns approved, published, single-claim rows only (migration 28).
  const sql = read('supabase/review-candidates/28-guide-amenities.sql');
  const publishedFn = sql.slice(sql.indexOf('CREATE FUNCTION rmg_private.guide_amenities_published_v1()'), sql.indexOf('$f$;', sql.indexOf('CREATE FUNCTION rmg_private.guide_amenities_published_v1()')));
  assert.match(publishedFn, /c\.status = 'approved'/);
  assert.match(publishedFn, /a\.payload <> '\{\}'::jsonb/);
  const batch = sql.slice(sql.indexOf("ELSIF p_operation = 'batch'"), sql.indexOf("RAISE EXCEPTION 'Invalid public operation'"));
  assert.match(batch, /FROM rmg_private\.guide_amenities_published_v1\(\) p/);
});

// ---- the place + species reading of /search ----------------------------------------------------------------------------

test('/search "Tillamook salmon" finds at least every guide the directory search finds for the same words', () => {
  const {read: reading, result} = search('Tillamook salmon', null);
  assert.equal(reading.clean, true);
  assert.equal(reading.query.species, 'Salmon (any)');
  assert.equal(reading.query.q, 'tillamook');
  assert.equal(reading.query.scope.name, 'Pacific Northwest', 'Washington guides who fish Tillamook Bay are not cut off');
  assert.ok(result.total >= directoryCount('Tillamook salmon'), `${result.total} >= ${directoryCount('Tillamook salmon')} (all of the directory)`);
  assert.ok(result.total >= directoryCount('Tillamook salmon', 'Oregon'));
  const ids = new Set(result.ids);
  for (const entry of filterDirectoryEntries(directoryEntries, {state: 'All', sourceZone: 'All areas', advertisedWater: 'All advertised waters', query: 'Tillamook salmon'}))
    assert.ok(ids.has(entry.id), `${entry.id} ${entry.name}`);
  // The same with captain facts on, and for other place + species phrases.
  for (const text of ['Tillamook salmon', 'Siletz steelhead', 'Rogue River salmon', 'Nestucca chinook', 'Columbia sturgeon']) {
    const total = search(text).result.total;
    assert.ok(total >= directoryCount(text), `${text}: ${total} >= ${directoryCount(text)}`);
  }
});

test('"salmon" is any salmon; the "(other)" group and named species stay exact', () => {
  assert.equal(core.resolveSpecies('salmon'), 'Salmon (any)');
  assert.equal(core.resolveSpecies('Salmon'), 'Salmon (any)');
  assert.equal(core.findSpeciesInText('salmon fishing near Tillamook'), 'Salmon (any)');
  assert.equal(core.findSpeciesInText('king salmon Alaska'), 'Chinook salmon');
  assert.deepEqual([...core.SPECIES_FAMILIES['Salmon (any)']].sort(), ['Atlantic salmon', 'Chinook salmon', 'Coho salmon', 'Salmon (other)', 'Sockeye salmon']);
  assert.ok(core.SPECIES_FAMILIES['Trout (any)'].includes('Rainbow trout') && core.SPECIES_FAMILIES['Bass (any)'].includes('Smallmouth bass') && core.SPECIES_FAMILIES['Tuna (any)'].includes('Albacore'));
  // URLs: the family has its own value; the old species=salmon link reads as the family; salmon-other is still the group.
  const parse = text => core.parseScopedQuery(new URLSearchParams(text), geo).query;
  assert.equal(parse('species=salmon').species, 'Salmon (any)');
  assert.equal(parse('species=salmon-any').species, 'Salmon (any)');
  assert.equal(parse('species=salmon-other').species, 'Salmon (other)');
  assert.equal(core.scopedUrl({scope: core.resolveScope('oregon', geo), species: 'Salmon (any)', q: '', water: '', page: 1}), '/search?scope=oregon&species=salmon-any');
  // A Chinook-only listing is a salmon guide; the family counts at least every group it covers.
  const oregon = core.resolveScope('oregon', geo);
  const run = species => core.runScopedSearch(records, geo, {scope: oregon, q: '', species, water: '', page: 1});
  const any = run('Salmon (any)');
  for (const group of core.SPECIES_FAMILIES['Salmon (any)']) for (const id of run(group).ids) assert.ok(any.ids.includes(id), `${group}: ${id}`);
  assert.ok(any.total > run('Salmon (other)').total);
  assert.equal(any.speciesChoices.find(choice => choice.label === 'Salmon (any)')?.count, any.total, 'the selected family is a choice with its count');
  assert.equal(core.countLine(any), `${any.total.toLocaleString('en-US')} guides listing any salmon in Oregon`);
  // A captain who lists Chinook is a salmon guide too, even where the listing says nothing.
  const quiet = core.buildRecords([{id: 'og-9000010', name: 'Quiet Listing', business: null, states: ['Oregon'], href: '/guides/og-9000010'}], [], geo).records;
  const facts = buildCaptainFacts([{jurisdiction: 'OR', sourceId: 'og-9000010', amenities: {species: ['Chinook Salmon']}}], quiet, []);
  const found = core.runScopedSearch(quiet, geo, {scope: oregon, q: '', species: 'Salmon (any)', water: '', page: 1}, {captain: facts});
  assert.deepEqual(found.ids, ['og-9000010']);
  assert.equal(found.rows[0].captain, 'Chinook Salmon');
});
