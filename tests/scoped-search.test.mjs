// Scoped search (patch 12): scope parsing, URL round trip, cross-source dedupe, relevance of the filter choices,
// the no-JavaScript form, pagination, claim-ready slots, and the links other pages make into the search.
// Run from the application root: node --test tests/scoped-search.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(`${process.cwd()}/`);
const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  // Same realm as the test, so deepStrictEqual compares plain objects and arrays.
  new Function('exports', 'require', code)(exports, key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; });
  return exports;
}
const json = path => JSON.parse(read(path));
const core = load('lib/scoped-search/core.ts', {'./species-groups.json': json('lib/scoped-search/species-groups.json')});
const macro = json('lib/national-profiles/macro-regions.json');
const index = json('lib/national-profiles/profiles-index.json');
const geo = {regions: macro.macro_regions, stateRegion: macro.states};
const dir = (id, name, business, state, extra = {}) => ({id, name, business, states: [state], href: `/guides/${id}`, areas: ['North Coast'], advertisedSpecies: [], advertisedWaters: [], ...extra});
const directory = [
  dir('og-0000001', 'Dana Rivers', 'Lower Canyon Drift Co', 'Oregon', {advertisedSpecies: ['Steelhead', 'Chinook Salmon']}),
  dir('og-0000002', 'Pat Plain', null, 'Oregon'),
  dir('wa-001', 'Lee Harbor', 'Grays Harbor Example Charters', 'Washington', {advertisedSpecies: ['Halibut', 'Black rockfish']}),
  dir('og-0000003', 'Community', null, 'Oregon', {communityListing: true, advertisedSpecies: ['Steelhead']}),
];
const built = core.buildRecords(directory, index, geo);
const records = built.records;
const run = (query, options) => core.runScopedSearch(records, geo, {scope: core.ALL_US, q: '', species: '', water: '', page: 1, ...query}, options);
const scope = text => core.resolveScope(text, geo);

test('data: the state map covers every state of the index and the index agrees with it', () => {
  assert.equal(macro.macro_regions.length, 12);
  assert.equal(Object.keys(macro.states).length, 50);
  for (const profile of index) assert.equal(macro.states[profile.state], profile.macro_region, profile.id);
  assert.equal(built.records.length, 3 + index.length - built.dropped.length, 'directory profiles (not the community listing) plus national profiles minus duplicates');
  assert.ok(!records.some(record => record.id === 'og-0000003'), 'a community listing is never a record');
  const regionTotals = macro.macro_regions.map(name => run({scope: scope(name)}).total);
  assert.equal(regionTotals.reduce((a, b) => a + b, 0), records.length, 'regions partition All US');
});

test('scope parsing: slugs, names, codes, aliases and rejects', () => {
  assert.deepEqual(scope('pacific-northwest'), {kind: 'macro', slug: 'pacific-northwest', name: 'Pacific Northwest'});
  assert.equal(scope('Pacific Northwest').slug, 'pacific-northwest');
  assert.equal(scope('Great Lakes and Midwest').slug, 'great-lakes-and-midwest');
  assert.equal(scope('great-lakes-&-midwest').name, 'Great Lakes & Midwest');
  assert.deepEqual(scope('FL'), {kind: 'state', slug: 'florida', name: 'Florida'});
  assert.deepEqual(scope('new-hampshire'), {kind: 'state', slug: 'new-hampshire', name: 'New Hampshire'});
  assert.equal(scope('california').kind, 'macro', 'a single-state region resolves to the region (same rows)');
  assert.equal(scope('').kind, 'all');
  assert.equal(scope('all-us').kind, 'all');
  assert.equal(scope('narnia'), undefined);
  const parsed = core.parseScopedQuery(new URLSearchParams('scope=narnia&species=unobtainium&water=moat&q=x&page=0'), geo);
  assert.deepEqual(parsed.dropped, ['scope', 'species', 'water']);
  assert.equal(parsed.query.scope.kind, 'all');
  assert.equal(parsed.query.page, 1);
  assert.equal(core.parseScopedQuery(new URLSearchParams('scope=a&scope=b'), geo).query.scope.kind, 'all', 'a repeated parameter is ambiguous and ignored');
  assert.equal(core.parseScopedQuery(new URLSearchParams(`q=${'x'.repeat(500)}`), geo).query.q.length, 80);
  assert.equal(core.parseScopedQuery({scope: 'oregon', species: ['a', 'b']}, geo).query.species, '', 'plain objects (Next searchParams) parse too');
  assert.equal(core.resolveSpecies('steelhead'), 'Steelhead');
  assert.equal(core.resolveSpecies('Rockfish & cabezon'), 'Rockfish & cabezon');
  assert.equal(core.resolveSpecies('rockfish-cabezon'), 'Rockfish & cabezon');
  assert.equal(core.resolveSpecies('red drum'), 'Redfish');
  assert.equal(core.resolveSpecies('tarpons'), 'Tarpon');
  assert.equal(core.resolveSpecies('crab'), undefined, 'bait and shellfish are not species choices');
  assert.equal(core.resolveWater('river'), 'River or stream');
  assert.equal(core.resolveWater('fly-and-wade-water'), 'Fly and wade water');
});

test('URL round trip: parse(scopedUrl(q)) is q; defaults are left out; page 1 is not written', () => {
  const cases = [
    {}, {scope: scope('pacific-northwest')}, {scope: scope('FL'), species: 'Tarpon'}, {scope: scope('midwest') ?? scope('great-lakes-and-midwest'), species: 'Walleye', water: 'Lake', q: 'saginaw bay', page: 3},
    {scope: scope('new-england'), q: 'D&H “Sport” + fishing/?#'}, {scope: scope('oregon'), species: 'Rockfish & cabezon'},
  ];
  for (const partial of cases) {
    const query = {scope: core.ALL_US, q: '', species: '', water: '', page: 1, ...partial};
    const url = core.scopedUrl(query);
    const {query: back, dropped} = core.parseScopedQuery(new URL(url, 'https://x.test').searchParams, geo);
    assert.deepEqual(back, query, url);
    assert.deepEqual(dropped, []);
  }
  assert.equal(core.scopedUrl({}), '/search');
  assert.equal(core.scopedUrl({scope: scope('pacific-northwest'), species: 'Steelhead'}), '/search?scope=pacific-northwest&species=steelhead');
  assert.equal(core.scopedUrl({scope: scope('pacific-northwest'), page: 1}), '/search?scope=pacific-northwest');
});

test('dedupe across sources: one result for one operator, shown in every scope it operates in, only on a stronger match than the name', () => {
  const g = {regions: ['Pacific Northwest', 'Gulf Coast'], stateRegion: {Oregon: 'Pacific Northwest', Washington: 'Pacific Northwest', Idaho: 'Pacific Northwest', Florida: 'Gulf Coast'}};
  const d = [
    dir('og-1', 'Dana Rivers', 'D&H Sport Fishing', 'Oregon', {advertisedSpecies: ['Steelhead'], hosts: ['dhfishing.example']}),
    dir('wa-2', 'Lee Harbor', 'Harbor Example Charters', 'Washington', {areas: ['Lewiston']}),
  ];
  const n = [
    {id: 'id-dh', path: '/idaho/id-dh', name: 'Captain Dana', service_name: 'D and H Sport Fishing, LLC', state: 'Idaho', hosts: ['dhfishing.example'], location_label: 'Listed locality', location_value: 'Lewiston, ID', species: ['Steelhead'], water_types: ['River or stream']},
    {id: 'id-name-only', path: '/idaho/id-name-only', name: 'Dana Rivers', state: 'Idaho', hosts: ['other.example'], location_value: 'Boise, ID', species: [], water_types: []},
    {id: 'id-town', path: '/idaho/id-town', name: 'Harbor Example Charters', state: 'Idaho', hosts: ['x.example'], location_value: 'Lewiston, ID', species: ['Halibut'], water_types: []},
    {id: 'fl-dh', path: '/florida/fl-dh', name: 'D&H Sport Fishing', state: 'Florida', hosts: ['dhfishing.example'], species: ['Tarpon'], water_types: []},
    {id: 'id-short', path: '/idaho/id-short', name: 'Dana', state: 'Idaho', hosts: ['dhfishing.example'], species: [], water_types: []},
  ];
  const {records: out, dropped, pairs} = core.buildRecords(d, n, g);
  assert.deepEqual(dropped.sort(), ['id-dh', 'id-town']);
  assert.deepEqual(pairs.map(p => [p.directoryId, p.nationalId, p.via]).sort(), [['og-1', 'id-dh', 'link host'], ['wa-2', 'id-town', 'locality']]);
  assert.deepEqual(out.map(r => r.id), ['og-1', 'wa-2', 'id-name-only', 'fl-dh', 'id-short'], 'a name alone, another region and a one-word name are never merged');
  assert.deepEqual(out[0].alsoIn, ['Idaho']);
  const here = (scopeName, extra) => core.runScopedSearch(out, g, {...core.DEFAULT_QUERY, scope: core.resolveScope(scopeName, g), ...extra});
  assert.ok(here('idaho').ids.includes('og-1') && here('idaho').ids.includes('wa-2'), 'the merged profile is in the Idaho scope too');
  assert.ok(here('oregon').ids.includes('og-1'));
  assert.equal(here('idaho').total, 4, 'Idaho: two merged profiles + the two unmerged cards');
  assert.equal(here('pacific-northwest').ids.filter(id => id === 'og-1').length, 1, 'counted once in the macro region');
  assert.equal(here('pacific-northwest').total, 4, 'two merged + two unmerged Idaho cards, each once');
  assert.deepEqual(here('pacific-northwest').places.map(p => [p.label, p.count]), [['Idaho', 4], ['Oregon', 1], ['Washington', 1]]);
  assert.equal(core.runScopedSearch(out, g, {...core.DEFAULT_QUERY, q: 'sport fishing'}).ids.filter(id => id === 'og-1' || id === 'id-dh').length, 1);
  assert.equal(out[0].source, 'directory');
  // Real data: unique ids, and with no directory entries nothing is dropped.
  assert.equal(new Set(records.map(r => r.id)).size, records.length);
  assert.deepEqual(built.pairs, []);
});

test('relevance: filter choices exist only in the scope, ordered by count, capped at 20, never zero', () => {
  const florida = run({scope: scope('florida')});
  const pnw = run({scope: scope('pacific-northwest')});
  assert.ok(!florida.speciesChoices.some(c => c.label === 'Steelhead'), 'no steelhead in Florida');
  assert.ok(florida.speciesChoices.some(c => c.label === 'Tarpon'));
  assert.ok(!pnw.speciesChoices.some(c => c.label === 'Tarpon'), 'no tarpon in the Pacific Northwest');
  assert.ok(pnw.speciesChoices.some(c => c.label === 'Steelhead'));
  assert.ok(!pnw.waterChoices.some(c => c.label === 'Offshore'), 'no offshore water in the Pacific Northwest list');
  for (const result of [florida, pnw, run({}), run({scope: scope('alaska')})]) {
    assert.ok(result.speciesChoices.length <= 20);
    assert.deepEqual(result.speciesChoices.map(c => c.count), [...result.speciesChoices.map(c => c.count)].sort((a, b) => b - a));
    assert.ok(result.speciesChoices.every(c => c.count > 0) && result.waterChoices.every(c => c.count > 0) && result.places.every(c => c.count > 0));
    // Every offered choice leads to exactly the count it shows: no combination is offered that has no result.
    for (const c of result.speciesChoices.slice(0, 6)) assert.equal(run({scope: result.query.scope, species: c.label}).total, c.count, c.label);
    for (const c of result.waterChoices) assert.equal(run({scope: result.query.scope, water: c.label}).total, c.count, c.label);
  }
  // Choices follow the other filters: with Steelhead selected, water types are those of steelhead profiles only.
  const steelheadWater = run({scope: scope('pacific-northwest'), species: 'Steelhead'}).waterChoices;
  for (const c of steelheadWater) assert.equal(run({scope: scope('pacific-northwest'), species: 'Steelhead', water: c.label}).total, c.count);
  // A value that arrives by URL and has no result is never added to the list as "(0)".
  const zero = run({scope: scope('florida'), species: 'Steelhead'});
  assert.ok(!zero.speciesChoices.some(c => c.label === 'Steelhead'));
  assert.ok(!html({scope: scope('florida'), species: 'Steelhead'}).includes('Steelhead ('));
  assert.ok(zero.speciesChoices.length <= 20);
  // Places: regions for All US, states for a region, nothing inside a state.
  assert.equal(run({}).places.length, 12);
  assert.deepEqual(run({scope: scope('pacific-northwest')}).places.map(p => p.label), ['Idaho', 'Oregon', 'Washington']);
  assert.deepEqual(run({scope: scope('florida')}).places, []);
});

test('a search with no result offers only broader searches that have results', () => {
  const none = run({scope: scope('florida'), species: 'Steelhead'});
  assert.equal(none.total, 0);
  assert.ok(none.recovery.length > 0 && none.recovery.length <= 3);
  for (const option of none.recovery) { assert.ok(option.total > 0); assert.equal(run(option.query, {recover: false}).total, option.total); }
  assert.ok(none.recovery.some(option => option.label === 'any species'));
});

test('results: stable order, 20 per page, page clamps, pages partition the matches, deep link counts the matches', () => {
  const all = run({scope: scope('gulf-coast')});
  assert.equal(all.rows.length, 20);
  assert.equal(all.pages, Math.ceil(all.total / 20));
  const seen = [];
  for (let page = 1; page <= all.pages; page += 1) seen.push(...run({scope: scope('gulf-coast'), page}).rows.map(r => r.id));
  assert.deepEqual(seen, all.ids);
  assert.equal(run({scope: scope('gulf-coast'), page: 9999}).page, all.pages);
  assert.deepEqual(run({q: 'dana rivers'}).ids.slice(0, 1), ['og-0000001'], 'an exact name comes first');
  const link = core.deepLink(run({scope: scope('pacific-northwest'), species: 'Steelhead'}).query, run({scope: scope('pacific-northwest'), species: 'Steelhead'}).total);
  const total = run({scope: scope('pacific-northwest'), species: 'Steelhead'}).total;
  assert.equal(link.href, '/search?scope=pacific-northwest&species=steelhead');
  assert.equal(link.label, `See all ${total} steelhead guides in the Pacific Northwest`);
  assert.match(core.deepLink({...core.DEFAULT_QUERY, scope: scope('california'), species: 'Halibut'}, 1).label, /^See the 1 halibut guide in California$/);
});

test('directory profiles stay richer than they claim: no water type, grouped species, registry area labelled as such', () => {
  const rivers = records.find(r => r.id === 'og-0000001');
  assert.deepEqual(rivers.species, ['Steelhead', 'Chinook salmon']);
  assert.deepEqual(rivers.waterTypes, []);
  assert.equal(rivers.placeLabel, 'Registry area');
  assert.deepEqual(records.find(r => r.id === 'wa-001').species, ['Halibut', 'Rockfish & cabezon']);
  assert.ok(!run({scope: scope('oregon'), water: 'Lake'}).ids.includes('og-0000001'));
  assert.ok(run({scope: scope('oregon'), species: 'Steelhead'}).ids.includes('og-0000001'));
  const locality = records.find(r => r.source === 'national' && r.placeLabel === 'Listed locality');
  assert.ok(locality, 'a locality keeps its own label and is never called a departure');
});

// ---- the page ---------------------------------------------------------------------------------------------
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const jsxRuntime = require('react/jsx-runtime');
const view = load('components/ScopedSearchView.tsx', {'@/lib/scoped-search/review-links': {canRateListing: () => true},'@/lib/national-profiles/pending-engagement': load('lib/national-profiles/pending-engagement.ts'), 'react/jsx-runtime': jsxRuntime, '@/lib/scoped-search/core': core});
const html = (query, extra = {}) => renderToStaticMarkup(React.createElement(view.ScopedSearchView, {result: run(query), geo, ...extra}));

test('no-JavaScript form: one GET form to /search, native selects, labelled in plain words, no script or handler', () => {
  const page = html({scope: scope('pacific-northwest'), species: 'Steelhead'});
  const form = page.match(/<form [^>]*>/)[0];
  assert.match(form, /class="scoped-form"/);
  assert.match(form, /method="get"/);
  assert.match(form, /action="\/search"/);
  assert.match(page, /<select name="scope">/);
  assert.match(page, /<select name="species">/);
  assert.match(page, /<input [^>]*type="search"[^>]*name="q"|<input [^>]*name="q"[^>]*type="search"/);
  assert.match(page, /<button type="submit">Search<\/button>/);
  assert.match(page, /Where to fish\?/);
  assert.match(page, /What to catch\?/);
  assert.doesNotMatch(page, /<script|onchange|onclick|onsubmit|localStorage|geolocation|<textarea|type="(?:email|tel|password)"/i);
  assert.match(page, /<option value="pacific-northwest" selected="">Pacific Northwest<\/option>/);
  assert.match(page, /<option value="steelhead" selected="">Steelhead \(\d+\)<\/option>/);
  assert.equal((page.match(/<option value="california"/g) ?? []).length, 1, 'a single-state region is listed once');
  // Species choices in the form are only those with results in the scope.
  assert.doesNotMatch(page, /<option value="tarpon"/);
  // Selecting the form values and submitting reproduces the canonical URL: the form fields are the query keys.
  const fields = [...page.matchAll(/<(?:select|input) [^>]*name="([a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(fields, ['scope', 'species', 'water', 'q']);
  // Every link stays on the site's own paths.
  for (const [, href] of page.matchAll(/<a [^>]*href="([^"]+)"/g)) assert.match(href, /^[/#]|^\/search/, href);
});

test('the page: 44 px controls, chips remove a filter, empty state offers only non-empty options, claim slots render nothing until present', () => {
  const css = read('app/globals.css');
  const block = css.slice(css.indexOf('/* Scoped search (patch 12)'));
  assert.match(block, /\.scoped-form select, \.scoped-form input\[type=search\] \{[^}]*min-height: 44px/);
  assert.match(block, /\.scoped-form button \{[^}]*min-height: 44px/);
  assert.match(block, /\.scoped-chips a[^{]*\{[^}]*min-height: 44px/);
  assert.match(block, /\.scoped-card h2 a \{[^}]*min-height: 44px/);
  assert.match(block, /font-size: 16px/, 'inputs at 16 px: no zoom on focus');
  assert.doesNotMatch(block.replace(/@media \([^)]*\)/g, ''), /min-width: \d{3,}px|[^-]width: \d{3,}px/, 'no fixed widths that could overflow at 320 px');
  const page = html({scope: scope('pacific-northwest'), species: 'Steelhead', q: 'snake'});
  assert.match(page, /aria-label="Remove Steelhead"/);
  assert.match(page, /href="\/search\?scope=pacific-northwest&amp;q=snake"/);
  const empty = html({scope: scope('florida'), species: 'Steelhead'});
  assert.match(empty, /No guides match/);
  for (const [, href] of empty.matchAll(/aria-label="Try instead">.*?<\/ul>/g)) void href;
  assert.doesNotMatch(empty, /Try instead[^]*\(0\)/);
  assert.doesNotMatch(page, /Claimed|data-claimed="true"|published review/, 'nothing about claims or reviews until present');
  const record = {...records.find(r => r.source === 'national' && r.species.length), claimed: true, review: {text: '4.7 out of 5, 3 published reviews'}};
  const card = renderToStaticMarkup(React.createElement(view.ResultCard, {record}));
  assert.match(card, /Claimed/);
  assert.match(card, /4\.7 out of 5, 3 published reviews/);
  const plain = renderToStaticMarkup(React.createElement(view.ResultCard, {record: {...record, claimed: undefined, review: undefined}}));
  assert.doesNotMatch(plain, /Claimed|reviews/);
  assert.match(plain, /Listed guide/);
  assert.doesNotMatch(card + plain, /book|contact|price|\$\d/i, 'no booking, contact or price on a result');
  const directoryCard = renderToStaticMarkup(React.createElement(view.ResultCard, {record: records.find(r => r.id === 'og-0000001')}));
  assert.match(directoryCard, /Listed guide/);
  assert.doesNotMatch(directoryCard, /Directory/, 'an Oregon or Washington result is labelled like every other state');
  assert.match(directoryCard, /href="\/guides\/og-0000001"/);
  // The Oregon and Washington directory keeps its own richer search: linked, with the same state and words.
  assert.match(html({scope: scope('oregon'), q: 'dana'}), /href="\/guides\?state=Oregon&amp;q=dana"/);
  assert.doesNotMatch(html({scope: scope('florida')}), /\/guides/);
});

test('state pages, profile pages, home, /guides and /states link into the search pre-scoped', () => {
  const states = readdirSync('app').filter(name => existsSync(`app/${name}/catalog.ts`));
  assert.equal(states.length, 48);
  for (const slug of states) {
    // Patch 18: the page-foot links are written once in components/StatePage.tsx; each page hands over its macro region.
    const page = read(`app/${slug}/page.tsx`);
    assert.ok(read('components/StatePage.tsx').includes('<a href={`/search?scope=${slug}`}>Search {state} guides</a>'), `${slug}: state link`);
    assert.ok(page.includes(`<StatePage slug="${slug}"`), slug);
    const region = macro.states[Object.keys(macro.states).find(s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug)];
    const regionSlug = region.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (regionSlug !== slug) assert.ok(page.includes(`macro={{ slug: "${regionSlug}"`), `${slug}: region link`);
  }
  assert.match(read('lib/national-profiles/render.tsx'), /href=\{`\/search\?scope=\$\{data\.slug\}`\}/);
  // Patch 46: the home box is "Search" (GET /search?q=); the "Find a guide" link under it is gone.
  assert.match(read('app/page.tsx'), /action="\/search"/, 'the home box submits to /search');
  assert.doesNotMatch(read('app/page.tsx'), />Find a guide</);
  assert.match(read('app/guides/page.tsx'), /href="\/search"/);
  assert.match(read('app/states/page.tsx'), /href="\/search"/);
  // /guides itself (the Oregon and Washington search component) is not touched.
  assert.equal(existsSync('app/search/page.tsx'), true);
  assert.match(read('app/search/page.tsx'), /robots: \{ index: false, follow: true \}/);
});

test('no new dependency, no network, no personal data in the search code', () => {
  const sources = ['lib/scoped-search/core.ts', 'lib/scoped-search/live.ts', 'lib/scoped-search/phrase.ts', 'components/ScopedSearchView.tsx', 'app/search/page.tsx', 'lib/guide-finder/scoped.ts'].map(read).join('\n');
  assert.doesNotMatch(sources, /\bfetch\(|XMLHttpRequest|navigator\.|geolocation|localStorage|document\.cookie|process\.env/);
  const imports = [...sources.matchAll(/from '([^']+)'/g)].map(m => m[1]).filter(name => !name.startsWith('.') && !name.startsWith('@/'));
  // Patch 54: plus next/headers (the client address for the ask-anything rate limit) and react (the answer slot's ReactNode type).
  assert.deepEqual([...new Set(imports)].sort(), ['next', 'next/headers', 'next/navigation', 'react'], 'the Metadata type, redirect(), headers() and ReactNode');
});

test('canonical URLs: empty parameters redirect to the clean URL, an unrecognised value is explained instead', () => {
  const parse = text => core.parseScopedQuery(new URLSearchParams(text), geo);
  const redirect = text => { const {query, dropped} = parse(text); return core.canonicalRedirect(new URLSearchParams(text), query, dropped); };
  assert.equal(redirect('scope=florida&species=tarpon&water=&q='), '/search?scope=florida&species=tarpon');
  assert.equal(redirect('scope=&species=&water=&q='), '/search');
  assert.equal(redirect('scope=florida&species=Tarpon'), '/search?scope=florida&species=tarpon');
  assert.equal(redirect('scope=florida&page=1'), '/search?scope=florida');
  assert.equal(redirect('scope=florida&species=tarpon'), undefined);
  assert.equal(redirect('species=tarpon&scope=florida'), undefined, 'order of the incoming parameters does not matter');
  assert.equal(redirect('scope=narnia&species=unobtainium'), undefined, 'not redirected: the page shows a notice');
  assert.equal(core.canonicalRedirect({scope: 'florida', water: '', q: ''}, parse('scope=florida').query, []), '/search?scope=florida');
  const page = read('app/search/page.tsx');
  assert.match(page, /redirect\(clean\)/);
  assert.match(page, /alternates: \{ canonical: scopedUrl\(query\) \}/);
  assert.doesNotMatch(core.scopedUrl({scope: scope('florida'), q: '', water: '', species: ''}), /=&|&$|\?$|=$/);
});

test('notices for a visitor: plain words, no field names', () => {
  const words = dropped => core.ignoredNotice(dropped);
  assert.equal(words(['scope', 'species']), 'We could not find that place or species, so here are all guides.');
  assert.equal(words(['scope']), 'We could not find that place, so here are guides from everywhere.');
  assert.match(words(['species']), /^We could not find that species/);
  assert.match(words(['water']), /^We could not find that type of water/);
  for (const dropped of [['scope'], ['species'], ['water'], ['scope', 'species', 'water']]) assert.doesNotMatch(words(dropped), /scope|species:|water:|\bfield|parameter|ignored|recognised/i);
  const page = html({}, {dropped: ['scope', 'species']});
  assert.match(page, /We could not find that place or species, so here are all guides\./);
  assert.doesNotMatch(page, /not recognised|ignored/);
});

test('phone layout: the filters collapse to one line once a place or fish is set; open only when nothing is set; results lead', () => {
  const none = html({});
  assert.match(none, /<details class="scoped-filters" open="">/);
  const set = html({scope: scope('pacific-northwest'), species: 'Steelhead'});
  assert.match(set, /<details class="scoped-filters">/, 'closed with a place and species chosen');
  assert.match(set, /<summary>Change place or filters<\/summary>/);
  // Still one form and still every field, so the no-JavaScript submit works from the opened details.
  assert.equal((set.match(/<form /g) ?? []).length, 1);
  assert.deepEqual([...set.matchAll(/<(?:select|input) [^>]*name="([a-z]+)"/g)].map(m => m[1]), ['scope', 'species', 'water', 'q']);
  // Order on the page: heading, filters line, count, chips, first card.
  const at = text => set.indexOf(text);
  assert.ok(at('<h1>') < at('scoped-filters') && at('scoped-filters') < at('scoped-count') && at('scoped-count') < at('scoped-results'));
  const css = read('app/globals.css');
  assert.match(css, /\.scoped-search h1 \{ font-size: 30px/);
  assert.match(css, /\.scoped-filters summary \{[^}]*min-height: 44px/);
  assert.match(css, /\.scoped-fields \{ display: grid; grid-template-columns: 1fr 1fr/, 'scope and species on one row at phone width');
  // Check the rendered structure here. The browser test checks the actual fold.
  assert.ok(at('<h1>') >= 0);
  assert.ok((set.match(/<li class="scoped-card /g) ?? []).length >= 2);
});

test('the one-row state picker rule stays in the stylesheet; the home page no longer uses it (patch 14)', () => {
  const css = read('app/globals.css');
  assert.match(css, /@media \(max-width: 680px\) \{ \.state-picker h2 \{[^}]*\} \.state-picker > ul li:nth-child\(n\+3\):not\(:last-child\) \{ display: none; \}/);
  assert.doesNotMatch(read('app/page.tsx'), /state-picker|PUBLISHED_STATE_COUNT/, 'patch 14: the home page no longer carries the picker (it lives on /states and in the footer)');
});

test('national search keeps new profiles browsable and offers ratings only for registered guides', () => {
  const waiting = load('lib/national-profiles/pending-engagement.ts').pendingEngagementPaths;
  for (const record of records.filter(r => r.source === 'national')) {
    const card = renderToStaticMarkup(React.createElement(view.ResultCard, {record}));
    assert.ok(card.includes('href="' + record.href + '"'), record.href);
    assert.equal(card.includes('?intent=review#write-review'), !waiting.has(record.href), record.href);
  }
});

test('a matching business name appears separately from species-filtered results', () => {
  const namesakes = records.filter(record => record.name === 'Albacore Charters');
  assert.equal(namesakes.length, 1);
  const form = html({species: 'Albacore'}, {namesakes});
  const suggestion = form.slice(form.indexOf('Looking for'), form.indexOf('class="scoped-count"'));
  assert.ok(suggestion.includes('href="' + namesakes[0].href + '"'));
  assert.ok(suggestion.includes('Massachusetts'));
  assert.ok(!suggestion.includes('intent=review'));
  assert.ok(!html({species: 'Albacore'}).includes('Looking for'));
});

// ---- reading a phrase: which words are places -----------------------------------------------------
const places = load('lib/guide-finder/places.ts');
const phrase = load('lib/scoped-search/phrase.ts', {'../captain-fishing/catalog.mjs': await import('../lib/captain-fishing/catalog.mjs'), './core': core, '../guide-finder/places': places});
const read_ = text => phrase.interpretPhrase(text, records, geo);
const matching = query => core.matchingRecords(records, geo, query);

test('phrase: "Kentucky Lake" means the lake, in Kentucky and Tennessee', () => {
  for (const text of ['Kentucky Lake', 'crappie Kentucky Lake']) {
    const {query} = read_(text);
    assert.equal(query.q, 'kentucky lake', text);
    assert.notEqual(query.scope.name, 'Kentucky', text);
    const found = matching(query);
    assert.deepEqual([...new Set(found.map(record => record.state))].sort(), ['Kentucky', 'Tennessee'], text);
    for (const record of found) assert.match(record.hay, /\bkentucky lake\b/, record.name);
  }
  // A link with the state chosen is narrowed to the lake too, not to every lake in the state.
  const inState = matching({...core.parseScopedQuery(new URLSearchParams('q=Kentucky Lake&scope=kentucky'), geo).query});
  assert.ok(inState.length > 0);
  for (const record of inState) assert.match(record.hay, /\bkentucky lake\b/, record.name);
  assert.ok(!inState.some(record => /lake cumberland/i.test(record.name)));
});

test('phrase: general lake wording and a later state mention still set the state', () => {
  for (const [text, state] of [['Colorado lake fishing', 'Colorado'], ['Texas lakes', 'Texas'], ['Ohio lake fishing', 'Ohio'], ['Kentucky Lake Kentucky', 'Kentucky'], ['Virginia Beach Virginia', 'Virginia'], ['ice fishing Devils Lake North Dakota', 'North Dakota']]) {
    assert.equal(read_(text).query.scope.name, state, text);
  }
  assert.equal(read_('Port Washington fishing').query.q, 'port washington');
});

test('phrase: group size is left out, and said', () => {
  const plain = read_('halibut Homer Alaska');
  for (const text of ['halibut Homer Alaska for 6', 'halibut Homer Alaska, party of six']) {
    const result = read_(text);
    assert.deepEqual(result.query, plain.query, text);
    assert.equal(result.clean, false);
    assert.match(result.note, /group size/i);
  }
  assert.doesNotMatch(read_('fishing for 4 hours in Destin').note ?? '', /group size/i);
});

test('phrase: "ice fishing" does not match the word "service"', () => {
  const lake = matching(read_('Devils Lake').query);
  const ice = read_('Devils Lake ice fishing');
  assert.equal(ice.query.q, 'devils lake');
  assert.equal(matching(ice.query).length, lake.length);
  assert.equal(ice.clean, false);
  assert.match(ice.note, /ice fishing/);
});

test('phrase: a place with a state name in it is kept when the other words match nothing', () => {
  const lake = read_('pontoon crappie Kentucky Lake in April');
  assert.equal(lake.query.q, 'kentucky lake');
  assert.ok(matching(lake.query).length > 0);
  assert.equal(lake.clean, false);
  // No catfish guide lists Kansas City: the state's catfish guides, not the whole country's.
  const city = read_('Kansas City catfish');
  assert.equal(city.query.scope.name, 'Kansas');
  assert.ok(matching(city.query).length > 0);
  // "Walker Lake" is its own water, so the state after it is the state.
  assert.equal(read_('Walker Lake Nevada').query.scope.name, 'Nevada');
});

test('a browse is in name order, and a place name in a query must be carried whole', () => {
  const g = {regions: ['South'], stateRegion: {Kentucky: 'South', Ohio: 'South'}};
  const record = (id, name, hay) => ({id, source: 'national', href: '/x/' + id, name, state: 'Kentucky', species: [], waterTypes: [], hay});
  const list = [
    record('d', 'Zed Guides', 'zed guides | kentucky | barkley lake'),
    record('c', 'The Alpha Charters, LLC', 'the alpha charters llc | kentucky lake'),
    record('b', 'Capt. Mike', 'capt mike | lake erie'),
    record('a', 'Alpha Charters', 'alpha charters | lake barkley | erie county'),
  ];
  const ids = q => core.runScopedSearch(list, g, {...core.DEFAULT_QUERY, q}, {recover: false}).ids;
  assert.deepEqual(ids(''), ['a', 'c', 'b', 'd'], 'by name key ("The", "Capt." and "LLC" left out), then id');
  assert.deepEqual(ids('kentucky lake'), ['c'], 'not every lake in Kentucky');
  assert.deepEqual(ids('lake erie'), ['b'], 'not "lake" and "erie" apart');
  assert.deepEqual(ids('lake'), ['a', 'c', 'b', 'd'], 'one ordinary word stays loose');
});
