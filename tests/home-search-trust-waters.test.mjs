// Patch 46: the home box searches (/search?q=), the links under it are gone, one trust line under it, WCAG AA contrast of the hero
// and header buttons from app/theme.css, a "Rate" link on every search result, and the "Browse by place" tiles from real listings.
// Run from the application root: node --test tests/home-search-trust-waters.test.mjs   (needs `typescript`, `react`, `react-dom`; no network)
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(`${process.cwd()}/`);
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const read = path => readFileSync(path, 'utf8');

// Loads a TypeScript module graph the way Next resolves it (@/ = the application root). Stubs win; CSS modules are class-name proxies.
// One module cache per stubs object, so a page loaded with other stubs is loaded again. Values made inside the loaded code belong to
// another realm, so compare them through plain() (JSON) with deepEqual.
const caches = new WeakMap();
const NO_STUBS = {};
const plain = value => JSON.parse(JSON.stringify(value));
function load(file, stubs = NO_STUBS, env = {}) {
  const path = resolve(file);
  if (!caches.has(stubs)) caches.set(stubs, new Map());
  const modules = caches.get(stubs);
  const cacheKey = path + JSON.stringify(env);
  if (modules.has(cacheKey)) return modules.get(cacheKey);
  const localRequire = createRequire(path);
  const exports = {};
  modules.set(cacheKey, exports);
  const js = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  vm.runInNewContext(js, {exports, module: {exports}, URL, URLSearchParams, AbortSignal, Intl, console, process: {env}, require(name) {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (name.endsWith('.module.css')) return {__esModule: true, default: new Proxy({}, {get: (_, key) => String(key)})};
    const target = name.startsWith('@/') ? resolve(name.slice(2)) : name;
    if (/\.(json|mjs)$/.test(target)) return localRequire(target);
    if (target.startsWith('.') || target.startsWith('/')) {
      const base = resolve(path, '..', target);
      for (const ext of ['.ts', '.tsx']) if (existsSync(base + ext)) return load(base + ext, stubs, env);
    }
    return require(name);
  }}, {filename: path});
  return exports;
}
const Link = ({href, children, prefetch: _prefetch, ...rest}) => React.createElement('a', {href, ...rest}, children);
const linkStub = {__esModule: true, default: Link};

// ---- 1. the box searches --------------------------------------------------------------------------------------------------------

function home({sponsored = false} = {}) {
  const page = load('app/page.tsx', {
    'next/headers': {headers: async () => new Headers()}, '@/lib/canonical-share': {isProductionApex: () => false, publicPageMetadata: () => ({})},
    '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({searchEnabled: sponsored})},
    '@/components/HomeWaters': {__esModule: true, default: () => null},
    '@/components/WebsiteOfferBand': {__esModule: true, default: () => null},
  });
  return renderToStaticMarkup(React.createElement(page.default));
}

test('search routing: the home box is a plain GET form to /search with q, its button says "Search", Enter submits it (no script)', () => {
  const page = home();
  const form = page.match(/<form [^>]*>/)[0];
  assert.match(form, /method="get"/);
  assert.match(form, /action="\/search"/);
  assert.match(form, /role="search"/);
  assert.match(page, /<input [^>]*name="q"/);
  assert.match(page, /<button type="submit">Search<\/button>/, 'a submit button: the button and Enter in the box both submit');
  assert.doesNotMatch(page, /Rate a guide|action="\/write-review"|<script|onsubmit|onClick/i);
  // Patch 52: the top navigation no longer has "Write a Review"; this box is the way into rating.
  assert.doesNotMatch(read('app/layout.tsx'), /write-review|Write a Review/i);
});

test('search routing: /search reads a bare ?q= as words (real listings), and an empty box lands on plain /search', () => {
  const core = load('lib/scoped-search/core.ts');
  const live = load('lib/scoped-search/live.ts');
  const phrase = load('lib/scoped-search/phrase.ts');
  const records = live.scopedRecords();
  // What the page does with ?q=tillamook+salmon (app/search/page.tsx: interpretPhrase on a bare q, then redirect to the clean URL).
  const read1 = phrase.interpretPhrase('tillamook salmon', records, live.scopeGeo);
  const result = core.runScopedSearch(records, live.scopeGeo, read1.query, {recover: false});
  assert.ok(result.total > 0, 'tillamook salmon finds real guides');
  assert.ok(result.rows.every(row => row.href.startsWith('/')));
  // Empty box: the browser sends ?q= ; the page sends that to /search.
  const empty = core.parseScopedQuery({q: ''}, live.scopeGeo);
  assert.equal(core.canonicalRedirect({q: ''}, empty.query, empty.dropped), '/search');
  const page = read('app/search/page.tsx');
  assert.match(page, /if \(query\.q && dropped\.length === 0 && Object\.keys\(raw\)\.every\(\(key\) => key === 'q'\)\)/);
  assert.match(page, /const clean = note \? undefined : canonicalRedirect\(raw, query, dropped\);\n  if \(clean && !namesakes\) redirect\(clean\);/);
});

test('search results always link to the profile and offer the rating form when enabled', () => {
  const closed = load('components/ScopedSearchView.tsx');
  const view = load('components/ScopedSearchView.tsx', NO_STUBS, {RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true'});
  const record = {id: 'og-1', source: 'directory', href: '/guides/test-guide', name: 'Test Guide', state: 'Oregon', species: [], waterTypes: [], hay: ''};
  const html = renderToStaticMarkup(React.createElement(view.ResultCard, {record}));
  const disabled = renderToStaticMarkup(React.createElement(closed.ResultCard, {record}));
  assert.match(disabled, /View profile/);
  assert.doesNotMatch(disabled, /intent=review/);
  assert.match(html, /<a href="\/guides\/test-guide">Test Guide<\/a>/);
  assert.match(html, /<a href="\/guides\/test-guide">View profile<\/a>/);
  assert.match(html, /<a class="scoped-rate" href="\/guides\/test-guide\?intent=review#write-review" aria-label="Rate Test Guide">Rate<\/a>/);
  // The anchor is the one the profile's rating form has (directory and national profiles).
  assert.match(read('components/launch/GuideEngagement.tsx'), /id="write-review"/);
  const css = read('app/globals.css');
  assert.match(css, /\.scoped-actions a \{[^}]*min-height: 44px;/);
  assert.match(css, /\.scoped-actions \.scoped-rate \{[^}]*background: var\(--accent\); color: var\(--on-accent\);/);
});

// ---- 2. links removed, 3. one trust line ----------------------------------------------------------------------------------------

test('the "Find a guide" and "Browse by state" links under the box are gone; the header and footer keep Browse by state', () => {
  const page = home();
  assert.doesNotMatch(page, /Find a guide|Browse by state|href="\/states"|href="\/search"/);
  assert.doesNotMatch(read('app/page.tsx'), /styles\.links|next\/link/);
  assert.doesNotMatch(read('app/home.module.css'), /\.links/);
  const layout = read('app/layout.tsx');
  assert.match(layout.slice(layout.indexOf('<header>'), layout.indexOf('</header>')), /<Link href="\/states">Browse by state<\/Link>/);
  assert.match(layout.slice(layout.indexOf('<footer>'), layout.indexOf('</footer>')), /<p>Browse by state<\/p>/);
});

const CLAUSES = ['Independent by design', 'Ratings come from anglers', 'Listings come from public sources and are not live license checks'];

test('one trust line just under the box: independence plus every part of the old disclaimer', () => {
  for (const sponsored of [true, false]) {
    const page = home({sponsored});
    const line = page.match(/<p class="trust">([^<]*)<\/p>/);
    assert.ok(line, 'one trust paragraph');
    assert.equal((page.match(/class="trust"/g) ?? []).length, 1);
    const text = line[1];
    for (const clause of CLAUSES) assert.ok(text.includes(clause), `${clause} (sponsored ${sponsored})`);
    assert.ok(text.includes(sponsored ? 'Sponsored results are labeled' : 'Guide rankings cannot be purchased'));
    assert.equal(text, [...CLAUSES, sponsored ? 'Sponsored results are labeled' : 'Guide rankings cannot be purchased'].join(' · ') + '.');
    // Inside the hero, right after the form; no second disclaimer below the hero.
    assert.ok(page.indexOf('</form>') < page.indexOf('class="trust"') && page.indexOf('class="trust"') < page.indexOf('</div>'));
    assert.doesNotMatch(page, /class="muted"/);
  }
});

test('the footer keeps the © line and drops "Independent by design" (it is on the home page now)', () => {
  const layout = read('app/layout.tsx');
  const footer = layout.slice(layout.indexOf('<footer>'), layout.indexOf('</footer>'));
  assert.match(footer, /© \{new Date\(\)\.getFullYear\(\)\} \{BRAND_NAME\}\{process\.env\.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true'\?'':' · Pre-launch'\}/);
  assert.doesNotMatch(layout, /Independent by design/);
});

// ---- 4. WCAG AA contrast, from the exact colours in app/theme.css ------------------------------------------------------------------

const theme = read('app/theme.css');
const block = selector => { const at = theme.indexOf(selector + ' {'); assert.ok(at >= 0, selector); return theme.slice(at, theme.indexOf('}', at)); };
const tokens = text => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const root = tokens(block(':root'));
const hero = {...root, ...tokens(block('.hero'))};
function colour(value, scope) {
  for (let i = 0; i < 5; i++) { const ref = /^var\(--([\w-]+)\)$/.exec(value); if (!ref) break; value = scope[ref[1]]; }
  assert.match(value, /^#[0-9a-f]{6}$/i, `resolved colour ${value}`);
  return value;
}
const luminance = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('contrast: the hero "Search" button, at rest, hover and focus, is at least 4.5:1 (computed from theme.css)', () => {
  const css = read('app/home.module.css');
  assert.match(css, /\.search button \{[^}]*background: var\(--accent\); color: var\(--on-accent\);/);
  assert.doesNotMatch(css, /\.search button:hover/, 'hover keeps the resting colours');
  assert.match(theme, /\.hero \{[^}]*--accent: var\(--hero-accent\); --on-accent: #062321;/);
  const fill = colour('var(--accent)', hero), text = colour('var(--on-accent)', hero);
  assert.equal(fill, '#8fe3d9'); assert.equal(text, '#062321');
  assert.ok(ratio(text, fill) >= 4.5, `hero button ${ratio(text, fill).toFixed(2)}:1`);
  assert.ok(ratio(text, fill) > 11, 'measured 11.15:1');
  // Focus: the same fill and text plus a 3 px --focus ring, which must stand out 3:1 against the dark overlay it sits on.
  assert.match(css, /\.search button:focus-visible \{ outline: 3px solid var\(--focus\);/);
  assert.ok(ratio(colour('var(--focus)', hero), '#051214') >= 3);
});

test('contrast: the header "Claim your listing" button, at rest, hover and focus, is at least 4.5:1 (computed from theme.css)', () => {
  const globals = read('app/globals.css');
  assert.match(globals, /\.site-claim \{[^}]*background: var\(--accent\);\s*color: var\(--on-accent\);/);
  assert.match(globals, /\.site-claim:hover \{ background: var\(--accent\); \}/);
  assert.match(theme, /\.site-navigation \.site-claim, \.site-navigation \.site-claim:hover \{ color: var\(--on-accent\); \}/);
  const fill = colour('var(--accent)', root), text = colour('var(--on-accent)', root);
  assert.equal(fill, '#6fd6cb'); assert.equal(text, '#062321');
  assert.ok(ratio(text, fill) >= 4.5, `claim button ${ratio(text, fill).toFixed(2)}:1`);
  assert.ok(ratio(text, fill) > 9.5, 'measured 9.57:1');
  // Focus: the site-wide 3 px --focus ring on the page background.
  assert.match(theme, /:is\(a, button, input, select, textarea, summary\):focus-visible \{ outline: 3px solid var\(--focus\);/);
  assert.ok(ratio(colour('var(--focus)', root), colour('var(--bg)', root)) >= 3);
});

test('contrast: the new text pairs (trust line, result "Rate" button, place tiles) are at least 4.5:1', () => {
  // The trust line uses the hero's light secondary ink over the overlay; the worst case is the overlay over a white pixel.
  // Same method as theme-photos.test.mjs: the overlay where the text sits (its first two stops); rendered pixels are measured on the preview.
  const overlay = theme.match(/\.hero::before \{[^}]*rgba\((\d+), (\d+), (\d+), \.(\d+)\), rgba\((\d+), (\d+), (\d+), \.(\d+)\)/);
  const alpha = Math.min(Number(`0.${overlay[4]}`), Number(`0.${overlay[8]}`));
  const worst = '#' + [overlay[1], overlay[2], overlay[3]].map(c => Math.round(Number(c) * alpha + 255 * (1 - alpha)).toString(16).padStart(2, '0')).join('');
  assert.ok(ratio(colour('var(--ink-2)', hero), worst) >= 4.5, `trust line ${ratio(colour('var(--ink-2)', hero), worst).toFixed(2)}:1`);
  assert.ok(ratio(colour('var(--on-accent)', root), colour('var(--accent)', root)) >= 4.5, 'result Rate button');
  assert.ok(ratio(colour('var(--accent)', root), colour('var(--s2)', root)) >= 4.5, 'View profile link on a result card');
  for (const surface of ['--s1', '--s2']) {
    assert.ok(ratio(colour('var(--ink)', root), colour(`var(${surface})`, root)) >= 4.5, `tile name on ${surface}`);
    assert.ok(ratio(colour('var(--ink-2)', root), colour(`var(${surface})`, root)) >= 4.5, `tile count on ${surface}`);
  }
});

// ---- 5. Browse by place ---------------------------------------------------------------------------------------------------------

const waters = load('lib/home-waters.ts');
const core = load('lib/scoped-search/core.ts');

test('places: pure ranking from fixtures; nothing without listings, nothing invented', () => {
  const geo = {regions: ['Pacific Northwest', 'Gulf Coast'], stateRegion: {Oregon: 'Pacific Northwest', Washington: 'Pacific Northwest', Alabama: 'Gulf Coast', Texas: 'Gulf Coast'}};
  const rec = (id, state, place, placeLabel = 'Trip departure', name = 'Guide ' + id) => ({id, source: 'national', href: '/x/' + id, name, state, place, placeLabel, species: [], waterTypes: [], hay: `${name} ${place ?? ''}`.toLowerCase()});
  const records = [
    ...Array.from({length: 4}, (_, i) => rec('al' + i, 'Alabama', 'Orange Beach, AL')),
    ...Array.from({length: 3}, (_, i) => rec('tx' + i, 'Texas', 'Galveston, Texas')),
    rec('tx9', 'Texas', 'Galveston, TX'),
    rec('tx8', 'Texas', 'Lonely Town, TX'),
    ...Array.from({length: 5}, (_, i) => rec('or' + i, 'Oregon', 'Mid-Coast', 'Registry area')),
  ];
  const states = [{state: 'Alabama', href: '/alabama', cards: 4}, {state: 'Texas', href: '/texas', cards: 5}, {state: 'Oregon', href: '/oregon', cards: null}, {state: 'Washington', href: '/washington', cards: null}];
  const out = waters.homePlaces(states, records, geo);
  assert.deepEqual(plain(out.states).map(t => [t.label, t.count, t.href]), [['Oregon', 5, '/oregon'], ['Texas', 5, '/texas'], ['Alabama', 4, '/alabama']], 'Washington has no listing: no tile');
  assert.deepEqual(plain(out.towns).map(t => [t.label, t.detail, t.count, t.href]), [
    ['Galveston', 'Texas', 4, '/search?scope=texas&q=Galveston'],
    ['Orange Beach', 'Alabama', 4, '/search?scope=alabama&q=Orange+Beach'],
  ], 'one listing is not a popular town; a registry area is not a town; "Galveston, TX" and "Galveston, Texas" are one');
  assert.deepEqual(plain(waters.homePlaces([], [], geo)), {states: [], towns: []});
});

const live = load('lib/scoped-search/live.ts');
const markets = load('lib/markets.ts');

test('places: real data; every tile opens an existing page whose count is the number on the tile', () => {
  const records = live.scopedRecords();
  const places = waters.homePlaces(markets.STATE_ENTRIES, records, live.scopeGeo);
  assert.equal(places.states.length, waters.HOME_STATE_TILES);
  assert.ok(places.towns.length > 0 && places.towns.length <= waters.HOME_TOWN_TILES);
  const all = markets.STATE_ENTRIES.map(entry => ({...entry, count: entry.cards ?? core.runScopedSearch(records, live.scopeGeo, {scope: core.resolveScope(entry.state, live.scopeGeo), q: '', species: '', water: '', page: 1}, {recover: false}).total}));
  const expected = [...all].sort((a, b) => b.count - a.count || a.state.localeCompare(b.state, 'en')).slice(0, waters.HOME_STATE_TILES);
  assert.deepEqual(plain(places.states.map(t => [t.label, t.count, t.href])), expected.map(e => [e.state, e.count, e.href]), 'the states with the most listings, most first');
  for (const tile of places.states) {
    assert.ok(existsSync(`app${tile.href}/page.tsx`), `${tile.href} is a page`);
    const market = markets.LIVE_MARKETS.find(m => m.state === tile.label);
    if (market) assert.equal(tile.count, market.cards, `${tile.label}: the state page's own card count`);
  }
  for (const tile of places.towns) {
    const url = new URL(tile.href, 'https://rateyourguide.com');
    assert.equal(url.pathname, '/search');
    const parsed = core.parseScopedQuery(Object.fromEntries(url.searchParams), live.scopeGeo);
    assert.deepEqual(plain(parsed.dropped), []);
    assert.equal(core.canonicalRedirect(Object.fromEntries(url.searchParams), parsed.query, parsed.dropped), undefined, `${tile.href} is already the clean URL`);
    assert.equal(core.runScopedSearch(records, live.scopeGeo, parsed.query, {recover: false}).total, tile.count, `${tile.label}: the results page shows the tile's number`);
    assert.ok(records.some(r => r.state === tile.detail && waters.townName(r.place ?? '') === tile.label), `${tile.label} is a listing's own place`);
  }
});

test('places view: tiles link to their pages; no tiles, no section; a group with no tiles is left out', () => {
  const component = load('components/HomeWaters.tsx', {'next/link': linkStub});
  const render = places => renderToStaticMarkup(React.createElement(component.HomeWatersView, {places}));
  assert.equal(render({states: [], towns: []}), '');
  const html = render({states: [{key: 'texas', label: 'Texas', count: 373, href: '/texas'}], towns: []});
  assert.match(html, /<section [^>]*id="browse-by-place"/);
  assert.match(html, /<h2 id="home-places-heading">Browse by place<\/h2>/);
  assert.match(html, /<a href="\/texas" class="tile"><span class="name">Texas<\/span><span class="count">373 guides<\/span><\/a>/);
  assert.match(html, /<a href="\/states" class="all">All states/);
  assert.doesNotMatch(html, /Fishing towns/);
  const towns = render({states: [], towns: [{key: 'texas-galveston', label: 'Galveston', detail: 'Texas', count: 1, href: '/search?scope=texas&q=Galveston'}]});
  assert.match(towns, /<a href="\/search\?scope=texas&amp;q=Galveston" class="tile"><span class="name">Galveston<\/span><span class="count">Texas · 1 guide<\/span><\/a>/);
  assert.doesNotMatch(towns, /<h3[^>]*>States<\/h3>/);
  // The live wiring renders real tiles from the published listings.
  const real = renderToStaticMarkup(React.createElement(component.default));
  assert.ok((real.match(/class="tile"/g) ?? []).length >= waters.HOME_STATE_TILES);
});

test('places: production path reads listings only; layout 2 columns on phones, 3 on tablets, 6 on desktop, theme tokens only', () => {
  for (const path of ['components/HomeWaters.tsx', 'lib/home-waters.ts']) {
    const source = read(path).replace(/^\s*(\/\/|\/\*|\*).*$/gm, '');
    assert.doesNotMatch(source, /fixture|placeholder|lorem|sample|example|demo|mock|\.json'|fetch\(|process\.env/i, path);
  }
  const css = read('components/HomeWaters.module.css');
  assert.match(css, /\.tiles \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(min-width: 641px\) \{ \.tiles \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(min-width: 1024px\) \{[\s\S]*\.tiles \{ grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.tile \{[^}]*min-height: 64px;[^}]*border: 1px solid var\(--line\); border-radius: 12px; background: var\(--s1\);/, 'the card look');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgb|url\(|@import|position: fixed|background-attachment/i, 'theme tokens only, no images, fonts or fixed backgrounds');
  // Patch 48: directly below the hero on the page (Dock Talk is no longer on the home page).
  const page = read('app/page.tsx');
  assert.ok(page.indexOf('</div>') < page.indexOf('<HomeWaters />') && page.indexOf('<HomeWaters />') < page.indexOf('</main>'));
  assert.doesNotMatch(page, /<HomeDockTalk/);
});

test('bare names, broad requests and explicit filters take the correct public search routes', async () => {
  const page = load('app/search/page.tsx', {
    'next/headers': {headers: async () => new Headers()},
    'next/navigation': {redirect: href => { throw new Error('redirect ' + href); }},
    '@/components/AskAnswer': {__esModule: true, default: () => null},
    '@/lib/guide-finder/service': {askSearch: async () => assert.fail('unexpected concierge call')},
    '@/lib/scoped-search/captain-live': {captainFacts: async () => undefined},
    '@/lib/guide-premium/sponsored-search': {sponsoredNationalCards: async () => undefined},
  });
  const route = raw => page.default({searchParams: Promise.resolve(raw)});
  await assert.rejects(route({q: ''}), /^Error: redirect \/search$/);
  await assert.rejects(route({q: 'Around The Bend Fly Fishing'}),
    /^Error: redirect \/search\?scope=new-york&q=around\+the\+bend\+fly\+fishing$/);
  const broad = await route({q: 'Alaska Salmon Guide'});
  assert.equal(broad.props.result.query.scope.slug, 'alaska');
  assert.match(broad.props.result.query.species, /salmon/i);
  assert.ok(broad.props.result.total > 1);
  assert.match(renderToStaticMarkup(broad), /Looking for <a href="\/alaska\/ak-alaska-salmon-guide"/);
  const scoped = await route({scope: 'florida', q: 'Alaska Salmon Guide'});
  assert.equal(scoped.props.result.total, 0);
  assert.equal(scoped.props.namesakes, undefined);
});

test('/search reads at most one question length of a very long q', async () => {
  const seen = [];
  const page = load('app/search/page.tsx', {
    'next/headers': {headers: async () => new Headers()},
    'next/navigation': {redirect: href => { throw new Error('redirect ' + href); }},
    '@/components/AskAnswer': {__esModule: true, default: () => null},
    '@/lib/guide-finder/service': {askSearch: async text => { seen.push(text.length); return {status: 'off'}; }},
    '@/lib/guide-finder/operator-facts': {operatorPlan: text => { seen.push(text.length); return {specialty: true}; }},
    '@/lib/scoped-search/captain-live': {captainFacts: async () => undefined},
    '@/lib/guide-premium/sponsored-search': {sponsoredNationalCards: async () => undefined},
  });
  await page.default({searchParams: Promise.resolve({q: 'zqx '.repeat(3500)})}).catch(error => assert.match(error.message, /^redirect /));
  assert.ok(seen.length === 2 && seen.every(length => length <= 300), JSON.stringify(seen));
});
