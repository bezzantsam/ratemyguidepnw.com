import assert from 'node:assert/strict';
import test from 'node:test';
import rawIndex from '../../lib/guide-finder-index.json';
import type { CatalogIndex } from '../../lib/guide-finder/search';
import { CatalogSearch, LOCATION_LABEL, MAX_LIMIT, getCatalog } from '../../lib/guide-finder/search';
import { CardRegistry, renderForModel } from '../../lib/guide-finder/tools';

const index = rawIndex as unknown as CatalogIndex;
const catalog = getCatalog();
const where = (card: { region: { title: string }; locations: { value: string }[] }): string => `${card.region.title} ${card.locations.map((location) => location.value).join(' ')}`;

test('index holds every registered market and its cards', () => {
  // 2 is the species-v3 index, 3 the national-overlay-v3 and v4 index (adds the internal auditStatus field).
  assert.match(String(index.schema), /^guide-finder-index\/[23]$/);
  assert.ok(catalog.markets.length >= 48, `markets: ${catalog.markets.length}`);
  assert.equal(catalog.size, catalog.markets.reduce((sum, market) => sum + market.cards, 0));
  assert.ok(catalog.size >= 3013, `listings: ${catalog.size}`);
  assert.ok(catalog.markets.every((market) => market.indexed));
  assert.ok(catalog.vocabularyTerms.length > 400);
});

test('place search: Islamorada resolves to Florida without a state', () => {
  const result = catalog.search({ place: 'Islamorada' });
  assert.equal(result.status, 'ok');
  assert.ok(result.total >= 10);
  assert.equal(result.rows.length, 5);
  for (const card of result.rows) {
    assert.equal(card.state, 'Florida');
    assert.match(card.href, /^\/florida\/areas\/[a-z0-9-]+(?:\/\d+)?#[a-z0-9-]+-heading$/);
    assert.equal(card.stateHref, '/florida');
    assert.match(card.region.href, /^\/florida\/areas\/[a-z0-9-]+$/);
    assert.ok(card.sources.length >= 1);
    for (const source of card.sources) assert.match(source.url, /^https:\/\//);
  }
});

test('state + place: Devils Lake, North Dakota', () => {
  const result = catalog.search({ state: 'ND', place: 'Devils Lake' });
  assert.equal(result.status, 'ok');
  assert.equal(result.state?.href, '/north-dakota');
  assert.ok(result.rows.length > 0);
  for (const card of result.rows) assert.match(where(card), /devils lake/i);
});

test('species ranking: "tarpon near Islamorada" puts the listings that list tarpon first', () => {
  const result = catalog.plainSearch('tarpon near Islamorada', MAX_LIMIT);
  assert.equal(result.status, 'ok');
  // The species word is taken out of the place match: every row is an Islamorada listing.
  assert.ok(result.rows.every((card) => /islamorada/i.test(where(card))));
  const everyIslamorada = catalog.search({ place: 'Islamorada', limit: 0 }).total;
  assert.equal(result.total, everyIslamorada, 'the species does not narrow the place match');
  assert.ok(result.species && result.species.matched > 0 && result.species.matched < result.total);
  assert.deepEqual(result.species?.asked, ['Tarpon']);
  const expectedFirst = Math.min(result.species?.matched ?? 0, result.rows.length);
  assert.ok(expectedFirst >= 5);
  result.rows.slice(0, expectedFirst).forEach((card) => assert.ok(card.species?.includes('Tarpon'), `${card.name} lists tarpon`));
  assert.match(result.message, new RegExp(`${result.species?.matched} of these ${result.total} list tarpon on their linked page and are shown first`));
  assert.match(result.message, /not verified by Rate Your Guide/);
  // The count in the sentence is the real count in the index.
  const counted = index.listings.filter((listing) => listing.market === 'florida' && (listing.species ?? []).includes('tarpon') &&
    /islamorada/i.test(`${listing.locations.map((location) => location.value).join(' ')} ${index.regions.find((region) => region.market === 'florida' && region.id === listing.region)?.title ?? ''}`)).length;
  assert.equal(result.species?.matched, counted);
  // Same question through the model's tool arguments.
  const viaTool = catalog.search({ place: 'Islamorada', species: 'tarpon', limit: MAX_LIMIT });
  assert.equal(viaTool.total, result.total);
  assert.equal(viaTool.species?.matched, result.species?.matched);
  assert.ok(viaTool.rows.every((card) => card.species?.includes('Tarpon')));
});

test('species ranking: listings without the species stay in the result, after the ones that list it', () => {
  const result = catalog.plainSearch('walleye charter Devils Lake', MAX_LIMIT);
  assert.equal(result.status, 'ok');
  assert.ok(result.rows.every((card) => card.state === 'North Dakota'));
  const flags = result.rows.map((card) => Boolean(card.species?.includes('Walleye')));
  assert.ok(flags[0], 'a listing that lists walleye is first');
  // v5: whether a Devils Lake listing lacks walleye depends on the data (in the v5 index all of them list it). One that does comes last.
  if (flags.includes(false)) assert.equal(flags.lastIndexOf(true) < flags.indexOf(false), true, 'no listing without the species is ranked above one with it');
});

test('two species, a family and a member', () => {
  const both = catalog.plainSearch('reds and specks in Alabama', MAX_LIMIT);
  assert.equal(both.state?.name, 'Alabama');
  assert.deepEqual(both.species?.asked, ['Red drum (redfish)', 'Spotted seatrout']);
  assert.ok(both.rows.every((card) => card.species?.includes('Red drum (redfish)') && card.species.some((label) => /^Spotted seatrout/.test(label))), 'top rows list both');
  assert.match(both.message, /list red drum and spotted seatrout on their linked page/);

  // "snapper" is a family: it matches red snapper, mangrove snapper and the generic entry.
  const family = catalog.plainSearch('snapper Orange Beach', MAX_LIMIT);
  const member = catalog.plainSearch('red snapper charter Orange Beach', MAX_LIMIT);
  assert.ok(family.rows.every((card) => card.species?.some((label) => /snapper/i.test(label))));
  assert.ok(member.rows.every((card) => card.species?.includes('Red snapper')));
  assert.ok((family.species?.matched ?? 0) >= (member.species?.matched ?? 0), 'the family matches at least what one member matches');
  assert.equal(family.total, member.total);
});

test('a state where no listing has the species answers honestly instead of dropping every listing', () => {
  // Chosen from the index, so the test holds as species coverage grows: a market in which no listing lists tarpon.
  const market = index.markets.find((entry) => !index.listings.some((listing) => listing.market === entry.slug && (listing.species ?? []).includes('tarpon')));
  assert.ok(market, 'a market without a tarpon listing');
  const result = catalog.plainSearch(`tarpon in ${market.state}`, MAX_LIMIT);
  assert.equal(result.status, 'ok');
  assert.equal(result.total, market.cards, 'every listing in the state is still there');
  assert.equal(result.species?.matched, 0);
  assert.match(result.message, /None of these \d+ listings has tarpon listed on its linked page in our data\. Many listings carry no species information, so that does not mean nobody there fishes for it\./);
  assert.doesNotMatch(result.message, /shown first/);
});

test('fields marked internal in the index never reach a card or the model', () => {
  const internal = /auditStatus|audited|unaudited|scripted-live|live-reviewed|official-site-confirmed/;
  const result = catalog.search({ state: 'Florida', limit: MAX_LIMIT });
  assert.doesNotMatch(JSON.stringify(result), internal);
  assert.deepEqual(Object.keys(result.rows[0] ?? {}).filter((key) => !['key', 'origin', 'originLabel', 'name', 'vessel', 'state', 'href', 'stateHref', 'region', 'locations', 'sources', 'species', 'waterTypes'].includes(key)), []);
  assert.doesNotMatch(renderForModel(result, new CardRegistry()), internal);
});

test('no species in the question, no species sentence', () => {
  const result = catalog.plainSearch('guides near Islamorada');
  assert.equal(result.species, undefined);
  assert.doesNotMatch(result.message, /verified|species/i);
});

test('a coast-dependent word is resolved by the card, not guessed', () => {
  const virginia = catalog.plainSearch('rockfish Virginia Beach', MAX_LIMIT);
  assert.equal(virginia.status, 'ok');
  assert.ok(virginia.rows.every((card) => card.state === 'Virginia' && /virginia beach/i.test(where(card))));
  assert.ok(virginia.rows[0]?.species?.includes('Striped bass'), 'on the Atlantic, rockfish is striped bass');
  const california = catalog.search({ state: 'California', species: 'rockfish', limit: MAX_LIMIT });
  for (const card of california.rows.filter((row) => row.species)) assert.ok(!card.species?.includes('Striped bass') || card.species.some((label) => /rockfish/i.test(label)));
});

test('a species alone is searchable and asks for a place', () => {
  const result = catalog.plainSearch('walleye', MAX_LIMIT);
  assert.equal(result.status, 'ok');
  assert.ok(result.total > 20);
  assert.ok(result.rows.every((card) => card.species?.includes('Walleye')), 'only listings that list it');
  assert.match(result.message, /list walleye on their linked page/);
  assert.match(result.message, /Name a state, town or water body to narrow it/);
  assert.match(result.message, /not verified by Rate Your Guide/);
  assert.equal(catalog.plainSearch('best tarpon guide').status, 'ok');
});

test('fish words that are part of a place name stay place words', () => {
  const cape = catalog.plainSearch('Cape Cod charters', MAX_LIMIT);
  assert.equal(cape.species, undefined, '"cod" in "Cape Cod" is not a species request');
  assert.ok(cape.rows.length > 0 && cape.rows.every((card) => /cape cod/i.test(where(card))));
  const salmon = catalog.plainSearch('Salmon River Idaho', MAX_LIMIT);
  assert.equal(salmon.species, undefined);
  assert.ok(salmon.rows.some((card) => card.region.title === 'Salmon River'));
  // Everyday words are not fish in free text, and place-like water words are not water types.
  assert.equal(catalog.plainSearch('a good spot near Destin').species, undefined);
  assert.deepEqual(catalog.extract('devils lake').waterTypes, []);
  assert.deepEqual(catalog.extract('offshore mahi key west').waterTypes.map((term) => term.label), ['Offshore']);
  // The explicit tool argument accepts both.
  assert.deepEqual(catalog.extract('lake', false).waterTypes.map((term) => term.label), ['Lake']);
});

test('water type alone reorders and says so', () => {
  const result = catalog.plainSearch('Offshore charters in Orange Beach', MAX_LIMIT);
  assert.ok(result.rows.every((card) => card.waterTypes?.includes('Offshore')));
  assert.match(result.message, /list offshore as a water type on their linked page/);
});

test('no coverage is stated plainly for a state with no market', () => {
  // Every state has a market in the current index, so the path is exercised on an index without Vermont.
  const without = new CatalogSearch({
    ...index,
    markets: index.markets.filter((market) => market.slug !== 'vermont'),
    regions: index.regions.filter((region) => region.market !== 'vermont'),
    listings: index.listings.filter((listing) => listing.market !== 'vermont'),
  });
  for (const question of ['anything in Vermont?', 'striper charters in Vermont', 'guides in VT']) {
    const result = without.plainSearch(question);
    assert.equal(result.status, 'no_coverage', question);
    assert.equal(result.rows.length, 0);
    assert.match(result.message, /There is no published coverage for Vermont yet/);
  }
  // A place abroad that the out-of-coverage list knows is no coverage too (eval-fixes.test.ts); any other unknown place is a plain "nothing matched".
  const abroad = catalog.plainSearch('guides in Cabo San Lucas');
  assert.equal(abroad.status, 'no_coverage');
  assert.equal(abroad.rows.length, 0);
  assert.match(abroad.message, /There is no published coverage for Cabo San Lucas/);
  const unknown = catalog.plainSearch('guides in Zanzibar');
  assert.equal(unknown.status, 'no_match');
  assert.match(unknown.message, /No published listing matched/);
});

test('Oregon and Washington are routed to the directory, not invented', () => {
  const result = catalog.plainSearch('steelhead guide in Oregon');
  assert.equal(result.status, 'directory_only');
  assert.equal(result.rows.length, 0);
  assert.match(result.message, /\/guides/);
});

test('a state word inside a place name is not treated as the state', () => {
  assert.equal(catalog.parseQuery('Missouri River walleye guide near Pierre').state, undefined);
  assert.equal(catalog.parseQuery('walleye guide in South Dakota').state, 'South Dakota');
  assert.equal(catalog.parseQuery('charter in West Virginia').state, 'West Virginia');
  assert.equal(catalog.parseQuery('find me a guide or charter in Destin, FL').state, 'Florida');
  assert.equal(catalog.parseQuery('can you find me or my kids a trip').state, undefined);
  assert.equal(catalog.parseQuery('charters out of Oregon Inlet').state, undefined);
  assert.equal(catalog.parseQuery('Virginia Beach charters').state, undefined);
});

test('name search finds an operator and nothing else', () => {
  const sample = index.listings.find((listing) => listing.market === 'florida' && listing.name.split(' ').length >= 3);
  assert.ok(sample);
  const result = catalog.search({ name: sample.name });
  assert.equal(result.status, 'ok');
  assert.equal(result.rows[0]?.name, sample.name);
  assert.equal(catalog.search({ name: 'Zzyzx Nonexistent Outfit' }).status, 'no_match');
});

test('link-kind and location-kind filters only return listings that have them', () => {
  const official = catalog.search({ state: 'Florida', sourceKind: 'official', limit: MAX_LIMIT });
  assert.equal(official.status, 'ok');
  assert.ok(official.rows.every((card) => card.sources.some((source) => source.kind === 'official')));
  const departures = catalog.search({ state: 'Alabama', locationKind: 'departure', limit: MAX_LIMIT });
  assert.ok(departures.rows.length > 0);
  assert.ok(departures.rows.every((card) => card.locations.some((location) => location.label === 'Trip departure')));
});

test('location labels are the four published labels and a locality carries its caveat', () => {
  assert.deepEqual(LOCATION_LABEL, { departure: 'Trip departure', base: 'Operator base', 'service-area': 'Service area', locality: 'Listed locality' });
  const allowed = new Set(Object.values(LOCATION_LABEL));
  const sample = [...catalog.search({ state: 'Florida', limit: MAX_LIMIT }).rows, ...catalog.search({ state: 'California', limit: MAX_LIMIT }).rows, ...catalog.search({ state: 'Colorado', limit: MAX_LIMIT }).rows];
  assert.ok(sample.length > 10);
  for (const card of sample) {
    assert.ok(card.locations.length >= 1);
    for (const location of card.locations) {
      assert.ok(allowed.has(location.label));
      assert.equal(location.label, LOCATION_LABEL[location.kind]);
      assert.equal(location.caveat, location.kind === 'locality' ? 'not a confirmed departure' : undefined);
    }
  }
});

test('card species are the row\'s own labels, never more', () => {
  const labelById = new Map(index.species.map((entry) => [entry.id, entry.label]));
  for (const listing of index.listings.filter((row) => row.species).slice(0, 200)) {
    const card = catalog.cardByKey(`${listing.market}/${listing.id}`);
    assert.deepEqual(card?.species, (listing.species ?? []).map((id) => labelById.get(id)));
  }
  const bare = index.listings.find((row) => !row.species && !row.waterTypes);
  assert.ok(bare);
  const card = catalog.cardByKey(`${bare.market}/${bare.id}`);
  assert.equal(card && 'species' in card, false);
});

test('limit is capped and limit 0 returns a summary only', () => {
  assert.equal(catalog.search({ state: 'Alabama', limit: 500 }).rows.length, MAX_LIMIT);
  const coverage = catalog.coverage('Florida');
  assert.equal(coverage.rows.length, 0);
  assert.ok((coverage.regions?.length ?? 0) >= 5);
  assert.equal(coverage.regions?.reduce((sum, region) => sum + region.listings, 0), coverage.state?.cards);
  assert.equal(catalog.coverage().regions?.length, catalog.markets.length);
});

test('unknown places and empty queries do not produce rows', () => {
  assert.equal(catalog.plainSearch('guide near Atlantis Trench').status, 'no_match');
  assert.equal(catalog.search({}).status, 'invalid');
  assert.equal(catalog.search({ state: 'Narnia' }).status, 'invalid');
  // Nothing searchable: the published coverage, with no rows.
  const hello = catalog.plainSearch('hello, what do you cover?');
  assert.equal(hello.rows.length, 0);
  assert.match(hello.message, /Published listings cover \d+ state pages/);
});

test('every card key resolves back to the same card', () => {
  const card = catalog.search({ place: 'Key West' }).rows[0];
  assert.ok(card);
  assert.deepEqual(catalog.cardByKey(card.key), card);
});
