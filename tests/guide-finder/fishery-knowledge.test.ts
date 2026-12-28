// Fish and months by water, from agency pages (lib/guide-finder/fishery-knowledge.ts), behind GUIDE_FINDER_FISHERY. Runs with the
// other Guide Finder tests: compiled, offline, MockProvider, no key. Lookup tests use a small fixture, so new data cannot break them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../../lib/guide-finder/config';
import type { Env } from '../../lib/guide-finder/config';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { searchAnswer } from '../../lib/guide-finder/engine';
import { FISHERY_RULES, fisheryAnswer, fisheryEnabled, fisheryLinks, getFisheryIndex, matchFishery, monthIn, monthsText, renderFishery, type FisheryIndex } from '../../lib/guide-finder/fishery-knowledge';
import { createHandler } from '../../lib/guide-finder/handler';
import { getOperatorIndex, lookupOperatorFacts, mergeOverlay, type OperatorIndex } from '../../lib/guide-finder/operator-facts';
import type { Provider, StartRequest } from '../../lib/guide-finder/provider';
import { MockProvider } from '../../lib/guide-finder/provider-mock';
import { Limiter, MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import { getCatalog } from '../../lib/guide-finder/search';
import { askSearch, searchPage } from '../../lib/guide-finder/service';
import { ASSISTANT, SEARCH_MODE, readReply } from './helpers';

const catalog = getCatalog();
const bits = (...months: number[]): number => months.reduce((sum, month) => sum | (1 << (month - 1)), 0);
const data: FisheryIndex = {
  states: { LA: 'Louisiana', NY: 'New York', NJ: 'New Jersey', FL: 'Florida' },
  urls: ['https://agency.test/calcasieu', 'https://agency.test/rules', 'https://agency.test/delaware', 'https://agency.test/ny-rules', 'https://agency.test/pier'],
  orgs: ['Louisiana Department of Wildlife and Fisheries', 'New Jersey Fish and Wildlife', 'Parish Tourism Office'],
  regs: { LA: 1, NY: 3 },
  waters: [
    { n: 'Calcasieu Lake', s: 'LA', t: 'bay', r: 'Lake Charles and Calcasieu Lake', near: ['Lake Charles'], reg: 1, src: [0, 0], needsState: ['big lake'],
      f: [['flounder', 0, 0, 0, 0, { seasons: 'late summer and early fall' }], ['redfish', 0, 0, 4, 2], ['speckled-trout', bits(3, 4, 5, 10), bits(4, 5), 0, 0, { scope: 'coastal Louisiana' }]] },
    { n: 'Delaware River', s: 'NY', t: 'river', src: [2, 1], f: [['shad', bits(4, 5), 0, 2, 1]] },
    { n: 'Delaware River', s: 'NJ', t: 'river', src: [2, 1], f: [['shad', bits(3, 4), 0, 2, 1]] },
    { n: 'Quiet Bayou', s: 'LA', t: 'river', src: [4, 2], f: [['crappie', 0, 0, 4, 2], ['catfish', 0, 0, 4, 2]] },
  ],
  index: { 'calcasieu lake': [0], 'big lake': [0], 'delaware river': [1, 2], 'quiet bayou': [3] },
  towns: { 'lake charles': [0] }, townsElsewhere: [],
  species: { flounder: 'flounder', redfish: 'redfish (red drum)', 'speckled-trout': 'speckled trout (spotted seatrout)', shad: 'shad', crappie: 'crappie', catfish: 'catfish' },
  speciesWords: { flounder: ['flounder'], redfish: ['redfish'], 'speckled trout': ['speckled-trout'], shad: ['shad'], crappie: ['crappie'], tarpon: ['tarpon'] }, speciesWordsByState: {},
};
const stateOf = (text: string): string | undefined => catalog.parseQuery(text).state;
const match = (question: string, page?: string) => matchFishery(question, data, stateOf, page);
const answer = (question: string, page?: string): string | undefined => fisheryAnswer(question, match(question, page), data);
const names = (question: string, page?: string): string[] => (match(question, page)?.waters ?? []).map((water) => `${water.n} ${water.s}`);

test('fishery: the water is found by name, alias, town, or state and fish', () => {
  assert.deepEqual(names('what can I catch around Calcasieu Lake in April?'), ['Calcasieu Lake LA']);
  assert.deepEqual(names('what is in Big Lake, Louisiana?'), ['Calcasieu Lake LA']);
  assert.deepEqual(names('what is in Big Lake, LA?'), ['Calcasieu Lake LA']);
  assert.equal(match('what can I catch near Lake Charles?')?.via, 'town');
  assert.deepEqual(names('where are there crappie in Louisiana?'), ['Quiet Bayou LA']);
  assert.equal(match('what can I catch?'), undefined);
  assert.equal(match('are there tarpon in Louisiana?'), undefined);
});

test('fishery: a state in the question decides, a shared name needs one, and a state word inside a water name is not a state', () => {
  assert.equal(match('what is in Big Lake?'), undefined, 'other states have a Big Lake');
  assert.equal(match('what is in Big Lake, Minnesota?'), undefined);
  assert.deepEqual(names('what is in Big Lake?', 'Louisiana'), ['Calcasieu Lake LA']);
  assert.deepEqual(names('when is the shad run on the Delaware River?'), ['Delaware River NY', 'Delaware River NJ']);
  assert.deepEqual(names('when is the shad run on the Delaware River in New Jersey?'), ['Delaware River NJ']);
  assert.deepEqual(names('when is the shad run on the Delaware River?', 'New York'), ['Delaware River NY']);
  assert.deepEqual(names('what is in Calcasieu Lake?', 'Oregon'), ['Calcasieu Lake LA'], 'the page never overrides a named water');
});

test('fishery: months read as ranges, and "may" is a month only as a date', () => {
  assert.equal(monthsText(bits(3, 4, 5, 10)), 'March to May and October');
  assert.equal(monthsText(bits(11, 12, 1, 2)), 'November to February');
  assert.equal(monthsText(4095), 'all year');
  assert.equal(monthIn('what can I catch in May?'), 5);
  assert.equal(monthIn('may I fish Cape May?'), undefined);
  assert.equal(monthIn('fishing in Sept'), 9);
});

test('fishery: every line names its agency; seasons are typical; the regulations page is linked', () => {
  const question = 'what can I catch around Calcasieu Lake in April?';
  const text = answer(question) ?? '';
  assert.match(text, /• Speckled trout \(spotted seatrout\): best April to May; present March to May and October \(stated for coastal Louisiana\)\. Source: Louisiana Department of Wildlife and Fisheries\./);
  for (const line of text.split('\n').filter((row) => row.startsWith('•'))) assert.match(line, / Source: [^.]+\.$/);
  assert.ok(text.indexOf('Speckled trout') < text.indexOf('Flounder'), 'the month asked about leads');
  assert.match(text, /typical seasons, not a legal opening/);
  assert.doesNotMatch(text, /https?:/);
  assert.deepEqual(fisheryLinks(match(question)!, data).at(0), { href: 'https://agency.test/rules', label: 'Current fishing regulations · Louisiana' });
});

test('fishery: season wording is quoted as the source gives it, never as months', () => {
  const question = 'when is flounder good on Calcasieu Lake?';
  assert.match(answer(question) ?? '', /• Flounder: season given as “late summer and early fall”\. Source: Louisiana/);
  const block = renderFishery(match(question)!, data);
  assert.match(block, /"season_wording":"late summer and early fall"/);
  assert.doesNotMatch(block, /best_months|months_present/);
});

test('fishery: a water with no months at all still reads as an answer', () => {
  assert.equal(answer('what fish are in Quiet Bayou?'), 'Quiet Bayou, Louisiana:\n• Crappie, catfish. Source: Parish Tourism Office.\nCheck the current regulations before you go.');
  assert.match(answer('what fish are in Quiet Bayou in June?') ?? '', /none for June in particular/);
  assert.match(answer('when is crappie good on Quiet Bayou?') ?? '', /give no season/);
});

test('fishery: open seasons and limits are never answered, only sent to the regulations', () => {
  for (const question of ['is redfish season open on Calcasieu Lake?', 'how many redfish can I keep in Louisiana?', 'what is the size limit for flounder in Louisiana?']) {
    const text = answer(question) ?? '';
    assert.match(text, /does not publish whether a season is open/, question);
    assert.doesNotMatch(text, /•/, question);
    assert.deepEqual(fisheryLinks(match(question)!, data).map((link) => link.href), ['https://agency.test/rules'], question);
  }
});

test('fishery: a request for a guide, or a fish the pages do not mention, is left to the listing search', () => {
  for (const question of ['redfish guides on Calcasieu Lake in April', 'who runs trips on Big Lake, Louisiana?', 'Calcasieu Lake', 'are there tarpon in Calcasieu Lake?']) assert.equal(answer(question), undefined, question);
});

test('fishery: search mode answers from the index and shows no card without a listing search that names the water', async () => {
  const result = await searchAnswer(catalog, new StubDirectoryAdapter(), 'what can I catch around Calcasieu Lake in April?', undefined, undefined, { fishery: data });
  assert.match(result.text, /Calcasieu Lake, Louisiana:/);
  assert.deepEqual(result.cards, []);
  assert.ok(result.links.some((link) => link.label === 'Current fishing regulations · Louisiana'));
});

function assistant(fishery: FisheryIndex | undefined, seen: StartRequest[]) {
  const config = readConfig(ASSISTANT);
  const mock = new MockProvider(catalog, 'default');
  const provider: Provider = { name: mock.name, model: mock.model, start: (request) => { seen.push(request); return mock.start(request); } };
  return createHandler({
    config: () => config, catalog, directory: new StubDirectoryAdapter(), limiter: (settings) => new Limiter(new MemoryCounterStore(), settings), provider: () => provider, log: () => {},
    ...(fishery ? { fishery: () => fishery } : {}),
  });
}
const post = (question: string, history: unknown[] = []) => new Request('https://rateyourguide.test/api/guide-finder', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ question, history }),
});

test('fishery: the assistant gets the block and the rules, without URLs, and the site adds the links', async () => {
  const seen: StartRequest[] = [];
  const reply = await readReply(await assistant(data, seen)(post('redfish guides on Calcasieu Lake')));
  assert.equal(reply.mode, 'assistant');
  assert.ok(seen[0]?.system.includes(FISHERY_RULES));
  assert.match(seen[0]?.blocks?.fishery ?? '', /"water":"Calcasieu Lake"/);
  assert.doesNotMatch(seen[0]?.blocks?.fishery ?? '', /https?:/);
  assert.ok(reply.links.some((link) => link.href === 'https://agency.test/rules'));
  await readReply(await assistant(data, seen)(post('and what about flounder?', [{ role: 'user', text: 'what is in Calcasieu Lake, Louisiana?' }, { role: 'assistant', text: 'Speckled trout.' }])));
  assert.match(seen[1]?.blocks?.fishery ?? '', /flounder/, 'a follow-up keeps the place');
  for (const rule of [/Name the agency/, /not a legal opening/, /current regulations/, /Do not say or imply that a listed guide fishes that water/, /never turn it into months/]) assert.match(FISHERY_RULES, rule);
});

test('fishery: flag off changes nothing: no block, no rules, the same index, the same answers', async () => {
  for (const env of [{}, { GUIDE_FINDER_FISHERY: '' }, { GUIDE_FINDER_FISHERY: 'false' }] as Env[]) assert.equal(fisheryEnabled(env), false);
  const seen: StartRequest[] = [];
  await readReply(await assistant(undefined, seen)(post('redfish guides on Calcasieu Lake')));
  assert.doesNotMatch(seen[0]?.system ?? '', /fishery_knowledge/);
  assert.equal(seen[0]?.blocks?.fishery, undefined);
  assert.equal(getOperatorIndex({}), require('../../lib/guide-finder/operator-index.json'));
  const off = await searchPage('what fish are in Lake Norman?', new Headers(), () => SEARCH_MODE, new MemoryCounterStore());
  assert.ok(off.status === 'ok' && !off.result.links.some((link) => /regulations/.test(link.label)));
});

test('fishery: flag on, the shipped index answers on its own page and on another state’s page', async () => {
  const shipped = getFisheryIndex();
  const row = shipped.waters.find((water) => water.f.length > 0 && !water.needsState && shipped.index[water.n.toLowerCase()]?.length === 1 && / (?:Lake|Bay|Sound|River)$/.test(water.n));
  if (!row) return; // an index with no data yet is valid
  const env = (): Env => ({ ...SEARCH_MODE, GUIDE_FINDER_FISHERY: 'true' });
  const page = await searchPage(`what fish are in ${row.n}?`, new Headers(), env, new MemoryCounterStore());
  assert.ok(page.status === 'ok' && page.result.text.startsWith(`${row.n}, ${shipped.states[row.s]}:`), row.n);
  const elsewhere = await askSearch(`what fish are in ${row.n}?`, 'Alabama', new Headers(), env, new MemoryCounterStore());
  assert.ok(elsewhere.status === 'ok' && elsewhere.result.text.startsWith(`${row.n}, `), row.n);
});

test('fishery: the shipped index is well formed', () => {
  const shipped = getFisheryIndex();
  for (const water of shipped.waters) {
    assert.ok(shipped.states[water.s], water.n);
    for (const [fish, present, best, url, org] of water.f) {
      assert.ok(shipped.species[fish] && present >= 0 && present <= 4095 && best >= 0 && best <= 4095, `${water.n} ${fish}`);
      assert.ok(shipped.urls[url]?.startsWith('https://') && shipped.orgs[org], `${water.n} ${fish}`);
    }
  }
  for (const ids of [...Object.values(shipped.index), ...Object.values(shipped.towns)]) for (const id of ids) assert.ok(shipped.waters[id]);
});

test('operator overlay: adds listings, facts and words, keeps existing evidence, and leaves the base untouched', () => {
  const base: OperatorIndex = { guide: [{ id: 'a', name: 'A', state: 'Louisiana', path: '/louisiana/a', place: 'Venice', summary: 's', e: { 'species:tarpon': [0, 1] } }], urls: ['https://a.test/'], index: { 'species:tarpon': [0] }, words: { tarpon: ['species:tarpon'] }, placeNames: [] };
  const before = JSON.stringify(base);
  const merged = mergeOverlay(base, {
    guides: [{ id: 'b', name: 'B', state: 'Louisiana', path: '/louisiana/b', place: 'Houma' }], urls: ['https://a.test/trips', 'https://b.test/'],
    facts: { a: { 'species:tarpon': [0, 9], 'water:LA:quiet-bayou': [0, 9] }, b: { 'species:tarpon': [1, 9] }, gone: { 'species:tarpon': [1, 9] } }, words: { 'quiet bayou': ['water:LA:quiet-bayou'] },
  });
  assert.equal(JSON.stringify(base), before);
  assert.deepEqual(merged.guide[0]!.e, { 'species:tarpon': [0, 1], 'water:LA:quiet-bayou': [1, 9] });
  assert.deepEqual(merged.index['species:tarpon'], [0, 1]);
  assert.deepEqual(lookupOperatorFacts('tarpon at Quiet Bayou', 'Louisiana', undefined, merged).hits.map((hit) => [hit.guide.id, hit.facts.map((fact) => fact.url)]), [['a', ['https://a.test/', 'https://a.test/trips']]]);
});
