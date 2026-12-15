// Region pages of the large states: /<state>/areas/<region>[/<page>].
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {collect, expandingRuntime, flatten, loadGraph} from './helpers/ts-load.mjs';
import {areaPages, splitCards} from './helpers/split-state.mjs';

const share = loadGraph('lib/canonical-share.ts'), areas = loadGraph('lib/state-areas.ts'), data = loadGraph('lib/state-areas-data.ts');
const stub = {__esModule: true, default: props => ({type: 'StateCardRatings', props})};
const externals = {'react/jsx-runtime': expandingRuntime, '@/components/StateCardRatings': stub, 'next/navigation': {notFound: () => { throw new Error('404'); }}};
const route = loadGraph('app/[state]/areas/[region]/[[...page]]/page.tsx', {externals});
const props = (state, region, page) => ({params: Promise.resolve({state, region, page})});
const slugs = [...share.SPLIT_MARKET_SLUGS];

test('every market with more than 150 cards is split, and no slug is listed twice', () => {
  assert.equal(new Set(slugs).size, slugs.length);
  for (const market of share.LIVE_MARKETS) if (market.cards > 150) assert.ok(slugs.includes(market.slug), `${market.slug} has ${market.cards} cards: add it to SPLIT_MARKET_SLUGS and lib/state-areas-data.ts`);
});

test('each state lists every card once on its region pages, A to Z, at most 60 to a page, and holds back the same profile links as its own page', () => {
  for (const slug of slugs) {
    const state = data.areaState(slug);
    assert.equal(state.state, share.LIVE_MARKETS.find(market => market.slug === slug).state);
    splitCards(slug, state.listings.map(listing => listing.id));
    const held = [...readFileSync(`app/${slug}/page.tsx`, 'utf8').matchAll(/new Set<string>\((\[.*\])\)/g)].flatMap(found => JSON.parse(found[1]));
    assert.deepEqual([...state.held].sort(), held.sort(), slug);
    const byRegion = new Map();
    for (const {region, nodes} of areaPages(slug)) {
      const names = nodes.filter(node => node.type === 'h3').map(node => flatten(node.props.children));
      assert.ok(names.length >= 1 && names.length <= areas.AREA_PAGE_SIZE, `${slug}/${region}`);
      byRegion.set(region, [...(byRegion.get(region) ?? []), ...names]);
    }
    for (const [region, names] of byRegion) assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')), `${slug}/${region}`);
  }
});

test('one address per page: canonical, indexable, in the sitemap rule; a made-up region, page 1 by number, a page past the end and a small state are 404', async () => {
  const titles = new Set();
  for (const {slug, region, page} of data.allAreaPages()) {
    const path = areas.areaPath(slug, region, page);
    assert.ok(share.isStateAreaPath(path) && share.isSearchPagePath(path), path);
    const meta = await route.generateMetadata(props(slug, region, page > 1 ? [String(page)] : undefined));
    assert.equal(meta.alternates.canonical, path); assert.equal(meta.openGraph.url, path); assert.equal(meta.robots.index, true);
    assert.ok(meta.title.endsWith(' | Rate Your Guide') && meta.title.includes(data.areaState(slug).state), path);
    assert.ok(!titles.has(meta.title), meta.title); titles.add(meta.title);
  }
  for (const [state, region, page] of [['florida', 'atlantis'], ['florida', 'key-west', ['1']], ['florida', 'key-west', ['2']], ['florida', 'key-west', ['01']], ['florida', 'northeast-florida', ['2', '3']],
    ['florida', 'northeast-florida', ['99']], ['delaware', 'lewes-and-delaware-bay'], ['constructor', 'key-west'], ['nowhere', 'key-west']])
    await assert.rejects(route.default(props(state, region, page)), /404/, `${state}/${region}/${page}`);
  for (const path of ['/florida/areas', '/florida/areas/key-west/1', '/florida/areas/key-west/0', '/delaware/areas/lewes-and-delaware-bay', '/florida/areas/key-west/2/3']) assert.equal(share.isStateAreaPath(path), false, path);
  assert.equal(route.dynamicParams, false);
});

test('a region page: breadcrumb back to the state, one h1, page links that exist, and every other region', async () => {
  const nodes = collect(await route.default(props('ohio', 'lake-erie-port-not-listed', ['2'])));
  const crumbs = nodes.find(node => node.type === 'nav' && node.props['aria-label'] === 'Breadcrumb');
  assert.deepEqual(collect(crumbs.props.children).filter(node => node.type === 'li').map(node => flatten(node.props.children)), ['Home', 'States', 'Ohio', 'Lake Erie (port not listed)']);
  assert.deepEqual(collect(crumbs.props.children).filter(node => node.type === 'a').map(node => node.props.href), ['/', '/states', '/ohio']);
  assert.equal(nodes.filter(node => node.type === 'h1').length, 1);
  const pager = collect(nodes.find(node => node.type === 'nav' && /^Pages of/.test(node.props['aria-label'])).props.children).filter(node => node.type === 'a');
  const base = '/ohio/areas/lake-erie-port-not-listed';
  assert.deepEqual(pager.map(node => node.props.href), [base, base, base + '/2', base + '/3', base + '/4', base + '/5', base + '/6', base + '/3']);
  assert.deepEqual(pager.filter(node => node.props['aria-current']).map(node => node.props.href), [base + '/2']);
  const places = nodes.find(node => node.type === 'nav' && node.props['aria-label'] === 'Places in Ohio');
  assert.equal(collect(places.props.children).filter(node => node.type === 'a').length, 4);
});

test('old links still land: the state page keeps a section for each region, and a Guide Finder card opens the page that lists it', () => {
  for (const slug of slugs) {
    const state = data.areaState(slug);
    const nodes = collect(loadGraph(`app/${slug}/page.tsx`, {externals}).default());
    const ids = new Set(nodes.map(node => node.props.id).filter(Boolean));
    for (const region of state.regions) if (state.listings.some(listing => listing.region === region.id)) assert.ok(ids.has(region.id), `${slug}#${region.id}`);
    const pages = new Map(areaPages(slug).map(page => [page.path, new Set(page.nodes.map(node => node.props.id).filter(Boolean))]));
    const hrefs = areas.cardHrefs(slug, state.listings);
    assert.equal(hrefs.size, state.listings.length);
    for (const [id, href] of hrefs) { const [path, hash] = href.split('#'); assert.ok(pages.get(path)?.has(hash), id + ' ' + href); }
  }
  assert.equal(areas.cardHrefs('delaware', [{id: 'de-x', name: 'X', region: 'r'}]).get('de-x'), '/delaware#de-x-heading');
  assert.equal(areas.regionHref('delaware', 'r'), '/delaware#r');
});
