// Patch 14 (home simplification): the phrase parser behind /search?q=, the old-home-link redirects, the home page content and the review wording.
// Run from the application root: node --test tests/home-simplify.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(`${process.cwd()}/`);
const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}, env = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  new Function('exports', 'require', 'process', code)(exports, key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; }, {env});
  return exports;
}
const json = path => JSON.parse(read(path));
const core = load('lib/scoped-search/core.ts', {'./species-groups.json': json('lib/scoped-search/species-groups.json')});
const places = load('lib/guide-finder/places.ts');
const phrase = load('lib/scoped-search/phrase.ts', {'../captain-fishing/catalog.mjs': await import('../lib/captain-fishing/catalog.mjs'), './core': core, '../guide-finder/places': places});
const macro = json('lib/national-profiles/macro-regions.json');
const geo = {regions: macro.macro_regions, stateRegion: macro.states};
const national = json('lib/national-profiles/profiles-index.json');

// The real national index plus a small directory built to the same shape as the live one: twelve Oregon steelhead guides that name
// Tillamook water, one Washington guide that does too, a Seattle guide and a named guide.
const dir = (id, name, state, extra = {}) => ({id, name, business: null, states: [state], href: `/guides/${id}`, areas: ['North Coast'], advertisedSpecies: [], advertisedWaters: [], ...extra});
const directory = [
  ...Array.from({length: 12}, (_, i) => dir(`og-t${i}`, `Tillamook Test Guide ${i}`, 'Oregon', {advertisedSpecies: ['Steelhead'], advertisedWaters: ['Tillamook Bay']})),
  dir('wa-t1', 'Lee Harbor', 'Washington', {advertisedSpecies: ['Steelhead'], advertisedWaters: ['Tillamook Bay']}),
  dir('wa-s1', 'Pat Seattle', 'Washington', {areas: ['Seattle'], advertisedSpecies: ['Chinook Salmon']}),
  dir('og-n1', 'Dana Rivers', 'Oregon', {business: 'Lower Canyon Drift Co', advertisedSpecies: ['Steelhead']}),
];
const records = core.buildRecords(directory, national, geo).records;
const read1 = text => phrase.interpretPhrase(text, records, geo);
const url = interpretation => core.scopedUrl(interpretation.query);
const total = query => core.runScopedSearch(records, geo, query, {recover: false}).total;

test('phrase: the example searches resolve to their canonical scoped URL', () => {
  const clean = (text, expected) => { const got = read1(text); assert.equal(url(got), expected, text); assert.equal(got.clean, true, text); assert.ok(total(got.query) > 0, `${text} has results`); };
  // Patch 35: the Washington guide in the fixture fishes Tillamook Bay too, so the place is the region that holds every match.
  clean('steelhead near Tillamook', '/search?scope=pacific-northwest&species=steelhead&q=tillamook');
  clean('walleye Lake Erie', '/search?species=walleye&q=lake+erie');
  clean('tarpon Florida Keys', '/search?scope=florida&species=tarpon&q=keys');
  clean('halibut Homer', '/search?scope=alaska&species=halibut&q=homer');
  clean('redfish Louisiana', '/search?scope=louisiana&species=redfish');
  clean('Dana Rivers', '/search?scope=oregon&q=dana+rivers');
  clean('walleye in Ohio', '/search?scope=ohio&species=walleye');
  clean('best charter fishing in New Mexico', '/search?scope=new-mexico');
  clean('smallmouth bass Great Lakes', '/search?scope=great-lakes-and-midwest&species=smallmouth-bass');
  clean('striped bass Cape Cod', '/search?scope=massachusetts&species=striped-bass&q=cape+cod');
  clean('steelhead', '/search?species=steelhead');
  clean('', '/search');
});

test('phrase: it is the same species and place reading Guide Finder uses (core.findSpeciesInText, resolveScope)', () => {
  for (const text of ['steelhead near Tillamook', 'any smallies in Ohio', 'king salmon Alaska', 'redfish Texas', 'kings Ketchikan', 'musky Wisconsin']) {
    const got = read1(text);
    assert.equal(got.query.species, core.findSpeciesInText(text) ?? '', text);
  }
  assert.equal(read1('any smallies in Ohio').query.scope.slug, 'ohio');
  assert.equal(read1('kings Ketchikan').query.species, 'Chinook salmon');
  assert.equal(read1('trout in Ohio').query.scope.slug, 'ohio', '"in" is not Indiana');
  assert.equal(read1('trout or salmon').query.scope.kind, 'all', 'a conjunction is not a postal suffix');
  assert.equal(read1('trout or salmon OR').query.scope.slug, 'oregon', 'an explicit uppercase suffix scopes the search');
  assert.equal(read1('bass in New Mexico').query.scope.slug, 'new-mexico', 'New Mexico is not Mexico');
  assert.equal(read1('bass in West Virginia').query.scope.slug, 'west-virginia');
});

test('phrase (patch 35): a town or water searches the smallest place that holds every listing it matches, never fewer guides', () => {
  assert.equal(read1('steelhead Tillamook').query.scope.slug, 'pacific-northwest', '12 Oregon guides and 1 Washington guide fish Tillamook water: none is cut off');
  assert.equal(total(read1('steelhead Tillamook').query), 13);
  assert.equal(read1('Lake Erie').query.scope.kind, 'all', 'Ohio, Michigan, New York and Pennsylvania: no single place');
  assert.equal(read1('tillamook').query.scope.slug, 'pacific-northwest');
  assert.equal(read1('Lower Canyon Drift').query.scope.slug, 'oregon', 'one Oregon match: Oregon');
});

test('phrase: what is not clean says so in plain words and never redirects', () => {
  const family = read1('family trip Seattle');
  assert.equal(family.clean, false);
  assert.match(family.note, /There is no filter for “family” yet, so it was left out\./);
  assert.equal(family.query.scope.slug, 'washington');
  assert.equal(family.query.q, 'seattle');
  assert.ok(total(family.query) > 0);

  const typo = read1('steelhaed near Tillamook');
  assert.equal(typo.clean, false);
  assert.match(typo.note, /We read “steelhaed” as “steelhead”\./);
  assert.equal(url(typo), '/search?scope=pacific-northwest&species=steelhead&q=tillamook');
  assert.equal(read1('tarpn Florida').query.species, 'Tarpon');

  const abroad = read1('salmon British Columbia');
  assert.equal(abroad.clean, false);
  assert.match(abroad.note, /There are no guides in British Columbia on Rate Your Guide yet\. The nearest places with listings are Washington, Alaska, Idaho and Montana\./);
  assert.equal(abroad.query.scope.kind, 'all', 'nearby states are offered in words, never as matches');
  assert.equal(abroad.query.species, 'Salmon (any)', 'patch 35: "salmon" is any salmon');

  const local = read1('walleye guide Chicago');
  assert.equal(local.clean, true);
  assert.equal(local.query.scope.slug, 'illinois');
  assert.equal(local.query.species, 'Walleye');
  assert.equal(local.query.q, 'chicago');
  assert.ok(total(local.query) > 0);
  assert.equal(local.note, undefined);
  const city = read1('charters in Chicago');
  assert.equal(city.clean, true);
  assert.equal(city.query.q, 'chicago');
  assert.ok(total(city.query) > 0);
  assert.equal(city.query.scope.slug, 'illinois');

  const nothing = read1('nonsense xyzzy qwerty');
  assert.equal(nothing.clean, false);
  assert.match(nothing.note, /No guide matched “nonsense xyzzy qwerty”, so this shows all guides\./);
  assert.equal(nothing.query.q, '');
  assert.ok(total(nothing.query) > 0);

  for (const got of [family, typo, abroad, nothing]) assert.doesNotMatch(got.note, /scope|species:|\bfield|parameter|undefined|null/i);
});

test('phrase: every clean result round-trips through its URL and is stable (no redirect loop)', () => {
  const phrases = ['steelhead near Tillamook', 'walleye Lake Erie', 'tarpon Florida Keys', 'halibut Homer', 'redfish Louisiana', 'Dana Rivers', 'musky Wisconsin', 'fly fishing Montana', 'smallmouth bass Great Lakes'];
  for (const text of phrases) {
    const got = read1(text);
    assert.equal(got.clean, true, text);
    const target = core.scopedUrl(got.query);
    const parsed = core.parseScopedQuery(new URLSearchParams(target.split('?')[1] ?? ''), geo);
    assert.deepEqual(parsed.dropped, [], text);
    assert.equal(core.scopedUrl(parsed.query), target, text);
    assert.equal(core.canonicalRedirect(new URLSearchParams(target.split('?')[1] ?? ''), parsed.query, parsed.dropped), undefined, `${text}: the target is already canonical`);
  }
  // The page reads a phrase only from a bare ?q=; the scoped URL carries other parameters, so it is never read twice.
  const page = read('app/search/page.tsx');
  assert.match(page, /Object\.keys\(raw\)\.every\(\(key\) => key === 'q'\)/);
  assert.match(page, /interpretPhrase\(query\.q, scopedRecords\(\), scopeGeo, captain\)/);
  assert.match(page, /if \(target !== scopedUrl\(query\)\) redirect\(target\)/);
});

test('phrase: no model, no network, no new dependency', () => {
  const source = read('lib/scoped-search/phrase.ts');
  assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|process\.env|provider|openai|anthropic/i);
  assert.deepEqual([...source.matchAll(/from '([^']+)'/g)].map(m => m[1]).sort(), ['../captain-fishing/catalog.mjs', '../guide-finder/places', './core', './core']);
});

// ---- old home links ---------------------------------------------------------------------------------------

const redirect = load('lib/home-redirect.ts');

test('old home-page search links move permanently to the same search on /guides', () => {
  assert.equal(redirect.LEGACY_HOME_STATUS, 301);
  assert.equal(redirect.legacyHomeTarget('/', '?state=Oregon'), '/guides?state=Oregon');
  assert.equal(redirect.legacyHomeTarget('/', '?q=steelhead&state=Washington&page=2'), '/guides?q=steelhead&state=Washington&page=2');
  assert.equal(redirect.legacyHomeTarget('/', '?species=Steelhead&water=Rogue+River&month=10&method=Drift'), '/guides?species=Steelhead&water=Rogue+River&month=10&method=Drift');
  assert.equal(redirect.legacyHomeTarget('/', '?q=a%26b%20c'), '/guides?q=a%26b+c', 'values stay encoded');
  assert.equal(redirect.legacyHomeTarget('/', '?utm_source=x&q=lake'), '/guides?q=lake', 'tracking tags are dropped, the search stays');
  assert.equal(redirect.legacyHomeTarget('/', '?state=Oregon&state=Washington'), '/guides?state=Oregon&state=Washington', 'a repeated key is kept as written: /guides rejects it exactly as the home page did');
  assert.equal(redirect.legacyHomeTarget('/', '?utm_source=x'), undefined, 'a tracking tag alone stays on the home page');
  assert.equal(redirect.legacyHomeTarget('/', ''), undefined);
  assert.equal(redirect.legacyHomeTarget('/guides', '?q=x'), undefined);
  assert.equal(redirect.legacyHomeTarget('/states', '?state=Oregon'), undefined);
  // Every key the home directory search ever read.
  const keys = /const keys=new Set\(\[([^\]]+)\]\)/.exec(read('lib/directory-url.ts'))[1].split(',').map(key => key.trim().replace(/'/g, ''));
  assert.deepEqual([...redirect.LEGACY_HOME_KEYS].sort(), keys.sort());
  for (const key of keys) assert.equal(redirect.legacyHomeTarget('/', `?${key}=x`), `/guides?${key}=x`, key);
});

test('middleware: the redirect is a real 301 and touches nothing else', () => {
  const calls = [];
  const response = extra => ({headers: {set() {}}, ...extra});
  const next = {NextResponse: {next: () => response({kind: 'next'}), redirect: (to, status) => { calls.push([String(to), status]); return response({kind: 'redirect', status, url: String(to)}); }}};
  const share = load('lib/canonical-share.ts', {}, {VERCEL_ENV: 'production'});
  const mw = load('middleware.ts', {'next/server': next, './lib/canonical-share': share, './lib/national-profiles/redirects': {PROFILE_REDIRECT_STATUS: 301, profileRedirectTarget: () => null}, './lib/home-redirect': redirect, './lib/legacy-host-redirect': {LEGACY_HOST_REDIRECT_STATUS: 308, legacyHostRedirectUrl: () => undefined}, './lib/retired-pages': load('lib/retired-pages.ts')});
  const request = (pathname, search = '') => ({nextUrl: {pathname, search}, url: `https://rateyourguide.com${pathname}${search}`, headers: {get: () => 'rateyourguide.com'}});
  const moved = mw.middleware(request('/', '?state=Oregon&species=Steelhead&q=tillamook'));
  assert.equal(moved.kind, 'redirect');
  assert.equal(moved.status, 301);
  assert.equal(moved.url, 'https://rateyourguide.com/guides?state=Oregon&species=Steelhead&q=tillamook');
  for (const [path, search] of [['/', ''], ['/', '?utm_source=x'], ['/guides', '?state=Oregon'], ['/search', '?q=steelhead'], ['/states', '']]) assert.equal(mw.middleware(request(path, search)).kind, 'next', path + search);
  assert.equal(calls.length, 1);
});

// ---- the home page ----------------------------------------------------------------------------------------

const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const jsxRuntime = require('react/jsx-runtime');
const Link = ({href, children, ...rest}) => React.createElement('a', {href, ...rest}, children);
// Patch 46: the place tiles are their own server component (components/HomeWaters.tsx, tested in home-search-trust-waters.test.mjs).
// By default it renders nothing here, so the hero checks below see the hero alone. Patch 48: Dock Talk is no longer on the home page.
function home({sponsored = false, places = () => null} = {}) {
  const page = load('app/page.tsx', {
    '@/components/HomeWaters': {__esModule: true, default: places},
    '@/components/WebsiteOfferBand': {__esModule: true, default: () => null},
    '@/components/GuideFinder': {__esModule: true, default: () => null},
    '@/lib/guide-finder/config': {homeConciergeAvailable: () => false},
    'react/jsx-runtime': jsxRuntime, 'next/link': {__esModule: true, default: Link}, 'next/headers': {headers: async () => new Headers()},
    './home.module.css': new Proxy({}, {get: (_, key) => String(key)}), '@/lib/canonical-share': {isProductionApex: () => false, publicPageMetadata: () => ({})},
    '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({searchEnabled: sponsored})}
  });
  return renderToStaticMarkup(React.createElement(page.default));
}

test('home (patch 21, 46): a rating headline, one box, one "Search" button, no links under it, one line of trust text', () => {
  const page = home();
  assert.match(page, /<h1>Rate your fishing guide\.<\/h1>/);
  assert.match(page, /Your rating helps other anglers pick a guide\./);
  assert.equal((page.match(/<form /g) ?? []).length, 1);
  assert.equal((page.match(/<input /g) ?? []).length, 1);
  assert.match(page, /<input [^>]*placeholder="Guide name, river, town or fish"/);
  assert.match(page, /<input [^>]*name="q"/);
  assert.match(page, /<input [^>]*type="search"/);
  assert.match(page, /<label for="home-q"[^>]*>Guide name, river, town or fish<\/label>/, 'the box has a label for screen readers');
  assert.match(page, /<button type="submit">Search<\/button>/);
  assert.equal((page.match(/<button/g) ?? []).length, 1);
  assert.deepEqual([...page.matchAll(/<a href="([^"]+)"/g)], [], 'patch 46: no "Find a guide" or "Browse by state" link under the box');
  assert.ok(page.indexOf('Search</button>') < page.indexOf('Independent by design'), 'the trust line sits under the box');
  // Nothing of the old page, and no claims about verification or closed reviews.
  assert.doesNotMatch(page, /Ask Guide Finder|guide-finder|<figure|<details|<section|state-picker|state-orwa|Claim your guide listing|For guides|Dock Talk|<select|<option/);
  assert.doesNotMatch(page, /verified|not open yet|unavailable|closed|role="status"/i);
  assert.doesNotMatch(page.replace(/ alt="[^"]*"/, ''), /Oregon|Washington|Florida|Texas|Alabama|A to Z/, 'no state name outside the photo description, so no state looks privileged');
  assert.ok(page.length < 3000, `static home markup is ${page.length} bytes`);
});

test('home (patch 46): the form is a plain GET to the search results /search?q=; no Guide Finder button, no script, no handler', () => {
  const page = home();
  assert.match(page, /<form [^>]*method="get"[^>]*action="\/search"|<form [^>]*action="\/search"[^>]*method="get"/);
  assert.doesNotMatch(page, /action="\/write-review"/);
  assert.doesNotMatch(page, /Ask Guide Finder|formAction|formaction|\/guide-finder/, 'the default homepage remains plain search');
  assert.doesNotMatch(page, /<script|onsubmit|onclick|onchange|javascript:/i);
  // Patch 52: the header no longer has "Write a Review" and its page is gone (old links redirect to the home search).
  assert.doesNotMatch(read('app/layout.tsx'), /write-review|Write a Review/i);
  assert.equal(existsSync('app/write-review'), false);
  assert.match(read('lib/directory-url.ts'), /const q=single\('q'\)/);
  // Guide Finder itself is untouched and still has its route.
  assert.ok(existsSync('app/guide-finder/page.tsx'));
});

test('home (patch 15/21): no review-availability sentence at all, the trust line, sponsorship wording', () => {
  assert.doesNotMatch(home(), /not open yet|unavailable|role="status"/);
  const source = read('app/page.tsx');
  assert.doesNotMatch(source, /review-availability|reviewsOpen|RMG_LAUNCH_ENABLED|not open yet|process\.env\.(?!RMG_GOOGLE)/);
  assert.equal(existsSync('lib/review-availability.ts'), false, 'the helper file is gone');
  assert.doesNotMatch(home(), /all 50 states/);
  assert.match(home({sponsored: true}), /Sponsored results are labeled/);
  assert.match(home({sponsored: false}), /guide rankings cannot be purchased/i);
  assert.doesNotMatch(home({sponsored: false}), /Sponsored results/);
});

test('header and footer (patch 15): the site reads as national', () => {
  const layout = read('app/layout.tsx');
  const header = layout.slice(layout.indexOf('<header>'), layout.indexOf('</header>'));
  assert.doesNotMatch(header, /Oregon|Washington|href="\/guides"/);
  assert.equal((header.match(/>Browse by state</g) ?? []).length, 1);
  assert.match(header, /<Link href="\/states">Browse by state<\/Link>/);
  assert.doesNotMatch(layout, /Find your guide/);
  // Patch 41: the footer no longer carries the regional directory line; Oregon and Washington lead its state list.
  assert.doesNotMatch(layout, /Oregon and Washington guide (search|directory)|footer-finder/);
  assert.match(layout, /FOOTER_STATE_LINKS\.map/);
  // All 50 states read the same on /states: no state is singled out as a directory.
  assert.doesNotMatch(read('app/states/page.tsx').replace(/\/\*\*[^]*?\*\//g, ''), /Oregon|Washington|Directory<|state-tag/);
});

test('home: it no longer imports the directory, the charters, the photo, the dock or the state lists', () => {
  const source = read('app/page.tsx');
  assert.doesNotMatch(source, /@\/lib\/directory|charter-offerings|UnifiedSearch|next\/image|columbia-gorge|DockReviews|@\/lib\/dock-talk|@\/lib\/markets|GuideFinderMount|lucide-react|for-guides/);
  // Patch 48: no Dock Talk on the home page at all (patch 45's card section is removed); the page reads no review data.
  assert.doesNotMatch(source, /HomeDockTalk|home-dock|getPublishedDockReviews/);
  assert.doesNotMatch(read('app/home.module.css'), /\.photo|\.dock|\.captainEntry|\.browse/);
  // The footer keeps Oregon, Washington, the ten largest states and All states; the A to Z list and every state page stay on /states.
  const layout = read('app/layout.tsx');
  assert.match(layout, /FOOTER_STATE_LINKS\.map/);
  assert.match(layout, /For guides/);
});

test('home (patch 46, 48): the place tiles come directly after the hero and the trust line, no Dock Talk, and nothing else on the page changes', () => {
  const tiles = '<section id="browse-by-place">Browse by place</section>';
  const withPlaces = home({places: () => React.createElement('section', {id: 'browse-by-place'}, 'Browse by place')});
  const without = home();
  assert.ok(withPlaces.includes(tiles));
  assert.equal(withPlaces.replace(tiles, ''), without, 'the hero, the search and the trust line are the same with or without the tiles');
  assert.ok(withPlaces.indexOf('Listings come from public sources') < withPlaces.indexOf(tiles), 'the place tiles sit below the hero and the trust line');
  assert.ok(withPlaces.endsWith('</div>' + tiles + '</main>'), 'directly below the hero, the last thing on the page');
  assert.doesNotMatch(withPlaces, /Dock Talk|dock-talk|href="\/reviews"/);
});

test('full names keep species, dates, punctuation and trip terms without inventing filters', () => {
  for (const name of ['Wahoo Watersports', 'Cotter Trout Lodge', 'D&G Charters', 'Around The Bend Fly Fishing', 'Captain Jack Fishing Charters']) {
    const match = national.find(row => row.name === name);
    assert.ok(match, name);
    const parsed = read1(name.toLowerCase());
    assert.equal(parsed.clean, true);
    assert.equal(parsed.query.species, '');
    assert.equal(parsed.query.q, core.normalize(name));
    const results = core.runScopedSearch(records, geo, parsed.query);
    assert.ok(results.ids.slice(0, 5).includes(match.id), name);
  }
  assert.equal(read1('Alaska salmon guides').query.species, core.findSpeciesInText('salmon'));
  assert.equal(read1('Florida fishing charters').query.q, '');
  assert.equal(read1('"Alaska salmon guides"').query.q, 'alaska salmon guides');
  assert.equal(phrase.exactListingName('Which guides near Cotter Trout Lodge?', records, geo), undefined);
});

test('shared full names keep every namesake and never reuse another record set’s cache', () => {
  const name = 'May Day Trout Adventures';
  const first = dir('og-may', 'Jane Creek', 'Oregon', {business: name});
  const second = dir('wa-may', name, 'Washington');
  const both = core.buildRecords([first, second], [], geo).records;
  const query = phrase.interpretPhrase(name, both, geo).query;
  assert.equal(query.scope.slug, 'pacific-northwest');
  assert.equal(query.q, 'may day trout adventures');
  assert.equal(query.species, '');
  assert.deepEqual([...core.runScopedSearch(both, geo, query).ids].sort(), ['og-may', 'wa-may']);
  assert.equal(phrase.exactListingName(name, records, geo), undefined);
});
