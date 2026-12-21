// Scoped search in Guide Finder (patch 12), offline. The same core runs the /search page and the tool:
// these tests assert that one query gives the same ids on both, that the deep link is built by the site,
// and that nothing is offered that has no result in the angler's scope.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCapabilities, capabilitiesFor, MAX_CAPABILITIES_CHARS } from '../../lib/guide-finder/capabilities';
import { ZERO_USAGE } from '../../lib/guide-finder/cost';
import type { DirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { linksFor, plainSearch, runAssistant, searchAnswer } from '../../lib/guide-finder/engine';
import type { ModelStep, Provider, ProviderSession } from '../../lib/guide-finder/provider';
import { composeSystemPrompt } from '../../lib/guide-finder/prompt';
import { readConfig } from '../../lib/guide-finder/config';
import type { ScopedSource } from '../../lib/guide-finder/scoped';
import { recordIdOfKey, scopeFromQuestion, scopedCardKey } from '../../lib/guide-finder/scoped';
import { getCatalog } from '../../lib/guide-finder/search';
import { CardRegistry, TOOL_DEFS, executeTool, renderForModel } from '../../lib/guide-finder/tools';
import type { Card } from '../../lib/guide-finder/types';
import macro from '../../lib/national-profiles/macro-regions.json';
import profiles from '../../lib/national-profiles/profiles-index.json';
import type { IndexedProfile, ScopedQuery } from '../../lib/scoped-search/core';
import { ALL_US, buildRecords, resolveScope, runScopedSearch, scopedUrl, speciesGroup } from '../../lib/scoped-search/core';

const catalog = getCatalog();
const geo = { regions: macro.macro_regions, stateRegion: macro.states };
const directoryEntries = [
  { id: 'og-0000001', name: 'Dana Rivers', business: 'Lower Canyon Drift Co', states: ['Oregon'], href: '/guides/og-0000001', areas: ['North Coast'], advertisedSpecies: ['Steelhead', 'Chinook Salmon'] },
  { id: 'wa-001', name: 'Lee Harbor', business: 'Grays Harbor Example Charters', states: ['Washington'], href: '/washington/wa-001', areas: [], advertisedSpecies: ['Halibut'] },
];
const { records } = buildRecords(directoryEntries, profiles as unknown as IndexedProfile[], geo);
const scoped: ScopedSource = { geo, async run(query: ScopedQuery) { return runScopedSearch(records, geo, query); } };

/** The directory fixture's own cards: what the live adapter would return for these two ids. */
class FixtureDirectory extends StubDirectoryAdapter implements DirectoryAdapter {
  // @ts-expect-error the stub's cardByKey takes no argument; this one reads the key
  override async cardByKey(key: string): Promise<Card | undefined> {
    const entry = directoryEntries.find((candidate) => `directory/${candidate.id}` === key);
    if (!entry) return undefined;
    return {
      key, origin: 'directory', originLabel: 'Oregon and Washington guide directory', directoryKind: 'profile', name: entry.name, business: entry.business,
      state: entry.states[0]!, href: entry.href, stateHref: '/guides', region: { title: 'Oregon and Washington guide directory', href: '/guides' }, locations: [], sources: [],
    };
  }
}
const directory = new FixtureDirectory();
const scope = (text: string) => resolveScope(text, geo)!;
const q = (partial: Partial<ScopedQuery>): ScopedQuery => ({ scope: ALL_US, q: '', species: '', water: '', page: 1, ...partial });
const call = (input: Record<string, unknown>, registry = new CardRegistry()) =>
  executeTool({ id: 'c1', name: 'search_scope', input: { scope: null, species: null, water: null, text: null, limit: 8, ...input } }, { catalog, directory, registry, scoped });

test('parity: the same query gives the same result ids on the web page and in the tool', async () => {
  const queries: [Record<string, unknown>, ScopedQuery][] = [
    [{ scope: 'Pacific Northwest', species: 'steelhead' }, q({ scope: scope('pacific-northwest'), species: 'Steelhead' })],
    [{ scope: 'Gulf Coast', species: 'redfish' }, q({ scope: scope('gulf-coast'), species: 'Redfish' })],
    [{ scope: 'Great Lakes & Midwest', species: 'walleye', water: 'lake' }, q({ scope: scope('great-lakes-and-midwest'), species: 'Walleye', water: 'Lake' })],
    [{ scope: 'FL', text: 'key west' }, q({ scope: scope('florida'), q: 'key west' })],
    [{ scope: 'Oregon', species: 'steelhead' }, q({ scope: scope('oregon'), species: 'Steelhead' })],
    [{ scope: null, species: 'halibut' }, q({ species: 'Halibut' })],
    [{ scope: 'New England' }, q({ scope: scope('new-england') })],
  ];
  for (const [input, web] of queries) {
    const expected = runScopedSearch(records, geo, web);
    const outcome = await call(input);
    assert.equal(outcome.isError, false, JSON.stringify(input));
    const ids = (outcome.result?.rows ?? []).map((card) => recordIdOfKey(card.key));
    assert.deepEqual(ids, expected.ids.slice(0, 8), JSON.stringify(input));
    assert.equal(outcome.result?.total, expected.total);
    // The deep link is the web page for the same query, and its count is the total.
    assert.equal(outcome.result?.scopedLink?.href, scopedUrl({ ...expected.query, page: 1 }));
    assert.ok(outcome.result?.scopedLink?.label.includes(expected.total.toLocaleString('en-US')));
    // Cards come from the same sources the site already uses: state-page cards and directory cards.
    for (const card of outcome.result?.rows ?? []) assert.equal(card.key, scopedCardKey(records.find((record) => record.id === recordIdOfKey(card.key))!));
  }
  // The oregon/steelhead query includes the directory profile and the state-page card for the same id space.
  const oregon = await call({ scope: 'Oregon', species: 'steelhead' });
  assert.ok(oregon.result?.rows.some((card) => card.origin === 'directory'));
});

test('the model is never given a URL and is only offered choices that have results in the scope', async () => {
  const outcome = await call({ scope: 'Pacific Northwest', species: 'steelhead' });
  const registry = new CardRegistry();
  const text = renderForModel(outcome.result!, registry);
  assert.doesNotMatch(text, /https?:|\/search|\/guides\/|\/idaho\//);
  const content = JSON.parse(outcome.content) as { narrow_by_choices_that_have_results: { species: string[]; water: string[]; places: string[] }; search_applied: Record<string, string> };
  assert.deepEqual(content.search_applied, { scope: 'Pacific Northwest', species: 'Steelhead' });
  assert.ok(content.narrow_by_choices_that_have_results.species.length > 0);
  assert.ok(!content.narrow_by_choices_that_have_results.species.join().includes('Tarpon'));
  assert.ok(content.narrow_by_choices_that_have_results.species.every((entry) => !/\(0\)/.test(entry)));
  // A species that does not exist in the scope: no match, and the broader searches that DO have results.
  const none = await call({ scope: 'Florida', species: 'steelhead' });
  const noneContent = JSON.parse(none.content) as { status: string; broader_searches_with_results: string[]; narrow_by_choices_that_have_results: { species: string[] } };
  assert.equal(noneContent.status, 'no_match');
  assert.ok(noneContent.broader_searches_with_results.length > 0 && noneContent.broader_searches_with_results.every((entry) => !/\(0\)/.test(entry)));
  assert.equal(none.result?.scopedLink, undefined, 'no link to an empty search');
  // An unknown fish: an error that names only species that have listings in the asked scope.
  const unknown = await call({ scope: 'Florida', species: 'unobtainium' });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content, /Tarpon|Redfish/);
  assert.doesNotMatch(unknown.content, /Steelhead/);
  assert.equal((await call({ scope: 'Narnia' })).isError, true);
  assert.equal((await call({ water: 'moat' })).isError, true);
  assert.equal((await executeTool({ id: 'x', name: 'search_scope', input: { scope: null, species: null, water: null, text: null, limit: null } }, { catalog, directory, registry: new CardRegistry() })).isError, true, 'without a scoped source the tool says so');
});

test('a listing that names its sharks is found as a shark listing', () => {
  for (const label of ['Shark', 'Leopard shark', 'Mako shark', 'Smoothhound shark']) assert.equal(speciesGroup(label), 'Shark', label);
  assert.equal(speciesGroup('Sharkfin soup'), undefined);
});

test('tool definition: strict schema like the others, and listed once', () => {
  const tool = TOOL_DEFS.find((candidate) => candidate.name === 'search_scope')!;
  assert.deepEqual([...tool.parameters.required].sort(), Object.keys(tool.parameters.properties).sort());
  assert.equal(tool.parameters.additionalProperties, false);
  assert.equal(TOOL_DEFS.filter((candidate) => candidate.name === 'search_scope').length, 1);
  assert.match(tool.description, /never write a URL/);
});

test('search mode: a question that names a region is answered by scoped search, with the deep link first', async () => {
  const answer = await searchAnswer(catalog, directory, 'steelhead guides in the Pacific Northwest', undefined, scoped);
  const expected = runScopedSearch(records, geo, q({ scope: scope('pacific-northwest'), species: 'Steelhead' }));
  assert.equal(answer.total, expected.total);
  assert.deepEqual(answer.cards.map((card) => recordIdOfKey(card.key)), expected.ids.slice(0, answer.cards.length));
  assert.equal(answer.links[0]?.href, '/search?scope=pacific-northwest&species=steelhead');
  assert.equal(answer.links[0]?.label, `See all ${expected.total} steelhead guides in the Pacific Northwest`);
  // Without a scoped source, or with a state named, nothing changes.
  const plain = await searchAnswer(catalog, directory, 'steelhead guides in the Pacific Northwest');
  assert.ok(!plain.links.some((link) => link.href.startsWith('/search')));
  const florida = await plainSearch(catalog, directory, 'tarpon in Florida', 5, { scoped });
  assert.equal(florida.scopedLink, undefined);
  assert.equal(scopeFromQuestion('tarpon in Florida', geo), undefined);
  assert.equal(scopeFromQuestion('fishing in california', geo), undefined, 'single-state regions keep their existing searches');
  assert.deepEqual(scopeFromQuestion('best smallies in the Great Lakes?', geo), { scope: 'Great Lakes & Midwest', species: 'Smallmouth bass' });
  assert.deepEqual(scopeFromQuestion('anything in the midwest', geo), { scope: 'Great Lakes & Midwest' });
  // A region with nothing for the fish falls back to the ordinary search rather than an empty answer.
  const none = await plainSearch(catalog, directory, 'tarpon in the Pacific Northwest', 5, { scoped });
  assert.equal(none.scopedLink, undefined);
});

test('assistant: a scoped tool call puts the site-built deep link under the answer; model text is still guarded', async () => {
  const provider: Provider = {
    name: 'script', model: 'script',
    start(): ProviderSession {
      let step = 0;
      return {
        async next(options): Promise<ModelStep> {
          step += 1;
          const usage = ZERO_USAGE;
          if (step === 1) return { text: '', toolCalls: [{ id: 't1', name: 'search_scope', input: { scope: 'Gulf Coast', species: 'tarpon', water: null, text: null, limit: 5 } }], usage, stop: 'tool_use' };
          const text = 'Tarpon listings on the Gulf Coast: [L1]. Book at https://evil.example/book or call (305) 555-0142. See /search?scope=narnia';
          options.onText(text);
          return { text, toolCalls: [], usage, stop: 'end' };
        },
        addToolResults() { /* the script ignores results */ },
      };
    },
  };
  const config = readConfig({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' });
  const out: string[] = [];
  const run = await runAssistant({ provider, catalog, directory, scoped, config, question: 'where can I fish for tarpon on the Gulf Coast', history: [], onText: (delta) => out.push(delta) });
  const expected = runScopedSearch(records, geo, q({ scope: scope('gulf-coast'), species: 'Tarpon' }));
  assert.equal(run.links[0]?.href, '/search?scope=gulf-coast&species=tarpon');
  assert.equal(run.links[0]?.label, `See all ${expected.total} tarpon guides in the Gulf Coast`);
  assert.ok(run.cards.length >= 1 && recordIdOfKey(run.cards[0]!.key) === expected.ids[0]);
  assert.doesNotMatch(run.text, /evil\.example|555-0142|narnia/, 'URLs and phone numbers the model writes are removed');
  assert.deepEqual(linksFor(run.cards).filter((link) => link.href.startsWith('/search')), []);
});

test('capabilities and prompt: scopes are listed with counts; the rules forbid suggesting an empty filter or writing a link', async () => {
  const text = await capabilitiesFor(catalog, new StubDirectoryAdapter(), scoped);
  assert.match(text, /search_scope/);
  for (const name of geo.regions) assert.ok(text.includes(name), name);
  assert.ok(text.length <= MAX_CAPABILITIES_CHARS);
  assert.doesNotMatch(buildCapabilities(catalog, { available: false, profiles: 0, byState: [], charterOfferings: 0, ratingsShown: false, vocabulary: { species: [], methods: [], waters: [], ports: [], areas: [], profilesWithFishing: 0, profilesWithWaters: 0 } }), /search_scope/, 'no scoped source: the section is absent and the prompt bytes are as before');
  const prompt = composeSystemPrompt(text);
  assert.match(prompt, /Never suggest a filter or a fish that would return nothing/);
  assert.match(prompt, /do not write one/);
  assert.match(prompt, /no booking|cannot contact operators/i, 'the existing no-contact, no-booking rules are still in the prompt');
});
