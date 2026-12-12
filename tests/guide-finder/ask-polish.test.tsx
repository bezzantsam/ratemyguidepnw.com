// Patch 56: ask-anything polish. (a) the answer line on /search is one plain line, with no directory wording, and a browse link only
// when nothing at all was found; (b) a question naming a town or water is answered in that town's state, not its whole region;
// (c) conditions in Guide Finder: search-mode conditions answers and the get_conditions tool, from recorded agency answers only
// (tests/fixtures/conditions, patch 55). No network: the platform fetch throws for the whole file. Synthetic review text only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import AskAnswer from '../../components/AskAnswer';
import { QUOTES_FOOTNOTE } from '../../components/ReviewQuotes';
import { asksConditions, isQuestionLike } from '../../lib/ask-anything/detect';
import { placeStateOf } from '../../lib/ask-anything/place-state';
import { askFallbackQuery } from '../../lib/ask-anything/results';
import { getConditionsForPlace } from '../../lib/conditions';
import type { PlaceConditions } from '../../lib/conditions';
import { conditionsQuestion, conditionsGroups, findConditionsPlace } from '../../lib/conditions/ask';
import type { FetchLike } from '../../lib/conditions/http';
import { ZERO_USAGE } from '../../lib/guide-finder/cost';
import { readConfig } from '../../lib/guide-finder/config';
import type { ConditionsLookup } from '../../lib/guide-finder/conditions';
import { CONDITIONS_RULES, placeFromArgument } from '../../lib/guide-finder/conditions';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { runAssistant, searchAnswer } from '../../lib/guide-finder/engine';
import type { ModelStep, Provider, ProviderSession, StartRequest } from '../../lib/guide-finder/provider';
import type { ReviewHit, ReviewQuery, ReviewSource } from '../../lib/guide-finder/reviews';
import { askLine, reviewStates } from '../../lib/guide-finder/reviews';
import type { ScopedSource } from '../../lib/guide-finder/scoped';
import { getCatalog } from '../../lib/guide-finder/search';
import { CardRegistry, TOOL_DEFS, executeTool } from '../../lib/guide-finder/tools';
import type { Card } from '../../lib/guide-finder/types';
import { ALL_US } from '../../lib/scoped-search/core';
import { interpretPhrase } from '../../lib/scoped-search/phrase';
import { scopeGeo, scopedRecords, searchScoped } from '../../lib/scoped-search/live';

const tree = process.env.GF_TREE ?? process.cwd();
const catalog = getCatalog();
const directory = new StubDirectoryAdapter();
/** The stub directory, with a card for every directory profile /search finds (the live adapter builds these from Supabase). */
class CardDirectory extends StubDirectoryAdapter {
  override async cardByKey(...args: string[]): Promise<Card | undefined> {
    const key = args[0] ?? '';
    const id = key.slice(key.lastIndexOf('/') + 1);
    const record = scopedRecords().find((candidate) => candidate.source === 'directory' && candidate.id === id);
    return record ? { key, origin: 'directory', originLabel: 'Directory profile', name: record.name, state: record.state, href: record.href, stateHref: '/guides', region: { title: record.state, href: '/guides' }, locations: [], sources: [] } : undefined;
  }
}
const withCards = new CardDirectory();
const scoped: ScopedSource = { geo: scopeGeo, async run(query) { return searchScoped(query); }, async interpret(text) { return interpretPhrase(text, scopedRecords(), scopeGeo); } };

let platformCalls = 0;
globalThis.fetch = (async () => { platformCalls += 1; throw new Error('network is not allowed in tests'); }) as typeof fetch;

// ---------- (a) the answer line ----------

const ROWS: ReviewHit[] = [
  { reviewId: 'dddddddd-0000-4000-8000-000000000001', guideName: 'Test River Guide', state: 'Oregon', profileHref: '/guides/og-0000785', reviewHref: '/guides/og-0000785#review-dddddddd-0000-4000-8000-000000000001', rating: 5, body: 'Very patient with first-timers and kind to my dad.' },
  { reviewId: 'dddddddd-0000-4000-8000-000000000002', guideName: 'Other Oregon Guide', state: 'Oregon', profileHref: '/guides/og-0000050', reviewHref: '/guides/og-0000050#review-dddddddd-0000-4000-8000-000000000002', rating: 5, body: 'He was patient all day even when the bite was slow.' },
  { reviewId: 'dddddddd-0000-4000-8000-000000000003', guideName: 'Washington Guide', state: 'Washington', profileHref: '/guides/og-0000051', reviewHref: '/guides/og-0000051#review-dddddddd-0000-4000-8000-000000000003', rating: 4, body: 'Patient teacher on the Skagit.' },
];
class FakeReviews implements ReviewSource {
  calls: ReviewQuery[] = [];
  async search(query: ReviewQuery): Promise<ReviewHit[]> {
    this.calls.push(query);
    return ROWS.filter((row) => (!query.states || query.states.includes(row.state!)) && query.terms.some((term) => row.body.toLowerCase().includes(term.toLowerCase().replace(/s$/, '')))).slice(0, query.limit);
  }
}
const OREGON = { path: '/oregon', state: 'Oregon' };
const JARGON = /directory|search text|Clear search|Few profiles|matches? search|listing matches|state "|passages? about/i;

test('(a) quotes found: one plain line, the quotes, and the footnote; no directory no-match, clear-search or species sentences', async () => {
  const answer = await searchAnswer(catalog, directory, 'patient guide for first-timers', undefined, undefined, { reviews: new FakeReviews(), context: OREGON, announceNoQuotes: true });
  assert.equal(answer.quotes!.length, 2);
  assert.equal(answer.text, '2 Oregon guides whose reviewers mention patient or first-timers:');
  assert.doesNotMatch(answer.text, JARGON);
  assert.equal(answer.browse, undefined);
  const html = renderToStaticMarkup(<AskAnswer result={answer} assistant={false} path="/oregon" />);
  assert.match(html, /2 Oregon guides whose reviewers mention patient or first-timers:/);
  assert.ok(html.includes(QUOTES_FOOTNOTE), 'the "Quotes are the exact words…" footnote stays');
  assert.doesNotMatch(html, /Browse all/);
  // One quote: singular wording.
  const one = askLine({ quotes: [{ ...answer.quotes![0]!, matched: ['kids'] }], cards: [], terms: ['kids'], states: ['Oregon'], declined: false }, 0);
  assert.equal(one.text, '1 Oregon guide whose reviewer mentions kids:');
  // Several states / the whole country.
  const two = askLine({ quotes: answer.quotes!.map((quote) => ({ ...quote, matched: ['patient'] })), cards: [], terms: ['patient'], states: ['Oregon', 'Washington'], declined: false }, 0);
  assert.equal(two.text, '2 guides in Oregon and Washington whose reviewers mention patient:');
  const all = askLine({ quotes: answer.quotes!.map((quote) => ({ ...quote, matched: ['patient'] })), cards: [], terms: ['patient'], declined: false }, 0);
  assert.equal(all.text, '2 guides across the US whose reviewers mention patient:');
  // The Guide Finder panel (no ask line) keeps its own wording.
  const panel = await searchAnswer(catalog, directory, 'patient guide for first-timers', undefined, undefined, { reviews: new FakeReviews(), context: OREGON });
  assert.match(panel.text, /^Published angler reviews in Oregon that mention/);
});

test('(a) nothing at all: a helpful line and a link to browse the state; listings but no quotes: a short honest line, no link', async () => {
  const nothing = await searchAnswer(catalog, directory, 'who has a wheelchair ramp', undefined, undefined, { reviews: new FakeReviews(), context: OREGON, announceNoQuotes: true });
  assert.equal(nothing.text, 'Nothing in Oregon reviews or listings matches wheelchair or ramp yet.');
  assert.deepEqual(nothing.browse, { href: '/oregon', label: 'Browse all Oregon guides' });
  const html = renderToStaticMarkup(<AskAnswer result={nothing} assistant={false} path="/oregon" />);
  assert.match(html, /<a href="\/oregon">Browse all Oregon guides<\/a>/);
  assert.doesNotMatch(html, JARGON);
  assert.ok(!html.includes(QUOTES_FOOTNOTE), 'no quotes, no footnote');

  assert.deepEqual(askLine({ quotes: [], cards: [], terms: ['heated'], states: ['Oregon'], declined: false }, 4), { text: 'No Oregon review mentions heated yet. These guides match the rest of your question:' });
  assert.deepEqual(askLine(undefined, 0, ['North Carolina']), { text: 'No North Carolina guide matches that yet.', browse: { href: '/north-carolina', label: 'Browse all North Carolina guides' } });
  assert.deepEqual(askLine(undefined, 0).browse, { href: '/states', label: 'Browse guides by state' });
  // Reviews unreadable and listings found: nothing is claimed about reviews.
  const broken: ReviewSource = { async search() { throw new Error('down'); } };
  const down = await searchAnswer(catalog, directory, 'snapper charter in Florida', undefined, undefined, { reviews: broken, context: OREGON, announceNoQuotes: true });
  assert.ok(down.cards.length > 0);
  assert.equal(down.text, 'Guides that match your question:');
  // The state the question names is the one the line speaks of, not the page's.
  const elsewhere = await searchAnswer(catalog, directory, 'who has a wheelchair ramp in Florida', undefined, undefined, { reviews: new FakeReviews(), context: OREGON, announceNoQuotes: true });
  assert.equal(elsewhere.text, 'Nothing in Florida reviews or listings matches wheelchair or ramp yet.');
  assert.deepEqual(elsewhere.browse, { href: '/florida', label: 'Browse all Florida guides' });
});

// ---------- (b) a town's state ----------

test('(b) a town or water named in the question maps to its state; names found in several states decide nothing', () => {
  const records = scopedRecords();
  assert.equal(placeStateOf('patient guide near Tillamook', records), 'Oregon');
  assert.equal(placeStateOf('guide good with kids with a heated boat near Tillamook', records), 'Oregon');
  assert.equal(placeStateOf('who fishes the Wilson River with beginners', records), 'Oregon');
  assert.equal(placeStateOf('a patient guide out of Garibaldi', records), 'Oregon');
  assert.equal(placeStateOf('family friendly guide on the Kenai', records), 'Alaska');
  assert.equal(placeStateOf('good with kids on the Skagit', records), 'Washington');
  assert.equal(placeStateOf('who is patient with beginners', records), undefined, 'no place named');
  assert.equal(placeStateOf('kids on the Kenai or the Rogue', records), undefined, 'two states: left to the scope rules');
  // Listing towns: after a place word only, and never a fish or a person's name on its own.
  assert.equal(placeStateOf('a patient guide near Key West', records), 'Florida');
  assert.equal(placeStateOf('good with kids out of Homer', records), 'Alaska');
  assert.equal(placeStateOf('patient salmon guide for beginners', records), undefined, '"salmon" is a fish, not Salmon, Idaho');
  assert.equal(placeStateOf('is Austin patient with kids', records), undefined, 'a name with no place word');
  // A plain word that is also a town in several states (if any) never decides: every name used maps to one state only.
  for (const word of ['guide', 'patient', 'kids', 'boat', 'family', 'heated', 'river', 'lake', 'beginners', 'first timers', 'experienced', 'charter']) {
    assert.equal(placeStateOf(`a ${word} question`, records), undefined, word);
  }
});

test('(b) the review search and the guide cards follow the town\'s state, not the region (Oregon, not Oregon and Washington)', async () => {
  const rows: Card[] = [catalog.cardByKey('florida/captain-dave-perkins-fishing-charters')!];
  // Rows from two states and no page: before patch 56 the region; with the town's state, that state.
  assert.deepEqual(reviewStates('patient guide near Tillamook', catalog, undefined, [], ['Oregon']), ['Oregon']);
  assert.deepEqual(reviewStates('patient guide near Tillamook in Washington', catalog, undefined, rows, ['Oregon']), ['Washington'], 'a state the question names wins');
  const reviews = new FakeReviews();
  const answer = await searchAnswer(catalog, directory, 'patient guide near Tillamook', undefined, undefined, { reviews, context: { path: '/' }, announceNoQuotes: true, reviewFallbackStates: ['Oregon', 'Washington'], placeStates: ['Oregon'] });
  assert.deepEqual(reviews.calls.at(-1)!.states, ['Oregon']);
  assert.ok(answer.quotes!.every((quote) => quote.state === 'Oregon'));
  assert.match(answer.text, /^2 Oregon guides whose reviewers mention patient/);
  const records = scopedRecords();
  const read = interpretPhrase('patient guide near Tillamook', records, scopeGeo).query;
  assert.notEqual(askFallbackQuery(read, ALL_US, 'patient guide near Tillamook').scope.name, 'Oregon', 'without the hint, as before');
  assert.equal(askFallbackQuery(read, ALL_US, 'patient guide near Tillamook', { placeScope: { kind: 'state', slug: 'oregon', name: 'Oregon' } }).scope.name, 'Oregon');
});

// ---------- (c) conditions ----------

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(tree, 'tests/fixtures/conditions', name), 'utf8'));
// 2026-12-09 22:20 in Oregon: the recorded Wilson reading (05:30Z) is under an hour old.
const NOW = Date.parse('2026-12-10T06:20:00Z');
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => structuredClone(body) });
const fixtureFetch: FetchLike = async (url) => {
  if (url.startsWith('https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?')) return answer(fixture('usgs-ogc-wilson-nestucca.json'));
  if (url.startsWith('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?') && url.includes('station=9437540')) return answer(fixture('coops-9437540-20261209.json'));
  if (url.startsWith('https://api.tidesandcurrents.noaa.gov/')) return answer(fixture('coops-error.json'));
  if (url.startsWith('https://api.weather.gov/points/')) return answer(fixture('nws-points-tillamook.json'));
  if (url === 'https://api.weather.gov/gridpoints/PQR/75,109/forecast') return answer(fixture('nws-forecast-pqr-75-109.json'));
  return { ok: false, status: 404, json: async () => ({}) };
};
const recorded: ConditionsLookup = (key) => getConditionsForPlace(key, { fetchImpl: fixtureFetch, now: NOW });
const down: ConditionsLookup = (key) => getConditionsForPlace(key, { fetchImpl: async () => { throw new TypeError('fetch failed'); }, now: NOW });

/** Every number written in a text, as written ("3,910", "6.99", "9:30"). */
const numbersIn = (text: string): string[] => text.match(/\d[\d,.:]*\d|\d/g) ?? [];
/** The numbers the agencies returned, formatted the ways the answer writes them (values, clock times, temperatures). */
function agencyNumbers(c: PlaceConditions): Set<string> {
  const out = new Set<string>();
  const add = (text: string) => { for (const n of numbersIn(text)) out.add(n); };
  for (const r of c.rivers) { if (r.cfs !== undefined) add(Math.round(r.cfs).toLocaleString('en-US')); if (r.feet !== undefined) add(r.feet.toFixed(2)); add(new Intl.DateTimeFormat('en-US', { timeZone: c.tz, hour: 'numeric', minute: '2-digit' }).format(new Date(r.time))); }
  for (const t of c.tides) for (const e of t.events) { add(e.feet.toFixed(1)); const [h, m] = e.local.slice(11, 16).split(':').map(Number); add(`${h! % 12 === 0 ? 12 : h! % 12}:${String(m).padStart(2, '0')}`); }
  if (c.forecast) {
    if (c.forecast.updated) add(new Intl.DateTimeFormat('en-US', { timeZone: c.tz, hour: 'numeric', minute: '2-digit' }).format(new Date(c.forecast.updated)));
    for (const p of c.forecast.periods) { add(p.short); if (p.temperature !== undefined) add(String(p.temperature)); if (p.wind) add(p.wind); }
  }
  for (const r of c.rivers) add(r.name);
  for (const t of c.tides) add(t.name);
  return out;
}

test('(c) conditions questions are recognised; plain searches and guide questions are not', () => {
  for (const question of ["how's the Wilson running", 'how is the Wilson River running?', 'tides at Garibaldi today', 'Kenai flows', 'Skagit river levels', 'weather on Tampa Bay this weekend', 'is the Rogue blown out']) {
    assert.ok(asksConditions(question), question);
  }
  assert.equal(conditionsQuestion("how's the Wilson running")!.place.key, 'wilson-river');
  assert.equal(conditionsQuestion('tides at Garibaldi today')!.place.key, 'tillamook-bay');
  assert.equal(conditionsQuestion('tides at Garibaldi today')!.tides, true);
  assert.equal(conditionsQuestion('Kenai flows')!.place.key, 'kenai-river');
  assert.equal(conditionsQuestion('tides at Oregon Inlet')!.place.key, 'outer-banks', 'the longest name wins over the state');
  for (const plain of ['Kenai', 'Kenai River', 'Wilson River steelhead', 'Tillamook', 'steelhead tillamook', 'guides running trips on the Kenai', 'patient guide for first-timers in Oregon', 'flows', 'tides', 'skill level beginner on the Rogue', 'Jody Smith']) {
    assert.equal(asksConditions(plain), false, plain);
  }
  // Plain searches keep their redirect: the /search ask branch only takes questions or conditions questions.
  const records = scopedRecords();
  for (const plain of ['Tillamook', 'Kenai River', 'steelhead tillamook', 'Buoy 10']) assert.equal(asksConditions(plain) || (isQuestionLike(plain) && !interpretPhrase(plain, records, scopeGeo).clean), false, plain);
  assert.equal(findConditionsPlace('Kenai')!.state, 'AK');
  assert.equal(placeFromArgument('wilson-river')!.key, 'wilson-river');
  assert.equal(placeFromArgument('Wilson River')!.key, 'wilson-river');
  assert.equal(placeFromArgument('Garibaldi')!.key, 'tillamook-bay');
  assert.equal(placeFromArgument('Lake Nowhere'), undefined);
});

test('(c) search mode: "how\'s the Wilson running" gives the agencies\' numbers with agency and time, the sources, then the Wilson\'s guides', async () => {
  const result = await searchAnswer(catalog, withCards, "how's the Wilson running", undefined, scoped, { conditions: recorded, announceNoQuotes: true });
  const c = result.conditions!;
  assert.ok(c && c.available);
  assert.match(result.text, /^• River — Wilson River near Tillamook: 3,910 cfs and 6\.99 ft at 9:30 PM PST \(USGS gauge, provisional\)\./);
  assert.match(result.text, /Tides at Garibaldi, Tillamook Bay: .+ \(NOAA predictions\)\./);
  assert.match(result.text, /Tillamook forecast for .+ \(National Weather Service, issued .+\)\./);
  assert.match(result.text, /Guides for the Wilson River:$/);
  // Never an invented number: every number in the answer is one an agency returned (or a clock time it gave).
  const known = agencyNumbers(c);
  for (const n of numbersIn(result.text)) assert.ok(known.has(n), `number ${n} comes from an agency answer`);
  assert.ok(result.links.some((link) => link.href === 'https://waterdata.usgs.gov/monitoring-location/USGS-14301500/'));
  assert.ok(result.links.some((link) => link.href === 'https://tidesandcurrents.noaa.gov/stationhome.html?id=9437540'));
  assert.ok(result.links.some((link) => link.href.startsWith('https://forecast.weather.gov/')));
  assert.deepEqual(result.guidesQuery, { scope: 'Oregon', text: 'Wilson River' });
  assert.ok(result.total > 0 && result.cards.length > 0 && result.cards.every((card) => card.state === 'Oregon'));
  const html = renderToStaticMarkup(<AskAnswer result={result} assistant={false} path="/" />);
  for (const enabled of [false, true]) {
    const markup = renderToStaticMarkup(<AskAnswer result={result} assistant={enabled} path="/" />);
    assert.deepEqual(Array.from(markup.matchAll(/<li><strong>([^<]+)<\/strong>/g), (m) => m[1]), ['River', 'Tides', 'Weather']);
    assert.equal(markup.split('3,910 cfs').length, 2, 'one rendering of the gauge');
    assert.ok(markup.indexOf('</ul>') < markup.indexOf('Guides for the Wilson River:'));
  }
  assert.match(html, /data-conditions-sources/);
  assert.match(html, /href="https:\/\/waterdata\.usgs\.gov\/monitoring-location\/USGS-14301500\/"/);
  assert.match(html, /USGS: Wilson River near Tillamook/);
  assert.match(html, /River readings are provisional\. Tides are predictions\./);
  const noTides = renderToStaticMarkup(<AskAnswer result={{ ...result, conditions: { ...c, tides: [] } }} assistant={false} path="/" />);
  assert.doesNotMatch(noTides, /<strong>Tides<\/strong>|Tides are predictions/, 'omit missing sources and their rows');
  // A tide question leads with the tides.
  const tides = await searchAnswer(catalog, withCards, 'tides at Garibaldi today', undefined, scoped, { conditions: recorded });
  assert.match(tides.text, /^• Tides — Tides at Garibaldi, Tillamook Bay: /);
  const tideHtml = renderToStaticMarkup(<AskAnswer result={tides} assistant={true} path="/" />);
  assert.match(tideHtml, /<ul[^>]+aria-label="Current conditions"><li><strong>Tides<\/strong>/);
  assert.equal(conditionsGroups(c, { weather: true, tides: false })[0]?.label, 'Weather');
  assert.deepEqual(tides.guidesQuery?.scope, 'Oregon');
  assert.equal(platformCalls, 0);
});

test('(c) unavailable: nothing is said about conditions (no numbers, no sources), the guides still answer; Kenai with no recorded data', async () => {
  const result = await searchAnswer(catalog, withCards, "how's the Wilson running", undefined, scoped, { conditions: down });
  assert.equal(result.conditions, undefined);
  assert.doesNotMatch(renderToStaticMarkup(<AskAnswer result={result} assistant={false} path="/" />), /Current conditions|data-conditions-sources/);
  assert.doesNotMatch(result.text, /cfs|USGS|NOAA|Weather Service|tide/i);
  assert.equal(result.text, 'Guides for the Wilson River:');
  assert.ok(!result.links.some((link) => link.href.startsWith('https://')));
  // Kenai: the recorded fixtures hold no Kenai reading, so no Kenai number can appear.
  const kenai = await searchAnswer(catalog, directory, 'Kenai flows', undefined, scoped, { conditions: recorded });
  assert.doesNotMatch(kenai.text, /cfs/);
  assert.match(kenai.text, /Guides for the Kenai River:/);
  assert.ok(kenai.cards.every((card) => card.state === 'Alaska'));
  // A question that is not about conditions is searched as before, and the lookup is never asked.
  let asked = 0;
  await searchAnswer(catalog, directory, 'steelhead guide on the Wilson River', undefined, scoped, { conditions: async (key) => { asked += 1; return recorded(key); } });
  assert.equal(asked, 0);
  assert.deepEqual(conditionsGroups({ ...(await recorded('wilson-river'))!, available: false }), []);
});

test('(c) get_conditions tool: strict schema, numbers without URLs, not_covered and unavailable say nothing; the assistant shows the sources', async () => {
  const tool = TOOL_DEFS.find((candidate) => candidate.name === 'get_conditions')!;
  assert.deepEqual(tool.parameters.required, ['place']);
  assert.equal(tool.parameters.additionalProperties, false);
  const registry = new CardRegistry();
  const run = (input: unknown, conditions?: ConditionsLookup) => executeTool({ id: 'c1', name: 'get_conditions', input }, { catalog, directory, registry, ...(conditions ? { conditions } : {}) });
  const ok = await run({ place: 'Wilson River' }, recorded);
  assert.equal(ok.isError, false);
  const body = JSON.parse(ok.content) as { status: string; river_gauges: { flow_cfs: number; gage_height_ft: number; read_at: string; source: string }[] };
  assert.equal(body.status, 'ok');
  assert.deepEqual(body.river_gauges[0], { gauge: 'Wilson River near Tillamook', flow_cfs: 3910, gage_height_ft: 6.99, read_at: '9:30 PM PST', source: 'USGS Water Data (provisional)' });
  assert.doesNotMatch(ok.content, /https?:\/\//, 'the model never receives a URL');
  assert.ok(ok.conditions?.available);
  assert.equal(JSON.parse((await run({ place: 'Lake Nowhere' }, recorded)).content).status, 'not_covered');
  const unavailable = JSON.parse((await run({ place: 'wilson-river' }, down)).content) as { status: string; message: string };
  assert.equal(unavailable.status, 'unavailable');
  assert.match(unavailable.message, /Say nothing about conditions/);
  assert.equal(JSON.parse((await run({ place: 'Wilson River' })).content).status, 'unavailable', 'no lookup wired');
  assert.equal((await run({ place: '' }, recorded)).isError, true);
  assert.equal((await run({ place: 7 }, recorded)).isError, true);

  // A scripted model asks get_conditions and quotes the number; the run carries the agency pages as links, and the rules are in the prompt.
  let system = '';
  let toolResult = '';
  const provider: Provider = {
    name: 'script', model: 'script',
    start(started): ProviderSession {
      system = started.system;
      let step = 0;
      return {
        async next(options): Promise<ModelStep> {
          step += 1;
          if (step === 1) return { text: '', toolCalls: [{ id: 't1', name: 'get_conditions', input: { place: 'Wilson River' } }], usage: ZERO_USAGE, stop: 'tool_use' };
          const text = 'The USGS gauge near Tillamook read 3,910 cfs at 9:30 PM PST.';
          options.onText(text);
          return { text, toolCalls: [], usage: ZERO_USAGE, stop: 'end' };
        },
        addToolResults(results) { toolResult = results[0]!.content; },
      };
    },
  };
  const config = readConfig({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' });
  const ran = await runAssistant({ provider, catalog, directory, conditions: recorded, config, question: "how's the Wilson running", history: [], onText: () => undefined });
  assert.ok(system.includes(CONDITIONS_RULES));
  assert.equal(ran.toolCalls, 1);
  assert.match(toolResult, /"flow_cfs":3910/);
  assert.ok(ran.links.some((link) => link.href === 'https://waterdata.usgs.gov/monitoring-location/USGS-14301500/'));
  assert.equal(platformCalls, 0);
});
