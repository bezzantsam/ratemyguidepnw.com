// Registry, catalogs and the /states index must agree. Run from the repository root:
//   node --test tests/states-index.test.mjs
// Uses the same transpile-and-vm loader as the per-market catalog tests (needs `typescript`).
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compilerOptions = {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
};

function run(source, fileName, imports = {}) {
  const code = ts.transpileModule(source, {compilerOptions, fileName}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, require: key => {
    assert.ok(Object.hasOwn(imports, key), 'unexpected dependency: ' + key);
    return imports[key];
  }});
  return exports;
}
const load = (path, imports) => run(readFileSync(path, 'utf8'), path, imports);
const plain = value => JSON.parse(JSON.stringify(value));

// The registry lives between two marker comments in lib/canonical-share.ts. Only that block is
// evaluated, so this test does not depend on anything else that file imports or does.
const canonicalShare = readFileSync('lib/canonical-share.ts', 'utf8');
function loadRegistry() {
  const block = canonicalShare.match(/^\/\/ markets:start\n([\s\S]*?)^\/\/ markets:end$/m);
  assert.ok(block, 'markets:start / markets:end block not found in lib/canonical-share.ts');
  assert.doesNotMatch(block[1], /\b(?:import|require)\b/, 'the registry block must stay plain data');
  return run(block[1], 'lib/canonical-share.markets.ts');
}

const usStates = ['Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','Florida','Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts','Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico','New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina','South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming'];
const directoryStates = ['Oregon', 'Washington'];
// States are counted once: the directory states plus the distinct states of the markets.
const publishedStateCount = markets => new Set([...directoryStates, ...markets.map(market => market.state)]).size;
const usRegions = ['West', 'Gulf Coast', 'Southeast', 'Mid-Atlantic', 'Northeast', 'Midwest', 'Plains and Mountain West'];
const camel = slug => slug.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());
const catalogListings = slug => {
  const listings = load(`app/${slug}/catalog.ts`)[camel(slug) + 'PublicListings'];
  assert.ok(listings && typeof listings.length === 'number', `app/${slug}/catalog.ts must export ${camel(slug)}PublicListings`);
  return listings;
};

test('market registry is well formed and feeds PUBLIC_PAGES', () => {
  const registry = loadRegistry();
  const markets = plain(registry.LIVE_MARKETS);
  assert.ok(markets.length >= 1);
  const slugs = markets.map(market => market.slug);
  assert.deepEqual(slugs, slugs.slice().sort(), 'registry is alphabetical by slug');
  assert.equal(new Set(slugs).size, slugs.length, 'slugs are unique');
  for (const market of markets) {
    assert.deepEqual(Object.keys(market).sort(), ['cards', 'slug', 'state', 'usRegion'], market.slug);
    assert.match(market.slug, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, market.slug);
    assert.ok(usStates.includes(market.state), market.slug + ' state must be a US state name: a market that is not a whole state names the state it is in');
    assert.ok(usRegions.includes(market.usRegion), market.slug + ' region');
    assert.ok(Number.isInteger(market.cards) && market.cards > 0, market.slug + ' cards');
  }
  assert.deepEqual(plain(registry.LIVE_MARKET_PATHS), slugs.map(slug => '/' + slug));

  // PUBLIC_PAGES takes the market paths from the registry and lists /states once; no market path is typed by hand.
  const publicPages = canonicalShare.match(/export const PUBLIC_PAGES = \[([\s\S]*?)\] as const;/);
  assert.ok(publicPages, 'PUBLIC_PAGES not found');
  assert.match(publicPages[1], /\.\.\.LIVE_MARKET_PATHS\b/);
  const literals = Array.from(publicPages[1].matchAll(/'([^']+)'/g), found => found[1]);
  assert.equal(literals.filter(path => path === '/states').length, 1);
  assert.equal(new Set(literals).size, literals.length, 'no duplicate public page');
  for (const slug of slugs) assert.ok(!literals.includes('/' + slug), '/' + slug + ' must come from the registry only');
});

test('every registry market has a catalog, a page and a test, and card counts match', () => {
  const registry = loadRegistry();
  const markets = plain(registry.LIVE_MARKETS);
  let total = 0;
  for (const market of markets) {
    const listings = catalogListings(market.slug);
    assert.equal(listings.length, market.cards, market.slug + ' card count');
    total += listings.length;
    const page = readFileSync(`app/${market.slug}/page.tsx`, 'utf8');
    assert.ok(page.includes(`alternates: { canonical: '/${market.slug}' }`), market.slug + ' canonical');
    assert.ok(page.includes('robots: { index: true, follow: true }'), market.slug + ' robots');
    // The only controls a market page may have are the species and water-type filter radios.
    assert.doesNotMatch(page, /<(?:form|button|select|textarea)\b|<input\b(?! type="radio" name="filter-(?:species|water)" id=)/, market.slug + ' has no form controls');
    assert.ok(existsSync(`tests/${market.slug}-public-catalog.test.mjs`), market.slug + ' catalog test');
  }
  // A catalog test without a registry entry means a market page that is not public or not listed.
  const tested = readdirSync('tests').filter(name => name.endsWith('-public-catalog.test.mjs'))
    .map(name => name.slice(0, -'-public-catalog.test.mjs'.length)).sort();
  assert.deepEqual(tested, markets.map(market => market.slug));

  const lib = load('lib/markets.ts', {'./canonical-share': registry});
  assert.equal(lib.MARKET_CARD_TOTAL, total);
  assert.equal(lib.PUBLISHED_STATE_COUNT, publishedStateCount(markets));
  assert.ok(lib.PUBLISHED_STATE_COUNT <= usStates.length);
  assert.deepEqual(plain(lib.PUBLISHED_STATES).slice().sort(), Array.from(new Set([...directoryStates, ...markets.map(market => market.state)])).sort());
  assert.deepEqual(plain(lib.DIRECTORY_COVERAGE.states), directoryStates);
  // Two markets in one state, or a market in a directory state, must not raise the count.
  const twice = {...registry, LIVE_MARKETS: [...markets, {slug: 'florida-keys', state: 'Florida', usRegion: 'Gulf Coast', cards: 1}, {slug: 'oregon-coast', state: 'Oregon', usRegion: 'West', cards: 1}]};
  assert.equal(load('lib/markets.ts', {'./canonical-share': twice}).PUBLISHED_STATE_COUNT, lib.PUBLISHED_STATE_COUNT);
  assert.deepEqual(plain(lib.US_REGION_ORDER), usRegions);
  const grouped = plain(lib.MARKETS_BY_US_REGION);
  assert.deepEqual(grouped.flatMap(group => group.markets.map(market => market.slug)).sort(), markets.map(market => market.slug));
  assert.ok(grouped.every(group => group.markets.length > 0 && group.markets.every(market => market.usRegion === group.region)));
});

test('/states lists 48 market states plus Oregon and Washington once, grouped by region, with its count and an A-Z list', () => {
  const registry = loadRegistry();
  const markets = plain(registry.LIVE_MARKETS);
  const lib = load('lib/markets.ts', {'./canonical-share': registry});
  const share = load('lib/canonical-share.ts', {});
  const runtime = {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
  // Oregon and Washington take their count from the total that heads their own page.
  const directoryTotals = {oregon: 1027, washington: 2345};
  const {default: StatesPage, metadata} = load('app/states/page.tsx', {
    '@/lib/markets': lib, '@/lib/state-directory': {directoryOverview: (slug) => ({total: directoryTotals[slug]})}, '@/lib/breadcrumbs': load('lib/breadcrumbs.ts', {'./canonical-share': share}), 'next/link': {__esModule: true, default: 'a'}, 'react/jsx-runtime': runtime,
  });
  assert.equal(metadata.alternates.canonical, '/states');
  assert.equal(metadata.robots.index, true);
  assert.equal(metadata.robots.follow, true);

  // Elements are expanded one level so the StateRow function component is rendered like React would.
  const collect = root => {
    const found = [];
    const visit = node => {
      if (node == null || typeof node === 'boolean') return;
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node === 'object' && node.type) {
        if (typeof node.type === 'function') return visit(node.type(node.props));
        found.push(node); visit(node.props?.children);
      }
    };
    visit(root);
    return found;
  };
  const flatten = value => Array.isArray(value) ? value.map(flatten).join('') : typeof value === 'object' && value ? flatten(value.props?.children) : value == null || typeof value === 'boolean' ? '' : String(value);
  const nodes = collect(StatesPage());

  assert.deepEqual(nodes.filter(node => node.type === 'h1').map(node => flatten(node.props.children)), ['Fishing guides and charters by state']);
  const present = usRegions.filter(region => markets.some(market => market.usRegion === region));
  assert.deepEqual(nodes.filter(node => node.type === 'h2').map(node => flatten(node.props.children)), [...present, 'All states, A to Z']);

  // All 50 states read the same way: name and listing count. Oregon and Washington are in the West group, with no tag of their own.
  const sections = nodes.filter(node => node.type === 'section');
  assert.equal(sections.length, present.length + 1);
  assert.ok(sections.every(section => section.props.className === 'directory-panel state-list'));
  const rowsOf = root => collect(root).filter(node => node.type === 'li' && collect(node.props.children).some(link => link.type === 'a' && !link.props.href.startsWith('#'))).map(item => flatten(item.props.children));
  const rowText = (state, card) => `${state} · ${(card ?? directoryTotals[state.toLowerCase()]).toLocaleString('en-US')} listings`;
  const expectedStates = [...markets.map(market => ({state: market.state, usRegion: market.usRegion, href: '/' + market.slug, cards: market.cards})),
    {state: 'Oregon', usRegion: 'West', href: '/oregon', cards: null}, {state: 'Washington', usRegion: 'West', href: '/washington', cards: null}]
    .sort((left, right) => left.state.localeCompare(right.state, 'en'));
  assert.equal(expectedStates.length, 50);
  present.forEach((region, index) => {
    const expected = expectedStates.filter(entry => entry.usRegion === region);
    assert.deepEqual(rowsOf(sections[index].props.children), expected.map(entry => rowText(entry.state, entry.cards)), region);
  });
  const west = rowsOf(sections[present.indexOf('West')].props.children);
  assert.ok(west.includes('Oregon · 1,027 listings') && west.includes('Washington · 2,345 listings'));
  assert.ok(!nodes.some(node => /Directory/.test(typeof node.props?.children === 'string' ? node.props.children : '')), 'no state is tagged Directory');
  assert.doesNotMatch(flatten(nodes.find(node => node.type === 'main')), /Directory|directory/);

  // A to Z: every state once, in alphabetical order, with a jump link per letter that has a state.
  const atoz = sections[sections.length - 1];
  const letters = Array.from(new Set(expectedStates.map(entry => entry.state[0]))).sort();
  assert.deepEqual(collect(atoz.props.children).filter(node => node.type === 'h3').map(node => flatten(node.props.children)), letters);
  assert.deepEqual(rowsOf(atoz.props.children), expectedStates.map(entry => rowText(entry.state, entry.cards)));
  const jump = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Jump to a letter');
  assert.equal(jump.length, 1);
  assert.deepEqual(collect(jump[0].props.children).filter(node => node.type === 'a').map(node => node.props.href), letters.map(letter => '#letter-' + letter));

  // Links: every state twice (group list and A-Z list), the jump anchors, /search, / and top.
  const hrefs = nodes.filter(node => node.type === 'a').map(node => node.props.href);
  const stateHrefs = hrefs.filter(href => href.startsWith('/') && href !== '/' && href !== '/guides' && href !== '/search');
  assert.deepEqual(stateHrefs.slice().sort(), [...expectedStates.map(entry => entry.href), ...expectedStates.map(entry => entry.href)].sort());
  assert.ok(hrefs.includes('/search') && hrefs.includes('/'));
  for (const href of hrefs.filter(href => href.startsWith('#'))) assert.ok(href === '#top' || nodes.some(node => node.props?.id === href.slice(1)), href + ' has a target');

  // One script, a BreadcrumbList for Home > States, and nothing else structured.
  const scripts = nodes.filter(node => node.type === 'script');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].props.type, 'application/ld+json');
  const ld = JSON.parse(scripts[0].props.dangerouslySetInnerHTML.__html);
  assert.equal(ld['@type'], 'BreadcrumbList');
  assert.deepEqual(ld.itemListElement.map(item => [item.position, item.name, item.item]), [[1, 'Home', 'https://rateyourguide.com/'], [2, 'States', 'https://rateyourguide.com/states']]);

  const lead = nodes.filter(node => node.type === 'p' && node.props.className === 'lead').map(node => flatten(node.props.children)).join(' ');
  assert.ok(lead.includes(`Published coverage in ${publishedStateCount(markets)} states.`), lead);
  const rendered = nodes.filter(node => ['p', 'li'].includes(node.type)).map(node => flatten(node.props.children)).join(' ');
  assert.doesNotMatch(rendered, /Book now|Claim listing|Claim your|Write a review|Checkout|Price:|Phone:|Email:/i);
  assert.equal(nodes.some(node => ['form', 'button', 'input', 'select', 'textarea', 'iframe', 'img'].includes(node.type)), false);
});
