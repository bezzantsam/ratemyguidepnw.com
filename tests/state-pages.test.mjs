// Patch 18 (state pages): breadcrumbs, hero and scoped search box, popular-species chips (each has results, at most 8), Places tiles
// (counts add up to the page's cards and each tile has its section), no photo, and the weight budget of the generated pages.
// Run from the application root: node --test tests/state-pages.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {chipTexts, collect, expandingRuntime, flatten, loadGraph} from './helpers/ts-load.mjs';

const read = path => readFileSync(path, 'utf8');
const require = createRequire(`${process.cwd()}/`);
const core = loadGraph('lib/scoped-search/core.ts');
const live = loadGraph('lib/scoped-search/live.ts', {externals: {'server-only': {}}});
const share = loadGraph('lib/canonical-share.ts');
const markets = JSON.parse(JSON.stringify(share.LIVE_MARKETS));
const camel = slug => slug.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
// Patch 25b: the page's rating tiles are a client component (tests/state-page-ratings.test.mjs); here it is a plain element.
const ratingsStub = {__esModule: true, default: props => ({type: 'StateCardRatings', props})};
const externals = {'react/jsx-runtime': expandingRuntime, '@/components/StateCardRatings': ratingsStub};
const page = (slug, env) => loadGraph(`app/${slug}/page.tsx`, {externals, env});
const tree = (slug, env) => collect(page(slug, env).default());
const catalogOf = slug => { const c = loadGraph(`app/${slug}/catalog.ts`); return {listings: c[camel(slug) + 'PublicListings'], regions: c[camel(slug) + 'Regions'], labels: c[camel(slug) + 'SpeciesLabels']}; };
const noProfileOf = slug => new Set([...read(`app/${slug}/page.tsx`).matchAll(/new Set<string>\((\[.*\])\)/g)].flatMap(m => JSON.parse(m[1])));
const guides = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'guide' : 'guides'}`;

test('there are 48 market pages, all on the shared component, none of them with a photo', () => {
  assert.equal(markets.length, 48);
  const component = read('components/StatePage.tsx');
  assert.doesNotMatch(component + read('components/StateParts.tsx'), /<img|<picture|next\/image|url\(/);
  for (const {slug} of markets) {
    const source = read(`app/${slug}/page.tsx`);
    assert.match(source, /import StatePage from '@\/components\/StatePage';/, slug);
    assert.doesNotMatch(source, /<article|<h3|<section/, `${slug}: markup is not repeated per page`);
    assert.equal(tree(slug).some(node => ['img', 'picture', 'svg', 'video'].includes(node.type)), false, slug);
  }
  const css = read('app/theme.css').slice(read('app/theme.css').indexOf('Patch 18: state pages'));
  assert.doesNotMatch(css, /url\(|image-set|background-image/);
});

test('breadcrumbs: Home > States > State, with the same three items in the BreadcrumbList, on every market page', () => {
  for (const market of markets) {
    const nodes = tree(market.slug);
    const crumbs = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Breadcrumb');
    assert.equal(crumbs.length, 1, market.slug);
    const inner = collect(crumbs[0].props.children);
    assert.deepEqual(inner.filter(node => node.type === 'li').map(node => flatten(node.props.children)), ['Home', 'States', market.state], market.slug);
    assert.deepEqual(inner.filter(node => node.type === 'a').map(node => node.props.href), ['/', '/states'], market.slug);
    const data = JSON.parse(nodes.find(node => node.type === 'script').props.dangerouslySetInnerHTML.__html);
    assert.deepEqual(data.itemListElement.map(item => [item.name, item.item]), [['Home', share.PUBLIC_ORIGIN + '/'], ['States', share.PUBLIC_ORIGIN + '/states'], [market.state, share.PUBLIC_ORIGIN + '/' + market.slug]], market.slug);
    // The crumbs come before the hero, and the hero before the results header and the Places grid.
    const order = ['Breadcrumb', 'state-hero', 'state-results', 'Places in ' + market.state].map(key => nodes.findIndex(node => node.props['aria-label'] === key || String(node.props.className ?? '').split(' ').includes(key)));
    assert.ok(order.every(at => at >= 0) && order.every((at, i) => i === 0 || at > order[i - 1]), `${market.slug}: ${order}`);
  }
});

test('hero: h1, one plain line with the real guide and region counts, and a search box scoped to the state (GET /search?scope=<slug>)', () => {
  for (const market of markets) {
    const nodes = tree(market.slug);
    const {listings, regions} = catalogOf(market.slug);
    const shown = regions.filter(region => listings.some(listing => listing.region === region.id));
    assert.deepEqual(nodes.filter(node => node.type === 'h1').map(node => flatten(node.props.children)), [`Fishing guides and charters in ${market.state}`], market.slug);
    assert.deepEqual(nodes.filter(node => node.type === 'p' && node.props.className === 'lead').map(node => flatten(node.props.children)),
      [`${guides(listings.length)} in ${shown.length} ${shown.length === 1 ? 'region' : 'regions'}, each linking to the operator's own site.`], market.slug);
    assert.equal(listings.length, market.cards, market.slug + ' count equals the registry');
    const form = nodes.filter(node => node.type === 'form');
    assert.equal(form.length, 1, market.slug);
    assert.equal(form[0].props.action, '/search'); assert.equal(form[0].props.method, 'get'); assert.equal(form[0].props.role, 'search');
    const fields = collect(form[0].props.children);
    assert.deepEqual(fields.filter(node => node.type === 'input').map(node => [node.props.type, node.props.name, node.props.value]), [['hidden', 'scope', market.slug], ['search', 'q', undefined]], market.slug);
    // The scope is one /search understands, and it is the state itself (single-state regions resolve to the same rows).
    const scope = core.resolveScope(market.slug, live.scopeGeo);
    assert.ok(scope && scope.kind === 'state' ? scope.name === market.state : scope && scope.kind === 'macro' && scope.name === market.state, `${market.slug}: scope ${JSON.stringify(scope)}`);
    // Guide Finder off: Search only. On: a second submit button that goes to /guide-finder through its own formaction (patch 17).
    assert.deepEqual(fields.filter(node => node.type === 'button').map(node => [node.props.type, node.props.formAction]), [['submit', undefined]], market.slug);
  }
  const on = collect(page('florida', {GUIDE_FINDER_ENABLED: 'true'}).default()).filter(node => node.type === 'form').flatMap(node => collect(node.props.children)).filter(node => node.type === 'button');
  assert.deepEqual(on.map(node => [flatten(node.props.children), node.props.formAction]), [['Search', undefined], ['Ask Guide Finder', '/guide-finder']]);
});

test('results header: the count, the existing no-JavaScript species and water filter, and the popular-species chips', () => {
  for (const market of markets) {
    const nodes = tree(market.slug);
    const {listings} = catalogOf(market.slug);
    assert.equal(flatten(nodes.find(node => node.type === 'h2').props.children), `${guides(listings.length)} in ${market.state}`, market.slug);
    const radios = nodes.filter(node => node.type === 'input' && node.props.type === 'radio');
    assert.ok(radios.length > 2 && radios.every(node => /^filter-(species|water)$/.test(node.props.name)), market.slug);
    assert.equal(nodes.filter(node => node.type === 'div' && node.props.className === 'market-filter directory-panel').length, 1, market.slug);
  }
});

test('popular species: at most 8 per page, most cards first, every chip links to /search?scope=<slug>&species=<group> and that search has results', () => {
  let chipsTotal = 0, withSix = 0;
  for (const market of markets) {
    const nodes = tree(market.slug);
    const nav = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Popular species in ' + market.state);
    const {listings, labels} = catalogOf(market.slug);
    const held = noProfileOf(market.slug);
    const hasSpecies = listings.some(listing => listing.species && !held.has(listing.id));
    assert.equal(nav.length, hasSpecies ? 1 : 0, market.slug);
    if (!nav.length) continue;
    const links = collect(nav[0].props.children).filter(node => node.type === 'a');
    assert.ok(links.length >= 1 && links.length <= 8, `${market.slug}: ${links.length} chips`);
    if (links.length >= 6) withSix++;
    const scope = core.resolveScope(market.slug, live.scopeGeo);
    // Cards per group, counted from the catalog the way the page counts them (cards with a profile page only).
    const counts = new Map();
    for (const listing of listings) if (listing.species && !held.has(listing.id)) for (const group of core.speciesGroups(listing.species.map(id => labels[id] ?? id))) counts.set(group, (counts.get(group) ?? 0) + 1);
    const expected = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([group]) => group);
    assert.deepEqual(links.map(node => flatten(node.props.children)), expected, market.slug);
    for (const link of links) {
      const group = flatten(link.props.children);
      const query = {scope, q: '', species: group, water: '', page: 1};
      assert.equal(link.props.href, core.scopedUrl(query), `${market.slug}/${group}: canonical search URL (scope first, then species)`);
      assert.equal(link.props.href, `/search?scope=${market.slug}&species=${core.slugify(group)}`);
      // The URL is parsed back by /search to the same group, and the search finds guides.
      const parsed = core.parseScopedQuery(new URLSearchParams(link.props.href.split('?')[1]), live.scopeGeo);
      assert.deepEqual(parsed.dropped, [], link.props.href);
      assert.equal(parsed.query.species, group, link.props.href);
      const total = live.searchScoped(parsed.query).total;
      assert.ok(total > 0, `${link.props.href} has results`);
      chipsTotal++;
    }
  }
  assert.ok(chipsTotal >= 48 * 3, `chips are offered (${chipsTotal})`);
  assert.ok(withSix >= 40, `most pages offer 6 to 8 chips (${withSix} of 48)`);
});

test('Places: one tile per region that has cards, the counts add up to the page\'s cards, each tile links to its section', () => {
  for (const market of markets) {
    const nodes = tree(market.slug);
    const {listings, regions} = catalogOf(market.slug);
    const places = nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'Places in ' + market.state);
    assert.equal(places.length, 1, market.slug);
    assert.equal(places[0].props.id, 'regions');
    const tiles = collect(places[0].props.children).filter(node => node.type === 'li');
    const shown = regions.filter(region => listings.some(listing => listing.region === region.id));
    assert.deepEqual(tiles.map(tile => flatten(tile.props.children)), shown.map(region => `${region.title}${guides(listings.filter(listing => listing.region === region.id).length)}`), market.slug);
    const sum = tiles.reduce((total, tile) => total + Number(/([\d,]+) guides?$/.exec(flatten(tile.props.children))[1].replace(/,/g, '')), 0);
    assert.equal(sum, listings.length, `${market.slug}: tile counts add up to the cards`);
    assert.equal(nodes.filter(node => node.type === 'article').length, listings.length, `${market.slug}: and to the cards on the page`);
    const sections = nodes.filter(node => node.type === 'section').map(node => node.props['aria-labelledby']);
    assert.deepEqual(tiles.map(tile => collect(tile.props.children)[0].props.href), shown.map(region => '#' + region.id), market.slug);
    assert.deepEqual(sections, shown.map(region => region.id), `${market.slug}: every tile has its section`);
    assert.ok(nodes.filter(node => node.type === 'h2' && sections.includes(node.props.id)).length === sections.length, market.slug);
  }
});

test('cards: name, location line, specs line with bullets, species chips and a link to the operator\'s own site; no prices, ratings or counts of people', () => {
  const nodes = tree('florida');
  const {listings} = catalogOf('florida');
  const cards = nodes.filter(node => node.type === 'article');
  assert.equal(cards.length, listings.length);
  const withSpecs = cards.find(card => collect(card.props.children).some(node => node.type === 'p' && node.props.className === 'spec'));
  assert.ok(withSpecs, 'a card has a specs line');
  const parts = nodes.filter(node => node.type === 'p' && node.props.className === 'spec').map(node => flatten(node.props.children));
  assert.ok(parts.some(text => text.includes(' • ')), 'bullet separators');
  const text = cards.flatMap(card => { const inner = collect(card.props.children); return [...chipTexts(inner), ...inner.filter(node => node.type === 'p' && ['loc', 'spec'].includes(node.props.className)).map(node => flatten(node.props.children))]; }).join('\n'); // the lines the page writes; an operator's own name is its own
  // Vessel names are the operator's own ("Lucky Star"), so only figures are refused: money, a count of people, a length.
  assert.doesNotMatch(text, /[$\u20ac\u00a3]\s?\d|\bUSD\b|\b\d+\s?(?:stars?|reviews?|passengers?|guests?|people|ft|feet|foot)\b|\b(?:rating|review)s?:/i);
  for (const card of cards) {
    const links = collect(card.props.children).filter(node => node.type === 'a' && node.props.rel === 'noreferrer');
    assert.ok(links.length >= 1 && links.every(node => node.props.href.startsWith('https://')));
  }
});

test('weight: a generated page grows by no more than 10% per card over patch 17 (raw rendered markup, five pages measured before and after)', () => {
  const React = require('react'); const server = require('react-dom/server'); const jsx = require('react/jsx-runtime');
  // Bytes of renderToStaticMarkup(<Page/>) of the patch 17 page, measured on the unmodified stack (scripts: PREVIEW-RESULT-18.md),
  // and the number of cards that page had (national-overlay-v9 MANIFEST). Patch 47: new cards are data, not layout, so the budget is
  // per card: bytes / cards may grow by at most 10% (with the patch 17 card counts this is the original whole-page budget).
  const before = {florida: [494664, 727], texas: [251932, 373], alaska: [159436, 216], california: [153287, 220], ohio: [71204, 107]};
  for (const [slug, [base, baseCards]] of Object.entries(before)) {
    const mod = loadGraph(`app/${slug}/page.tsx`, {externals: {'react/jsx-runtime': jsx, '@/components/StateCardRatings': ratingsStub}});
    const bytes = Buffer.byteLength(server.renderToStaticMarkup(React.createElement(mod.default)));
    const cards = catalogOf(slug).listings.length;
    const budget = base * 1.10 * Math.max(1, cards / baseCards);
    assert.ok(bytes <= budget, `${slug}: ${bytes} bytes for ${cards} cards, budget ${Math.round(budget)} (patch 17: ${base} for ${baseCards}); growth per card ${((bytes / cards / (base / baseCards) - 1) * 100).toFixed(1)}%`);
  }
});

test('Oregon and Washington directory entries: breadcrumb, hero with counts and scoped search, chips and areas that /search can answer', () => {
  for (const [slug, state] of [['oregon', 'Oregon'], ['washington', 'Washington']]) {
    const overview = loadGraph('lib/state-directory.ts', {externals: {'server-only': {}}}).directoryOverview(slug, state);
    assert.ok(overview.total > 100, slug);
    assert.ok(overview.chips.length >= 1 && overview.chips.length <= 8, slug);
    const scope = core.resolveScope(slug, live.scopeGeo);
    assert.equal(live.searchScoped({scope, q: '', species: '', water: '', page: 1}).total, overview.total, slug);
    for (const chip of overview.chips) {
      assert.equal(chip.href, `/search?scope=${slug}&species=${chip.slug}`);
      const parsed = core.parseScopedQuery(new URLSearchParams(chip.href.split('?')[1]), live.scopeGeo);
      assert.ok(live.searchScoped(parsed.query).total > 0, chip.href);
    }
    for (const tile of overview.tiles) {
      const parsed = core.parseScopedQuery(new URLSearchParams(tile.href.split('?')[1]), live.scopeGeo);
      assert.equal(live.searchScoped(parsed.query).total, tile.count, tile.href);
      assert.ok(tile.count >= 2 && !tile.label.includes(state), tile.label);
    }
    assert.match(overview.subtitle, new RegExp(`^${overview.total.toLocaleString('en-US')} guides listed in ${state}`));
  }
  assert.ok(read('app/washington/page.tsx').includes('<Crumbs state="Washington" path="/washington"/>'));
  assert.ok(read('app/washington/page.tsx').includes('scope="washington"'));
});
