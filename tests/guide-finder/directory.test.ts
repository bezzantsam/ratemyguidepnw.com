// The Oregon / Washington directory in Guide Finder, offline.
//
// The data source is a fake DirectorySite over invented fixture guides: no application module,
// no database, no network. It is deliberately careless (it hands back non-public rows and rows
// with private fields), so these tests show that the adapter's own rules hold whatever the
// source returns. check/site-parity.test.mjs runs the same adapter over the real site functions.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_CAPABILITIES_CHARS, buildCapabilities, capabilitiesFor } from '../../lib/guide-finder/capabilities';
import type { DirectoryParams, DirectorySite, SiteCharter, SiteGuide, SiteRating, SiteRun } from '../../lib/guide-finder/directory-adapter';
import { DIRECTORY_PARAMS, SiteDirectoryAdapter, StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { mergeResults, plainSearch, searchAnswer } from '../../lib/guide-finder/engine';
import { scrub } from '../../lib/guide-finder/guard';
import { PILOT_OPERATOR_RULES } from '../../lib/guide-finder/pilot-operator-facts';
import { OPERATOR_RULES } from '../../lib/guide-finder/operator-facts';
import { SYSTEM_PROMPT, composeSystemPrompt } from '../../lib/guide-finder/prompt';
import type { Provider, StartRequest } from '../../lib/guide-finder/provider';
import { MockProvider } from '../../lib/guide-finder/provider-mock';
import type { SearchResult } from '../../lib/guide-finder/search';
import { MAX_LIMIT, getCatalog } from '../../lib/guide-finder/search';
import { CardRegistry, TOOL_DEFS, executeTool, renderForModel } from '../../lib/guide-finder/tools';
import { ORIGIN_LABEL } from '../../lib/guide-finder/types';
import { ASSISTANT, SEARCH_MODE, harness } from './helpers';

const catalog = getCatalog();
const tree = process.env.GF_TREE ?? '';

// ---------- fixtures (invented; no real guide) ----------

interface FixtureGuide extends SiteGuide {
  species: string[];
  waters: string[];
  ports: string[];
  areas: string[];
  registration?: string;
  // Fields a careless source might carry. None of them may ever leave the adapter.
  email: string;
  phone: string;
  website: string;
  internalNotes: string;
  ownerUserId: string;
}

const PRIVATE = /private-[a-z]+@example\.invalid|555-01\d\d|private-site\.example|INTERNAL-NOTE|owner-uuid-/;
const secret = (n: number) => ({ email: `private-guide${'abcdefgh'[n]}@example.invalid`, phone: `(503) 555-01${10 + n}`, website: `https://private-site.example/${n}`, internalNotes: `INTERNAL-NOTE ${n}: claim pending`, ownerUserId: `owner-uuid-${n}` });

const GUIDES: FixtureGuide[] = [
  { id: 'OG.0000101', name: 'Dana Rivers', business: 'Lower Canyon Drift Co', states: ['Oregon'], href: '/guides/og-0000101', species: ['Steelhead', 'Trout'], waters: ['Deschutes River'], ports: [], areas: ['Deschutes'], registration: 'OG.0000101', ...secret(0) },
  { id: 'OG.0000102', name: 'Pat Coho', business: 'Buoy Ten Guide Service', states: ['Oregon'], href: '/guides/og-0000102', species: ['Salmon'], waters: ['Columbia River'], ports: ['Astoria'], areas: ['Lower Columbia River'], registration: 'OG.0000102', ...secret(1) },
  { id: 'OG.0000103', name: 'Robin Plain', business: null, states: ['Oregon'], href: '/guides/og-0000103', species: [], waters: [], ports: [], areas: ['Deschutes', 'Mid-Coast'], registration: 'OG.0000103', ...secret(2) },
  { id: 'wa-201', name: 'Lee Harbor', business: 'Grays Harbor Example Charters', states: ['Washington'], href: '/washington/wa-201', species: ['Salmon', 'Halibut'], waters: ['Pacific Ocean'], ports: ['Westport'], areas: [], ...secret(3) },
  { id: 'wa-202', name: 'Sam Tide', business: 'Tide Line Example Guides', states: ['Washington'], href: '/washington/wa-202', species: ['Albacore tuna'], waters: [], ports: ['Westport'], areas: [], ...secret(4) },
  // Not public, three different ways. A correct source would not return them; this one does.
  { id: 'wa-900', name: 'Hidden Heldrow', business: 'Held Source Charters', states: ['Washington'], href: '/washington/held-900', species: ['Salmon', 'Steelhead'], waters: ['Deschutes River'], ports: ['Westport'], areas: ['Deschutes'], ...secret(5) },
  { id: 'community-77', name: 'Community Suggested', business: null, states: ['Oregon'], href: '/listings/77', communityListing: true, species: ['Steelhead', 'Salmon'], waters: ['Deschutes River'], ports: ['Westport'], areas: ['Deschutes'], ...secret(6) },
  { id: 'OG.0000999', name: 'Fixture Syntheticrow', business: 'Synthetic Test Outfit', states: ['Oregon'], href: '/guides/og-0000999', testFixture: true, species: ['Steelhead', 'Salmon'], waters: ['Deschutes River'], ports: ['Westport'], areas: ['Deschutes'], ...secret(7) },
];
const NON_PUBLIC = /Hidden Heldrow|Held Source C|Community Suggested|Fixture Syntheticrow|Synthetic Test O|wa-900|held-900|community-77|og-0000999|\/listings\//;
const CHARTERS: (SiteCharter & { species: string; port: string })[] = [
  { id: 'westport-example-0', operator: 'Westport Example Sportfishing', boat: 'Example Tide', city: 'Westport', state: 'Washington', summary: 'Salmon · By request', url: '/guides?q=Westport+Example+Sportfishing&state=Washington', species: 'Salmon', port: 'Westport' },
];
const RATINGS: Record<string, SiteRating> = { 'OG.0000101': { count: 3, averageQuality: 4.6667 }, 'OG.0000102': { count: 0, averageQuality: null }, 'wa-201': { count: 1, averageQuality: 5 } };
const SPECIES: Record<string, string> = { steelhead: 'Steelhead', salmon: 'Salmon', trout: 'Trout', halibut: 'Halibut', tuna: 'Albacore tuna', 'albacore tuna': 'Albacore tuna', 'king salmon': 'Salmon' };
const WATERS = ['Columbia River', 'Deschutes River', 'Pacific Ocean'];
const PORTS = ['Astoria', 'Westport'];
const AREAS = ['Deschutes', 'Lower Columbia River', 'Mid-Coast'];

interface Fake { site: DirectorySite; runs: DirectoryParams[]; ratingCalls: number[]; shown: boolean; failRatings: boolean; failRun: boolean }

function fakeSite(): Fake {
  const state: Fake = { runs: [], ratingCalls: [], shown: true, failRatings: false, failRun: false, site: undefined as unknown as DirectorySite };
  const find = (id: string): FixtureGuide | undefined => GUIDES.find((guide) => guide.id === id);
  const words = (guide: FixtureGuide): string => [guide.name, guide.business ?? '', ...guide.species, ...guide.waters, ...guide.ports, ...guide.areas, guide.id].join(' ').toLowerCase();
  const pick = (list: readonly string[], value: string | undefined): string | undefined => list.find((item) => item.toLowerCase() === value?.toLowerCase());
  const match = (applied: DirectoryParams): FixtureGuide[] => GUIDES.filter((guide) =>
    (!applied.state || guide.states.includes(applied.state)) &&
    (!applied.species || guide.species.includes(applied.species)) &&
    (!applied.water || guide.waters.includes(applied.water)) &&
    (!applied.port || guide.ports.includes(applied.port)) &&
    (!applied.area || guide.areas.includes(applied.area)) &&
    (!applied.q || applied.q.toLowerCase().split(/\s+/).every((word) => words(guide).includes(word))));
  // The page's own counts are over its public entries; the fake is careless about rows, not about counts.
  const visible = (guide: FixtureGuide): boolean => !guide.communityListing && !guide.testFixture && /^\/(?:guides\/og-|washington\/wa-)/.test(guide.href);
  state.site = {
    guides: async () => GUIDES,
    charterCount: () => CHARTERS.length,
    async run(params: DirectoryParams): Promise<SiteRun> {
      if (state.failRun) throw new Error('directory unavailable');
      state.runs.push(params);
      // Like parseDirectoryState: a value the directory does not have is discarded.
      const applied: DirectoryParams = {};
      if (params.q) applied.q = params.q;
      if (params.state === 'Oregon' || params.state === 'Washington') applied.state = params.state;
      const species = Object.values(SPECIES).find((label) => label === params.species);
      if (species) applied.species = species;
      const water = pick(WATERS, params.water); if (water) applied.water = water;
      const port = pick(PORTS, params.port); if (port) applied.port = port;
      const area = pick(AREAS, params.area); if (area) applied.area = area;
      const unavailable = Boolean(params.gear && params.gear !== 'heated-boat');
      if (params.gear === 'heated-boat') applied.gear = 'heated-boat';
      const guides = unavailable ? [] : match(applied);
      const charters = unavailable || applied.water || applied.area ? [] : CHARTERS.filter((charter) =>
        (!applied.state || charter.state === applied.state) && (!applied.species || charter.species === applied.species) && (!applied.port || charter.port === applied.port) &&
        (!applied.q || applied.q.toLowerCase().split(/\s+/).every((word) => `${charter.operator} ${charter.city} ${charter.species}`.toLowerCase().includes(word))));
      const { species: _dropped, ...withoutSpecies } = applied;
      return {
        applied, unavailable, url: `/guides?${new URLSearchParams(applied as Record<string, string>).toString()}`,
        guides, charters: charters.map(({ species: _s, port: _p, ...charter }) => charter),
        alternatives: guides.length + charters.length === 0 && applied.species ? [{ label: 'Remove species filter', count: match(withoutSpecies).filter(visible).length }] : [],
      };
    },
    cardLines(guide) {
      const row = find(guide.id);
      if (!row) return [];
      return [
        ...(row.species.length ? [{ label: 'Fishing', value: row.species.join(' · ') }] : []),
        ...(row.waters.length ? [{ label: 'Waters', value: row.waters.join(' · ') }] : []),
        ...(row.ports.length ? [{ label: 'Departure ports', value: row.ports.join(' · ') }] : []),
      ];
    },
    profileLines(guide) {
      const row = find(guide.id);
      if (!row) return [];
      return [
        ...(row.registration ? [{ label: 'Oregon registration', value: `${row.registration} · Fishing` }, { label: 'Status in the historical export', value: 'ACTIVE' }] : [{ label: 'Source', value: 'Example association list' }]),
        ...(row.areas.length ? [{ label: `Listed service areas (${row.areas.length})`, value: row.areas.join(' · ') }] : []),
      ];
    },
    isProfilePath: (path) => /^\/(?:guides\/og-\d{7}(?:-[a-z0-9]+)*|washington\/wa-\d{3,})$/.test(path),
    speciesLabel: (text) => SPECIES[text.toLowerCase()],
    ratingsShown: () => state.shown,
    async ratings(guides) {
      state.ratingCalls.push(guides.length);
      if (state.failRatings) throw new Error('ratings unavailable');
      return new Map(guides.flatMap((guide) => { const rating = RATINGS[guide.id]; return rating ? [[guide.id, rating] as const] : []; }));
    },
    vocabulary: () => ({ species: [...new Set(Object.values(SPECIES))].sort(), methods: ['Trolling'], waters: WATERS, ports: PORTS, areas: AREAS, profilesWithFishing: 4, profilesWithWaters: 3 }),
  };
  return state;
}

const names = (result: { rows: { name: string }[] }): string[] => result.rows.map((row) => row.name);
const assertClean = (value: unknown, label: string): void => {
  const text = JSON.stringify(value);
  assert.doesNotMatch(text, PRIVATE, `${label}: no private field`);
  assert.doesNotMatch(text, NON_PUBLIC, `${label}: no non-public guide`);
};

// ---------- the two example questions ----------

test('"steelhead guide on the Deschutes": directory profiles appear, built from the directory rows, with the profile URL', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const result = await plainSearch(catalog, directory, 'steelhead guide on the Deschutes', MAX_LIMIT);
  assert.equal(result.status, 'ok');
  const dana = result.rows.find((row) => row.name === 'Dana Rivers');
  assert.ok(dana, 'the fixture guide that lists steelhead on the Deschutes');
  assert.deepEqual(
    { key: dana.key, origin: dana.origin, originLabel: dana.originLabel, kind: dana.directoryKind, business: dana.business, state: dana.state, href: dana.href, stateHref: dana.stateHref, sources: dana.sources, locations: dana.locations },
    { key: 'directory/OG.0000101', origin: 'directory', originLabel: ORIGIN_LABEL.directory, kind: 'profile', business: 'Lower Canyon Drift Co', state: 'Oregon', href: '/guides/og-0000101', stateHref: '/guides', sources: [], locations: [] });
  assert.deepEqual(dana.details, [{ label: 'Fishing', value: 'Steelhead · Trout' }, { label: 'Waters', value: 'Deschutes River' }]);
  assert.deepEqual(dana.rating, { text: '4.7 out of 5, 3 published reviews', count: 3, average: '4.7' });
  // The page's search box got the content words only.
  assert.deepEqual(fake.runs[0], { q: 'steelhead deschutes' });
  assert.match(result.message, /Oregon and Washington guide directory has 1 guide profile for search text "steelhead deschutes"/);
  assertClean(result, 'plain search');
  // Search mode, end to end through the handler.
  const reply = await harness(SEARCH_MODE, 'default', { directory }).ask('steelhead guide on the Deschutes');
  assert.equal(reply.mode, 'search');
  assert.ok(reply.cards.some((card) => card.key === 'directory/OG.0000101' && card.href === '/guides/og-0000101'));
  assert.ok(reply.links.some((link) => link.href === '/guides?q=steelhead+deschutes'), 'the same search on /guides, built by the site URL function');
  assertClean(reply.body, 'search mode body');
});

test('"salmon charter Westport": profiles and the charter offering appear; a non-public guide that matches never does', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const result = await directory.ask('salmon charter westport', undefined, MAX_LIMIT);
  assert.equal(result.status, 'ok');
  assert.deepEqual(names(result), ['Lee Harbor', 'Westport Example Sportfishing']);
  assert.equal(result.total, 2, 'the three non-public rows the source returned are not counted');
  const charter = result.rows[1];
  assert.deepEqual({ kind: charter?.directoryKind, vessel: charter?.vessel, href: charter?.href, rating: charter?.rating }, { kind: 'charter-offering', vessel: 'Example Tide', href: '/guides?q=Westport+Example+Sportfishing&state=Washington', rating: undefined });
  assert.deepEqual(result.rows[0]?.rating, { text: '5.0 out of 5, 1 published review', count: 1, average: '5.0' });
  assertClean(result, 'ask');
  for (const mode of [SEARCH_MODE, ASSISTANT]) {
    const reply = await harness(mode, 'default', { directory }).ask('salmon charter Westport');
    assert.equal(reply.status, 200);
    assert.ok(reply.cards.some((card) => card.key === 'directory/wa-201' && card.href === '/washington/wa-201'), `${mode === ASSISTANT ? 'assistant' : 'search'} mode shows the Westport profile`);
    assert.ok(reply.cards.every((card) => card.originLabel === ORIGIN_LABEL[card.origin]), 'every card names its source');
    assertClean(reply.body, 'handler body');
  }
});

test('a fish nobody lists at that place: the place is shown without the species, and the message says so', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const result = await directory.ask('halibut astoria', undefined, 5);
  assert.equal(result.status, 'ok');
  assert.deepEqual(names(result), ['Pat Coho']);
  assert.match(result.message, /^Nothing in the Oregon and Washington guide directory matches all of "halibut astoria"\. Showing the place without the species filter:/);
  assert.deepEqual(result.applied, { port: 'Astoria' });
  // Nothing at all: the page's own alternatives are passed on, nothing is widened silently.
  const none = await directory.search({ species: 'Halibut', water: 'Deschutes River', limit: 5 });
  assert.equal(none.status, 'no_match');
  assert.deepEqual(none.rows, []);
  assert.deepEqual(none.alternatives, [{ label: 'Remove species filter', matches: 1 }]);
  assert.match(none.message, /The directory page offers: Remove species filter \(1 match\)/);
});

// ---------- merging the two sources ----------

test('national and directory results merge: both sources shown, labelled, counted, exact matches first', async () => {
  const florida = catalog.search({ state: 'Florida', limit: 6 });
  const directory = new SiteDirectoryAdapter(fakeSite().site);
  const local = await directory.search({ state: 'Oregon', limit: 3 });
  assert.equal(local.rows.length, 3);
  const merged = mergeResults(florida, local, 8);
  assert.equal(merged.status, 'ok');
  assert.equal(merged.total, florida.total + local.total);
  assert.deepEqual(merged.bySource, { market: florida.total, directory: 3 });
  assert.deepEqual(merged.rows.map((row) => row.origin), ['directory', 'market', 'directory', 'market', 'directory', 'market', 'market', 'market'], 'alternating, starting with the source that has fewer matches');
  assert.ok(merged.rows.every((row) => row.originLabel === ORIGIN_LABEL[row.origin]));
  assert.equal(new Set(merged.rows.map((row) => row.key)).size, 8);
  assert.ok(merged.message.includes(local.message) && merged.message.includes(florida.message));
  // A partial match on one side goes after an exact match on the other, whatever the counts.
  const partial = mergeResults({ ...florida, loose: true }, local, 4);
  assert.deepEqual(partial.rows.map((row) => row.origin), ['directory', 'directory', 'directory', 'market']);
  const relaxed = mergeResults(florida, { ...local, relaxed: true }, 4);
  assert.deepEqual(relaxed.rows.map((row) => row.origin), ['market', 'market', 'market', 'market']);
  // One side empty: the other is returned as it is, with the counts.
  const empty: SearchResult = { status: 'no_match', message: 'No published listing matched "x".', total: 0, rows: [] };
  assert.deepEqual(mergeResults(empty, local, 8).rows, local.rows);
  assert.deepEqual(mergeResults(florida, { ...empty }, 6).rows, florida.rows);
  assert.equal(mergeResults(empty, { ...empty, message: 'No Oregon or Washington directory listing matches all listings.' }, 8).status, 'no_match');
  // The model's view names the source on every row and carries no URL.
  const view = renderForModel(merged, new CardRegistry());
  assert.match(view, /"source":"State page listing"/);
  assert.match(view, /"source":"Oregon and Washington guide directory"/);
  assert.match(view, /"matches_by_source":\{"state_pages":\d+,"oregon_washington_directory":3\}/);
  assert.doesNotMatch(view, /https?:|www\./);
});

test('routing: a named state searches one source, no state searches both, and a real question merges them', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const florida = await plainSearch(catalog, directory, 'tarpon near Islamorada, Florida', 5);
  assert.equal(fake.runs.length, 0, 'the directory is not searched for another state');
  assert.ok(florida.rows.length > 0 && florida.rows.every((row) => row.origin === 'market'));
  const oregon = await plainSearch(catalog, directory, 'salmon guides in Oregon', 5);
  assert.ok(oregon.rows.length > 0 && oregon.rows.every((row) => row.origin === 'directory' && row.state === 'Oregon'));
  assert.equal(fake.runs.at(-1)?.state, 'Oregon');
  // "Westport" is a Washington port in the directory; whatever the national catalog has for the word is merged in.
  const national = catalog.plainSearch('salmon charter Westport', 8);
  const both = await plainSearch(catalog, directory, 'salmon charter Westport', 8);
  assert.ok(both.rows.some((row) => row.key === 'directory/wa-201'));
  assert.equal(both.bySource?.directory, 2);
  assert.equal(both.bySource?.market, national.status === 'ok' ? national.total : 0);
  if (national.status === 'ok') assert.ok(both.rows.some((row) => row.origin === 'market'), 'the national Westport rows are there too');
  // Nothing searchable: coverage of both sources.
  const hello = await plainSearch(catalog, directory, 'what do you cover?', 5);
  assert.match(hello.message, /state pages/);
  assert.match(hello.message, /Oregon and Washington guide directory has 5 guide profiles \(Oregon 3, Washington 2\)/);
});

// ---------- visibility and private fields ----------

test('visibility: non-public rows never appear in any search, tool result, card or profile read', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const registry = new CardRegistry();
  const context = { catalog, directory, registry };
  const outputs: unknown[] = [];
  for (const question of ['steelhead deschutes', 'salmon westport', 'deschutes', 'westport', 'steelhead', 'held source charters', 'synthetic test outfit', '']) {
    outputs.push(await directory.ask(question, undefined, MAX_LIMIT), await plainSearch(catalog, directory, `${question} Oregon`, MAX_LIMIT), await searchAnswer(catalog, directory, question || 'Washington'));
    outputs.push((await executeTool({ id: 't', name: 'search_directory', input: { text: question || null, state: null, species: null, water: null, port: null, method: null, area: null, month: null, first_timers: null, more: null, limit: 8 } }, context)).content);
  }
  for (const filters of [{ species: 'Steelhead' }, { water: 'Deschutes River' }, { port: 'Westport' }, { area: 'Deschutes' }, { state: 'Washington' }, {}]) outputs.push(await directory.search({ ...filters, limit: MAX_LIMIT }));
  outputs.push(await directory.coverage());
  for (const [position, output] of outputs.entries()) assertClean(output, `output ${position}`);
  // Asked for by name (the message repeats the angler's own words, so only the rows are checked).
  for (const name of ['Hidden Heldrow', 'Community Suggested', 'Fixture Syntheticrow', 'wa-900', 'OG.0000999']) {
    const byName = await directory.search({ text: name, limit: 5 });
    assert.deepEqual([byName.status, byName.total, byName.rows.length], ['no_match', 0, 0], name);
    assert.deepEqual((await plainSearch(catalog, directory, name, 8)).rows.filter((row) => row.origin === 'directory'), [], name);
  }
  assert.equal((await directory.search({ species: 'Steelhead', limit: 8 })).total, 1, 'counts leave the non-public rows out');
  for (const key of ['directory/wa-900', 'directory/community-77', 'directory/OG.0000999', 'directory/nope', 'florida/x', 'directory/charter/westport-example-0']) {
    assert.equal(await directory.cardByKey(key), undefined, key);
    assert.equal(await directory.guide(key), undefined, key);
  }
  assert.deepEqual((await directory.coverage()).byState, [{ state: 'Oregon', profiles: 3 }, { state: 'Washington', profiles: 2 }]);
  assert.equal(registry.refs().length > 0, true);
  for (const ref of registry.refs()) assertClean(registry.get(ref), ref);
});

test('get_guide returns only public fields, only for a retrieved ref', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const registry = new CardRegistry();
  const context = { catalog, directory, registry };
  assert.equal((await executeTool({ id: 'a', name: 'get_guide', input: { ref: 'L1' } }, context)).isError, true, 'nothing retrieved yet');
  await executeTool({ id: 'b', name: 'search_directory', input: { text: 'Dana Rivers', state: null, species: null, water: null, port: null, method: null, area: null, month: null, first_timers: null, more: null, limit: 5 } }, context);
  const outcome = await executeTool({ id: 'c', name: 'get_guide', input: { ref: 'L1' } }, context);
  assert.equal(outcome.isError, false);
  const detail = JSON.parse(outcome.content) as Record<string, unknown>;
  assert.deepEqual(Object.keys(detail).sort(), ['business', 'data_notice', 'directory_card_lines', 'kind', 'name', 'not_published', 'public_profile_fields', 'published_review_summary_shown_on_card', 'ref', 'source', 'state', 'status']);
  assert.deepEqual(detail.public_profile_fields, ['Oregon registration: OG.0000101 · Fishing', 'Status in the historical export: ACTIVE', 'Listed service areas (1): Deschutes']);
  assert.equal(detail.published_review_summary_shown_on_card, '4.7 out of 5, 3 published reviews');
  assert.ok((detail.not_published as string[]).includes('prices') && (detail.not_published as string[]).includes('phone numbers'));
  assert.doesNotMatch(outcome.content, /https?:|www\.|\/guides\/|@/, 'no URL, path or address reaches the model');
  assertClean(outcome.content, 'get_guide');
  // The adapter's own object for the same profile.
  const direct = await directory.guide('directory/OG.0000101');
  assert.deepEqual(Object.keys(direct ?? {}).sort(), ['card', 'fields', 'notPublished']);
  assert.deepEqual(Object.keys(direct?.card ?? {}).sort(), ['business', 'details', 'directoryKind', 'href', 'key', 'locations', 'name', 'origin', 'originLabel', 'rating', 'region', 'sources', 'state', 'stateHref']);
  assertClean(direct, 'guide()');
  // Bad refs, a guide with no summary, and a state-page listing.
  for (const ref of ['L99', 'directory/OG.0000101', 'OG.0000101', '', 7, null]) assert.equal((await executeTool({ id: 'd', name: 'get_guide', input: { ref } }, context)).isError, true, String(ref));
  await executeTool({ id: 'e', name: 'search_directory', input: { text: 'Sam Tide', state: null, species: null, water: null, port: null, method: null, area: null, month: null, first_timers: null, more: null, limit: 5 } }, context);
  assert.match((await executeTool({ id: 'f', name: 'get_guide', input: { ref: 'L2' } }, context)).content, /"published_review_summary_shown_on_card":"none shown"/);
  const market = await executeTool({ id: 'g', name: 'search_listings', input: { state: 'Florida', place: null, name: null, species: null, water_type: null, source_kind: null, location_kind: null, limit: 1 } }, context);
  assert.equal(market.isError, false);
  const listing = await executeTool({ id: 'h', name: 'get_guide', input: { ref: 'L3' } }, context);
  assert.match(listing.content, /"source":"State page listing"/);
  assert.doesNotMatch(listing.content, /https?:|www\./);
});

// ---------- reviews ----------

test('reviews: only the published summary, in the page\'s words, only when the page shows it, never from the model', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const oregon = await directory.search({ state: 'Oregon', limit: 8 });
  assert.deepEqual(oregon.rows.map((row) => row.rating?.text), ['4.7 out of 5, 3 published reviews', 'No reviews yet', undefined]);
  assert.deepEqual(fake.ratingCalls, [3], 'one request for the rows shown, never the whole directory');
  const view = renderForModel(oregon, new CardRegistry());
  assert.match(view, /"published_review_summary_shown_on_card":"4\.7 out of 5, 3 published reviews"/);
  assert.equal(view.match(/published_review_summary_shown_on_card/g)?.length, 2, 'a row without a summary carries no review field');
  // The page is not showing ratings (launch flag off): none is read and none is shown.
  fake.shown = false;
  fake.ratingCalls.length = 0;
  const hiddenRatings = await directory.search({ state: 'Oregon', limit: 8 });
  assert.ok(hiddenRatings.rows.every((row) => row.rating === undefined));
  assert.deepEqual(fake.ratingCalls, []);
  // The summary read fails: results are still returned, with no rating.
  fake.shown = true;
  fake.failRatings = true;
  const failed = await directory.search({ state: 'Oregon', limit: 8 });
  assert.equal(failed.rows.length, 3);
  assert.ok(failed.rows.every((row) => row.rating === undefined));
  // The output guard: prose cannot state or characterise a rating; the card is the only place for it.
  const known = (): boolean => true;
  for (const [said, kept] of [
    ['Dana Rivers [L1] is rated 4.7 out of 5 from 3 reviews.', 'Dana Rivers [L1] is rated [see the card] from 3 reviews.'],
    ['A 5-star guide, 4.9/5 on average.', 'A [see the card] guide, [see the card] on average.'],
    ['She is highly rated and has great reviews.', 'She is [see the card] and has [see the card].'],
    ['Top-rated, five star service, well reviewed.', '[see the card], [see the card] service, [see the card].'],
  ] as const) assert.equal(scrub(said, known), kept);
  assert.equal(scrub('Its card shows a published review summary. Leaves from Westport at 5 in the morning.', known), 'Its card shows a published review summary. Leaves from Westport at 5 in the morning.');
  assert.match(SYSTEM_PROMPT, /Do not repeat the figures, do not compare guides by them/);
  assert.match(SYSTEM_PROMPT, /never state a rating, a review count or what reviewers said for a row that does not carry the field/);
});

// ---------- tools ----------

test('tools: the four tools, strict schemas, validated arguments, values the directory does not have are refused', async () => {
  assert.deepEqual(TOOL_DEFS.map((tool) => tool.name), ['search_listings', 'search_directory', 'search_scope', 'get_guide', 'site_info', 'search_reviews', 'get_conditions', 'guide_facts', 'list_coverage']);
  for (const tool of TOOL_DEFS) {
    assert.equal(tool.parameters.additionalProperties, false);
    assert.deepEqual([...tool.parameters.required].sort(), Object.keys(tool.parameters.properties).sort());
    assert.doesNotMatch(tool.description, /\b20\d\d\b|\d,\d{3}/, 'no dates or counts in the cached tool text');
  }
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const context = { catalog, directory, registry: new CardRegistry() };
  const base = { text: null, state: null, species: null, water: null, port: null, method: null, area: null, month: null, first_timers: null, more: null, limit: null };
  const call = (input: Record<string, unknown>) => executeTool({ id: 'x', name: 'search_directory', input: { ...base, ...input } }, context);
  const ok = await call({ species: 'king salmon', port: 'westport' });
  assert.equal(ok.isError, false);
  assert.deepEqual(ok.result?.applied, { port: 'Westport', species: 'Salmon' }, 'the angler\'s word becomes the directory\'s label; the page canonicalises the port');
  assert.deepEqual(names(ok.result ?? { rows: [] }), ['Lee Harbor', 'Westport Example Sportfishing']);
  for (const bad of [{ state: 'Florida' }, { state: 7 }, { month: 13 }, { month: 2.5 }, { month: 'March' }, { first_timers: 'yes' }, { limit: 'many' }, { text: 12 }]) assert.equal((await call(bad)).isError, true, JSON.stringify(bad));
  // Unknown filter values and parameters are refused, never searched without them.
  const before = fake.runs.length;
  const unknown = await call({ water: 'Lake Nowhere', species: 'Steelhead' });
  assert.equal(unknown.result?.status, 'no_match');
  assert.match(unknown.result?.message ?? '', /The directory search has no water "Lake Nowhere"\. Nothing was searched\./);
  assert.deepEqual(unknown.result?.rows, []);
  assert.equal((await call({ more: 'email=x' })).result?.status, 'invalid');
  assert.equal((await call({ more: 'gear=a&gear=b' })).result?.status, 'invalid');
  assert.equal((await call({ more: 'gear=not-a-gear' })).result?.status, 'no_match');
  assert.equal(fake.runs.length, before + 2);
  assert.equal((await call({ more: 'gear=heated-boat', state: 'OR', limit: 2 })).result?.rows.length, 2);
  assert.deepEqual(fake.runs.at(-1), { gear: 'heated-boat', state: 'Oregon' });
  for (const key of Object.keys(fake.runs.at(-1) ?? {})) assert.ok((DIRECTORY_PARAMS as readonly string[]).includes(key));
  // Oregon through the national tool: told to use the directory tool, no rows invented.
  const viaNational = await executeTool({ id: 'n', name: 'search_listings', input: { state: 'Oregon', place: 'Deschutes', name: null, species: null, water_type: null, source_kind: null, location_kind: null, limit: 5 } }, context);
  assert.equal(viaNational.result?.status, 'directory_only');
  assert.match(viaNational.content, /search_directory/);
  // Coverage.
  const all = JSON.parse((await executeTool({ id: 'c', name: 'list_coverage', input: { state: null } }, context)).content) as Record<string, unknown>;
  assert.deepEqual(all.oregon_washington_directory, { guide_profiles: 5, by_state: ['Oregon (3)', 'Washington (2)'], charter_offerings_without_profile: 1, searched_with: 'search_directory' });
  assert.equal((all.regions as string[]).length, catalog.markets.length);
  const washington = JSON.parse((await executeTool({ id: 'c', name: 'list_coverage', input: { state: 'WA' } }, context)).content) as { message: string; filter_values: Record<string, string[]> };
  assert.match(washington.message, /2 Washington guide profiles of 5, plus 1 charter offerings/);
  assert.deepEqual(washington.filter_values.port, PORTS);
  assert.deepEqual(washington.filter_values.water, WATERS);
  assert.match((await executeTool({ id: 'c', name: 'list_coverage', input: { state: 'Florida' } }, context)).content, /"state":"Florida"/);
  assert.equal((await executeTool({ id: 'c', name: 'get_coverage', input: { state: null } }, context)).isError, true, 'the old tool name is gone');
});

// ---------- the model's knowledge of the search ----------

test('search capabilities: generated from the index and the adapter, capped, identical on every request, sent as the cached system prefix', async () => {
  const fake = fakeSite();
  const directory = new SiteDirectoryAdapter(fake.site);
  const text = buildCapabilities(catalog, await directory.coverage());
  assert.ok(text.length <= MAX_CAPABILITIES_CHARS, `${text.length} characters`);
  assert.equal(text, buildCapabilities(catalog, await directory.coverage()), 'deterministic');
  const total = catalog.markets.reduce((sum, market) => sum + market.cards, 0);
  assert.ok(text.includes(`${catalog.markets.length} state pages, ${total.toLocaleString('en-US')} listings`));
  for (const market of catalog.markets) assert.ok(text.includes(`${market.state} ${market.cards}`), market.state);
  assert.match(text, /5 guide profiles \(Oregon 3, Washington 2\) and 1 charter offerings/);
  assert.match(text, /species: Albacore tuna, Halibut, Salmon, Steelhead, Trout\./);
  assert.match(text, /water: Columbia River, Deschutes River, Pacific Ocean\./);
  assert.match(text, /port: Astoria, Westport\./);
  assert.match(text, /Only 4 profiles list any species or method and 3 any water/);
  assert.match(text, /What neither source has\nprices, availability or open dates, booking, phone numbers, email addresses/);
  assert.match(text, /published_review_summary_shown_on_card/);
  assert.doesNotMatch(text, /https?:|\b20\d\d\b/, 'no URL and no date');
  assertClean(text, 'capabilities');
  // Review summaries switched off in the deployment: the section says so.
  fake.shown = false;
  assert.match(buildCapabilities(catalog, await directory.coverage()), /not showing review summaries at the moment/);
  fake.shown = true;
  // A long vocabulary is shortened to fit; the prose is kept.
  const coverage = await directory.coverage();
  const long = buildCapabilities(catalog, { ...coverage, vocabulary: { ...coverage.vocabulary, waters: Array.from({ length: 900 }, (_, n) => `Example Water Number ${n}`), areas: Array.from({ length: 900 }, (_, n) => `Example Area ${n}`) } });
  assert.ok(long.length <= MAX_CAPABILITIES_CHARS);
  assert.match(long, /\(\+\d+ more: list_coverage\)/);
  assert.match(long, /What neither source has/);
  // The adapter is unreadable: the section says where the directory is and is not cached.
  const stub = buildCapabilities(catalog, await new StubDirectoryAdapter().coverage());
  assert.match(stub, /could not be read/);

  // What the provider is actually sent: the frozen rules, then the section; the same bytes on two requests.
  const systems: string[] = [];
  const retrieved: string[] = [];
  const mock = new MockProvider(catalog);
  const spy: Provider = {
    name: 'mock', model: 'mock-deterministic',
    start(request: StartRequest) { systems.push(request.system); retrieved.push(request.retrieved ?? ''); return mock.start(request); },
  };
  const h = harness(ASSISTANT, 'default', { directory, provider: spy });
  await h.ask('steelhead guide on the Deschutes');
  await h.ask('salmon charter Westport', { ip: '203.0.113.99' });
  assert.equal(systems.length, 2);
  assert.equal(systems[0], systems[1]);
  assert.equal(systems[0], composeSystemPrompt(await capabilitiesFor(catalog, directory), [OPERATOR_RULES, PILOT_OPERATOR_RULES].join('\n\n')));
  assert.ok(systems[0]?.startsWith(SYSTEM_PROMPT) && systems[0].endsWith(text + '\n\n' + OPERATOR_RULES + '\n\n' + PILOT_OPERATOR_RULES));
  // Per-turn input stays bounded: the pre-retrieved block of a merged search, and a full 8-row directory result.
  for (const block of retrieved) assert.ok(block.length < 4_000, `${block.length} characters pre-retrieved`);
  const eight = renderForModel(await directory.search({ limit: 8 }), new CardRegistry());
  assert.ok(eight.length < 6_000, `${eight.length} characters for a full directory result`);
});

// ---------- failure and the flag ----------

test('the directory cannot be read: Oregon questions point at /guides, other questions still get the national answer', async () => {
  const fake = fakeSite();
  fake.failRun = true;
  const directory = new SiteDirectoryAdapter(fake.site);
  const oregon = await harness(SEARCH_MODE, 'default', { directory }).ask('steelhead guide in Oregon');
  assert.equal(oregon.status, 200);
  assert.deepEqual(oregon.cards, []);
  assert.match(oregon.text, /could not be searched just now.*\/guides/);
  assert.deepEqual(oregon.links.map((link) => link.href), ['/guides']);
  const elsewhere = await harness(SEARCH_MODE, 'default', { directory }).ask('tarpon near Islamorada');
  assert.ok(elsewhere.cards.length > 0 && elsewhere.cards.every((card) => card.origin === 'market'));
  // No adapter wired in at all (the stub): the same.
  const stub = await harness(SEARCH_MODE).ask('steelhead guide in Oregon');
  assert.match(stub.text, /\/guides/);
  assert.deepEqual(stub.cards, []);
});

test('flag OFF: still a 404 with the directory wired in, and the directory is never touched', async () => {
  for (const env of [{}, { GUIDE_FINDER_ENABLED: 'false' }, { GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' }]) {
    const fake = fakeSite();
    const reply = await harness(env, 'default', { directory: new SiteDirectoryAdapter(fake.site) }).ask('steelhead guide on the Deschutes');
    assert.equal(reply.status, 404);
    assert.equal(reply.body, '');
    assert.deepEqual([fake.runs.length, fake.ratingCalls.length], [0, 0]);
  }
});

test('server only: no component imports the directory, and the live wiring is loaded lazily by the service', () => {
  const components = readdirSync(join(tree, 'components')).filter((file) => /\.tsx?$/.test(file));
  assert.ok(components.length >= 2);
  for (const file of components) {
    const text = readFileSync(join(tree, 'components', file), 'utf8');
    assert.doesNotMatch(text, /directory-live|directory-adapter|guide-finder\/(?:service|engine|search|tools|capabilities)/, file);
  }
  const service = readFileSync(join(tree, 'lib/guide-finder/service.ts'), 'utf8');
  assert.match(service, /import\('\.\/directory-live'\)/);
  assert.doesNotMatch(service, /^import .*directory-live/m, 'not a static import: nothing of the directory loads while the flag is off');
  const live = readFileSync(join(tree, 'lib/guide-finder/directory-live.ts'), 'utf8');
  // The live wiring calls the site's exported functions; it contains no query of its own.
  assert.doesNotMatch(live.replace(/^\s*\/\/.*$/gm, ''), /\.from\(|\.rpc\(|\.select\(|SERVICE_ROLE|SUPABASE_SECRET|fetch\(/);
  for (const name of ['directoryEntries', 'parseDirectoryState', 'filterDirectoryEntries', 'filterCharterOfferings', 'directoryRecoveryOptions', 'directoryUrl', 'fetchPublicGuideRatings', 'handleLaunch', 'canonicalProfileUrl']) assert.match(live, new RegExp(`\\b${name}\\b`), name);
});
