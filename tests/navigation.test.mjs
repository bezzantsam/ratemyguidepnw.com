// Navigation layer (patch 10): breadcrumbs, region jump nav, back-to-top, /oregon, /states, footer, home picker.
// Run from the repository root: node --test tests/navigation.test.mjs   (needs `typescript`, same loader as the catalog tests)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {loadGraph} from './helpers/ts-load.mjs'; // patch 18: state pages are one shared component; the page is loaded with everything it imports
import {areaHref, isSplit} from './helpers/split-state.mjs';

const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, process: {env: {}}, require: key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; }});
  return exports;
}
const runtime = {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
const link = {__esModule: true, default: 'a'};
const camel = slug => slug.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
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
const share = load('lib/canonical-share.ts');
const markets = load('lib/markets.ts', {'./canonical-share': share});
const breadcrumbs = load('lib/breadcrumbs.ts', {'./canonical-share': share});
const MIN_REGIONS = 3, MIN_CARDS = 40;
const forbiddenDestination = /book|checkout|pay|contact|quote|reserve|tel:|mailto:|sms:|price|claim|review|login|signup/i;

// Only these schema.org types may appear anywhere in a page's structured data.
function assertBreadcrumbOnly(scripts, expected) {
  assert.equal(scripts.length, 1, 'exactly one script element');
  assert.equal(scripts[0].props.type, 'application/ld+json');
  const json = scripts[0].props.dangerouslySetInnerHTML.__html;
  const data = JSON.parse(json);
  assert.deepEqual(Array.from(new Set(JSON.stringify(data).match(/"@type":"[A-Za-z]+"/g))).sort(), ['"@type":"BreadcrumbList"', '"@type":"ListItem"']);
  assert.doesNotMatch(json, /Review|Rating|Offer|LocalBusiness|price|<script|</i);
  assert.equal(data['@context'], 'https://schema.org');
  assert.deepEqual(data.itemListElement.map(item => [item.position, item.name, item.item]), expected);
}

const registry = JSON.parse(JSON.stringify(markets.LIVE_MARKETS));

test('every state page has a breadcrumb, a BreadcrumbList and page links, and a Places grid whose counts match the regions', () => {
  assert.equal(registry.length, 48);
  let withNav = 0, without = [];
  for (const market of registry) {
    const catalog = load(`app/${market.slug}/catalog.ts`);
    const listings = JSON.parse(JSON.stringify(catalog[camel(market.slug) + 'PublicListings']));
    const regions = JSON.parse(JSON.stringify(catalog[camel(market.slug) + 'Regions']));
    const {default: Page} = loadGraph(`app/${market.slug}/page.tsx`, {externals: {'react/jsx-runtime': runtime, '@/components/StateCardRatings': {__esModule: true, default: () => null}}}); // patch 25b: the rating tiles are a client component
    const nodes = collect(Page());
    const where = market.slug;

    const main = nodes.find(node => node.type === 'main');
    assert.equal(main.props.id, 'top', where);
    const crumbs = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Breadcrumb');
    assert.equal(crumbs.length, 1, where);
    assert.deepEqual(collect(crumbs[0].props.children).filter(node => node.type === 'li').map(node => flatten(node.props.children)), ['Home', 'States', market.state], where);
    assert.deepEqual(collect(crumbs[0].props.children).filter(node => node.type === 'a').map(node => node.props.href), ['/', '/states'], where);
    assert.equal(collect(crumbs[0].props.children).filter(node => node.props['aria-current'] === 'page').length, 1, where);
    assertBreadcrumbOnly(nodes.filter(node => node.type === 'script'), [[1, 'Home', share.PUBLIC_ORIGIN + '/'], [2, 'States', share.PUBLIC_ORIGIN + '/states'], [3, market.state, share.PUBLIC_ORIGIN + '/' + market.slug]]);

    const nonEmpty = regions.filter(region => listings.some(listing => listing.region === region.id));
    const regionNav = nodes.filter(node => node.type === 'nav' && node.props.id === 'regions');
    // Patch 18: the Places grid replaces the region jump list and is on every state page (patch 10 showed it only from 3 regions and 40 cards).
    const expectNav = nonEmpty.length >= 1;
    assert.equal(regionNav.length, expectNav ? 1 : 0, `${where}: one Places grid (${nonEmpty.length} regions, ${listings.length} cards)`);
    const sectionIds = nodes.filter(node => node.type === 'section').map(node => node.props['aria-labelledby']);
    const topLinks = nodes.filter(node => node.type === 'p' && node.props.className === 'state-top' && !flatten(node.props.children).startsWith('Filter '));
    if (expectNav) {
      withNav++;
      const items = collect(regionNav[0].props.children).filter(node => node.type === 'li');
      const guides = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'guide' : 'guides'}`;
      assert.deepEqual(items.map(item => flatten(item.props.children)), nonEmpty.map(region => `${region.title}${guides(listings.filter(l => l.region === region.id).length)}`), where);
      assert.equal(flatten(collect(regionNav[0].props.children).find(node => node.type === 'h2').props.children), 'Places', where);
      assert.deepEqual(items.map(item => collect(item.props.children)[0].props.href), nonEmpty.map(region => isSplit(market.slug) ? areaHref(market.slug, region.id) : '#' + region.id), where);
      assert.deepEqual(sectionIds, nonEmpty.map(region => region.id), where + ': every nav link has a section');
      assert.equal(items.reduce((sum, item) => sum + Number(/([\d,]+) guides?$/.exec(flatten(item.props.children))[1].replace(/,/g, '')), 0), listings.length, where + ': nav counts add up to the cards');
      assert.equal(topLinks.length, nonEmpty.length, where + ': a link after each region');
    } else { without.push(where); assert.equal(topLinks.length, 0, where); }

    const foot = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Page links');
    assert.equal(foot.length, 1, where);
    assert.deepEqual(collect(foot[0].props.children).filter(node => node.type === 'a' && !node.props.href.startsWith('/search')).map(node => [node.props.href, flatten(node.props.children)]), [['#top', 'Back to top'], ['/states', 'All states']], where);

    // Navigation links are internal only: no booking, payment, contact or review destination, nothing outside the site.
    // A card's name links to its own profile page, /<state>/<card-id>; those links are checked in tests/national-profiles.test.mjs.
    const profileLink = new RegExp('^/' + where + '/[a-z0-9]+(?:-[a-z0-9]+)*$');
    const navLinks = nodes.filter(node => node.type === 'a' && node.props.rel !== 'noreferrer').map(node => node.props.href).filter(href => !profileLink.test(href));
    for (const href of navLinks) {
      if (isSplit(market.slug) && nonEmpty.some(region => href === areaHref(market.slug, region.id))) continue;
      assert.match(href, /^(?:\/|\/states|\/search\?scope=[a-z-]+(?:&species=[a-z0-9-]+)?|#[a-z0-9-]+)$/, `${where}: ${href} is an internal navigation link`); // patch 18: popular-species chips add &species=<group>
      assert.doesNotMatch(href, forbiddenDestination, where);
    }
    // The species filter is untouched: radios only, same groups as before.
    // Patch 18 adds one control group: the search box scoped to the state (GET /search?scope=<slug>). Nothing else is a control.
    assert.equal(nodes.some(node => ['select', 'textarea', 'iframe', 'img'].includes(node.type)), false, where);
    assert.equal(nodes.filter(node => node.type === 'form').length, 1, where);
    assert.ok(nodes.filter(node => node.type === 'input').every(node => ['radio', 'hidden', 'search'].includes(node.props.type)), where);
  }
  assert.equal(withNav, 48);
  assert.deepEqual(without, []);
});

test('/states has the 48 market states plus Oregon and Washington in the West group, and an A-Z jump bar', () => {
  assert.equal(markets.STATE_ENTRIES.length, 50);
  assert.deepEqual(JSON.parse(JSON.stringify(markets.STATE_ENTRIES.map(entry => entry.state))), JSON.parse(JSON.stringify(markets.STATE_ENTRIES.map(entry => entry.state).slice().sort((a, b) => a.localeCompare(b, 'en')))));
  const west = markets.STATES_BY_US_REGION.find(group => group.region === 'West').states.map(entry => entry.state);
  assert.ok(west.includes('Oregon') && west.includes('Washington'));
  assert.deepEqual(JSON.parse(JSON.stringify(markets.STATE_ENTRIES.filter(entry => entry.directory).map(entry => [entry.state, entry.href]))), [['Oregon', '/oregon'], ['Washington', '/washington']]);
  assert.equal(markets.STATES_BY_US_REGION.reduce((sum, group) => sum + group.states.length, 0), 50);
  assert.equal(markets.STATE_LETTERS.length, new Set(markets.STATE_ENTRIES.map(entry => entry.state[0])).size);
});

test('/oregon: breadcrumb, BreadcrumbList, links to /guides and the Oregon search, one search form scoped to Oregon, no booking links', () => {
  const topics = [{slug: 'oregon-steelhead-guides', title: 'Oregon steelhead fishing guides', href: '/explore/oregon-steelhead-guides', state: 'OR'}, {slug: 'washington-walleye-guides', title: 'W', href: '/explore/washington-walleye-guides', state: 'WA'}];
  const overview = {total: 1027, subtitle: '1,027 guides listed in Oregon, in 2 areas. Each has its own profile page.', chips: [{label: 'Steelhead', slug: 'steelhead', cards: 343, href: '/search?scope=oregon&species=steelhead'}], tiles: [{key: 'deschutes', label: 'Deschutes', count: 97, href: '/search?scope=oregon&q=Deschutes'}]};
  const page = loadGraph('app/oregon/page.tsx', {externals: {'next/link': link, 'react/jsx-runtime': runtime, '@/lib/fishing-trip-topics': {fishingTripTopics: topics}, '@/lib/state-directory': {directoryOverview: () => overview}}});
  assert.equal(page.metadata.alternates.canonical, share.PUBLIC_ORIGIN + '/oregon');
  const nodes = collect(page.default());
  assert.deepEqual(nodes.filter(node => node.type === 'h1').map(node => flatten(node.props.children)), ['Fishing guides and charters in Oregon']);
  assertBreadcrumbOnly(nodes.filter(node => node.type === 'script'), [[1, 'Home', share.PUBLIC_ORIGIN + '/'], [2, 'States', share.PUBLIC_ORIGIN + '/states'], [3, 'Oregon', share.PUBLIC_ORIGIN + '/oregon']]);
  const hrefs = nodes.filter(node => node.type === 'a').map(node => node.props.href);
  for (const href of ['/guides', '/guides?state=Oregon', '/states', '/explore/oregon-steelhead-guides', '/']) assert.ok(hrefs.includes(href), href);
  assert.ok(!hrefs.includes('/explore/washington-walleye-guides'), 'Washington topics are not listed on the Oregon page');
  for (const href of hrefs) assert.doesNotMatch(href, forbiddenDestination, href);
  // Patch 18: one search box, a plain GET form scoped to Oregon; nothing else is a control.
  assert.equal(nodes.some(node => ['select', 'textarea', 'iframe', 'img'].includes(node.type)), false);
  const forms = nodes.filter(node => node.type === 'form');
  assert.equal(forms.length, 1); assert.equal(forms[0].props.action, '/search'); assert.equal(forms[0].props.method, 'get');
  assert.deepEqual(collect(forms[0].props.children).filter(node => node.type === 'input' && node.props.type === 'hidden').map(node => [node.props.name, node.props.value]), [['scope', 'oregon']]);
  assert.deepEqual(hrefs.filter(href => href.startsWith('/search')), ['/search?scope=oregon&species=steelhead', '/search?scope=oregon&q=Deschutes']);
  assert.ok(share.PUBLIC_PAGES.includes('/oregon'));
});

test('the footer links Oregon, Washington, the ten largest states by card count and All states, and nothing to booking or contact', () => {
  const top = markets.TOP_MARKETS_BY_CARDS;
  assert.equal(top.length, 10);
  const sorted = registry.slice().sort((a, b) => b.cards - a.cards || a.state.localeCompare(b.state, 'en')).slice(0, 10).map(m => m.slug);
  assert.deepEqual(JSON.parse(JSON.stringify(top.map(m => m.slug))), sorted);
  const layout = load('app/layout.tsx', {
    'next': {}, 'next/link': link, 'react/jsx-runtime': runtime, './globals.css': {}, './theme.css': {}, '@/lib/canonical-share': {BRAND_NAME: 'Rate Your Guide', PUBLIC_ORIGIN: share.PUBLIC_ORIGIN},
    '@/lib/guide-premium/flags': {premiumPilotEnabled: () => false}, '@/lib/guide-premium/stripe.mjs': {portalLoginUrl: () => null},
    '@/lib/guide-claims': {claimAvailability: () => ({open: false})}, '@/lib/markets': markets,
    '@/components/VisitBeacon': {__esModule: true, default: () => null}, // patch 49: tested in admin-pulse.test.mjs
    '@/components/WebsiteOfferLink': {__esModule: true, default: () => null}, // patch 71: tested in guide-websites.test.mjs
    '@/components/GuideFinderLauncherMount': {__esModule: true, default: () => null}, // patch 53: tested in help-bot.test.mjs and tests/guide-finder/help-bot.test.tsx
  });
  const nodes = collect(layout.default({children: null}));
  const footer = nodes.find(node => node.type === 'footer');
  const states = collect(footer.props.children).find(node => node.type === 'nav' && node.props['aria-label'] === 'Browse states');
  const hrefs = collect(states.props.children).filter(node => node.type === 'a').map(node => node.props.href);
  const expected = ['/oregon', '/washington', ...sorted.filter(slug => slug !== 'oregon' && slug !== 'washington').map(slug => '/' + slug), '/states'];
  assert.deepEqual(JSON.parse(JSON.stringify(hrefs)), expected);
  assert.equal(new Set(hrefs).size, hrefs.length, 'no state is listed twice');
  assert.ok(!collect(footer.props.children).some(node => node.type === 'a' && node.props.href === '/guides'), 'no regional directory line in the footer');
  assert.ok(hrefs.every(href => !forbiddenDestination.test(href)));
});

test('the home page (patch 14, 46) is a headline and one search box, no links in the hero: no state picker, no embedded directory', () => {
  const names = ['@/lib/guide-finder/config', '@/lib/guide-premium/profile-controls', '@/lib/review-availability'];
  const deps = Object.fromEntries(names.map(key => [key, {}]));
  const home = load('app/page.tsx', {
    ...deps, 'react/jsx-runtime': runtime, 'next/link': link, './home.module.css': new Proxy({}, {get: (_, key) => String(key)}),
    'next/headers': {headers: async () => new Headers()}, '@/lib/canonical-share': {...share, publicPageMetadata: () => ({})},
    '@/lib/guide-finder/config': {homeConciergeAvailable: () => false}, '@/components/GuideFinder': {__esModule: true, default: () => null}, '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({searchEnabled: false})}, '@/lib/review-availability': {reviewsOpen: () => true},
    '@/components/WebsiteOfferBand': {__esModule: true, default: () => null},
    '@/components/HomeWaters': {__esModule: true, default: () => null}, // patch 46: tested in home-search-trust-waters.test.mjs
  });
  const nodes = collect(home.default());
  assert.equal(nodes.filter(node => node.type === 'section').length, 0, 'no picker or directory section');
  assert.ok(!nodes.some(node => /state-picker|state-orwa/.test(String(node.props?.className ?? ''))));
  assert.equal(nodes.filter(node => node.type === 'form').length, 1);
  assert.equal(nodes.filter(node => node.type === 'a').length, 0, 'patch 46: "Find a guide" and "Browse by state" are gone from under the box (the header and footer keep Browse by state)');
});

test('navigation styles keep every link at least 44px tall and let lists wrap', () => {
  const css = read('app/globals.css').split('/* Navigation (patch 10)')[1];
  assert.ok(css, 'navigation block present');
  for (const selector of ['.crumbs a', '.state-regions a', '.state-jump a', '.state-links a', '.state-picker li a', '.footer-states a', '.state-top a', '.state-foot a', '.state-list li a']) {
    const rule = css.split('\n').find(line => line.includes(selector) && /min-height: 44px/.test(line)) ?? css.split('}').find(block => block.includes(selector) && /min-height: 44px/.test(block));
    assert.ok(rule, selector + ' has min-height: 44px');
  }
  assert.match(css, /\.state-regions ul[^{]*\{[^}]*flex-wrap: wrap/);
  assert.doesNotMatch(css, /overflow-x:\s*(?:auto|scroll)|white-space:\s*nowrap/);
});

test('state indexes link every listed directory profile directly, without search or client pagination', () => {
  const {oregonGuides, guideSlug} = loadGraph('lib/registry.ts');
  const {washingtonGuides} = loadGraph('lib/washington.ts');
  const externals = {
    'next/link': link, 'react/jsx-runtime': runtime,
    '@/components/FishingTripLinks': {__esModule: true, default: () => null},
    '@/components/WashingtonSearch': {__esModule: true, default: () => null},
    '@/lib/directory': {directoryEntries: []},
    '@/lib/fishing-trip-topics': {fishingTripTopics: []},
    '@/lib/state-directory': {directoryOverview: () => ({total: 0, chips: [], tiles: [], subtitle: ''})},
  };
  for (const [slug, expected] of [
    ['oregon', oregonGuides.map(g => '/guides/' + guideSlug(g))],
    ['washington', washingtonGuides.map(g => '/washington/' + g.id)],
  ]) {
    const page = loadGraph('app/' + slug + '/page.tsx', {externals});
    const section = collect(page.default()).find(node => node.props['aria-labelledby'] === 'profile-index');
    assert.ok(section, slug);
    const anchors = collect(section.props.children).filter(node => node.type === 'a');
    assert.deepEqual(anchors.map(a => a.props.href).sort(), expected.sort());
    const labels = anchors.map(a => flatten(a.props.children));
    assert.equal(new Set(labels).size, expected.length);
    assert.ok(labels.every(label => label.trim()));
    if (slug === 'oregon') {
      assert.ok(labels.includes('EJ Snyder'));
      assert.ok(!labels.includes('Edwin Snyder'));
    }
  }
});

test('the public About page links to the review feed when launched', () => {
  for (const enabled of ['true', 'false']) {
    const about = loadGraph('app/about/page.tsx', {externals: {'react/jsx-runtime': runtime}, env: {RMG_LAUNCH_ENABLED: enabled}});
    assert.equal(collect(about.default()).some(n => n.props.href === '/reviews'), enabled === 'true');
  }
});
