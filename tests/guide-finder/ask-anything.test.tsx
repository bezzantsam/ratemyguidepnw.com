// Patch 54: ask-anything. Review-grounded answers (exact passages of published reviews), the search_reviews tool, the page
// scope default, the /search question detection that leaves plain searches alone, and the profile "What anglers say" section.
// Synthetic review text only (no real review is copied into a test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import AskAnswer from '../../components/AskAnswer';
import { withNames } from '../../components/AskAssistant';
import ReviewQuotes from '../../components/ReviewQuotes';
import { AnglersSay } from '../../components/launch/PublishedReviews';
import type { PublishedReviewPage } from '../../components/launch/PublishedReviews';
import { isQuestionLike } from '../../lib/ask-anything/detect';
import { askFallbackQuery, askResults } from '../../lib/ask-anything/results';
import { ZERO_USAGE } from '../../lib/guide-finder/cost';
import { readConfig } from '../../lib/guide-finder/config';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { runAssistant, searchAnswer } from '../../lib/guide-finder/engine';
import type { ModelStep, Provider, ProviderSession, StartRequest } from '../../lib/guide-finder/provider';
import type { ReviewHit, ReviewQuery, ReviewSource } from '../../lib/guide-finder/reviews';
import { ASKS_NATIONAL, REVIEW_RULES, findReviewQuotes, profileHrefOf } from '../../lib/guide-finder/reviews';
import { getCatalog } from '../../lib/guide-finder/search';
import { CardRegistry, TOOL_DEFS, executeTool } from '../../lib/guide-finder/tools';
import type { ToolOutcome } from '../../lib/guide-finder/tools';
import type { FinderResult } from '../../lib/guide-finder/types';
import { PERSONAL_TRAITS_NOTE, quoteFor, representativeQuotes, reviewTerms, sentences } from '../../lib/review-search/quotes';
import { ALL_US } from '../../lib/scoped-search/core';
import type { ScopedRecord, ScopedResult } from '../../lib/scoped-search/core';
import { interpretPhrase } from '../../lib/scoped-search/phrase';
import { scopeGeo, scopedRecords, searchScoped } from '../../lib/scoped-search/live';
import { SEARCH_MODE, harness } from './helpers';

const catalog = getCatalog();
const directory = new StubDirectoryAdapter();
const FLORIDA_KEY = 'florida/captain-dave-perkins-fishing-charters';
const floridaCard = catalog.cardByKey(FLORIDA_KEY);

// What the database returns: only published, unreported rows reach the site (migration 54). The fake also holds rows that are
// NOT published, to prove the site quotes only what the source returns and never anything else.
interface Row extends ReviewHit { status: 'published' | 'pending' | 'rejected' | 'removed' }
const ROWS: Row[] = [
  { status: 'published', reviewId: 'aaaaaaaa-0000-4000-8000-000000000001', guideName: 'Captain Dave Perkins Fishing Charters', state: 'Florida', profileHref: `/${FLORIDA_KEY}`, reviewHref: `/${FLORIDA_KEY}#review-aaaaaaaa-0000-4000-8000-000000000001`, rating: 5,
    body: 'We brought our two kids and the captain had them reeling in snapper all morning. The boat has a shaded deck.' },
  { status: 'published', reviewId: 'aaaaaaaa-0000-4000-8000-000000000002', guideName: 'Test River Guide', state: 'Oregon', profileHref: '/guides/og-0000785', reviewHref: '/guides/og-0000785#review-aaaaaaaa-0000-4000-8000-000000000002', rating: 4,
    body: 'Patient with beginners. He kept the heated cabin warm on a cold January morning, and my kids loved it.' },
  { status: 'published', reviewId: 'aaaaaaaa-0000-4000-8000-000000000003', guideName: 'Other Oregon Guide', state: 'Oregon', profileHref: '/guides/og-0000050', reviewHref: '/guides/og-0000050#review-aaaaaaaa-0000-4000-8000-000000000003', rating: 3,
    body: 'Good trip overall, caught two steelhead.' },
  { status: 'pending', reviewId: 'bbbbbbbb-0000-4000-8000-000000000004', guideName: 'Test River Guide', state: 'Oregon', profileHref: '/guides/og-0000785', reviewHref: '/guides/og-0000785#review-bbbbbbbb-0000-4000-8000-000000000004', rating: 1,
    body: 'UNAPPROVED kids text that must never be shown.' },
];

class FakeReviews implements ReviewSource {
  calls: ReviewQuery[] = [];
  async search(query: ReviewQuery): Promise<ReviewHit[]> {
    this.calls.push(query);
    return ROWS.filter((row) => row.status === 'published' && (!query.states || query.states.includes(row.state!))
      && query.terms.some((term) => row.body.toLowerCase().includes(term.toLowerCase().replace(/s$/, ''))))
      .slice(0, query.limit).map(({ status: _status, ...hit }) => hit);
  }
}

const bodyOf = (id: string): string => ROWS.find((row) => row.reviewId === id)!.body;

test('review terms: describing words kept, filler, guide words and state names dropped, synonyms added, personal traits never searched', () => {
  const asked = reviewTerms('guide good with kids with a heated boat near Tillamook');
  assert.deepEqual(asked.terms.slice(0, 4), ['kids', 'heated', 'boat', 'tillamook']);
  assert.ok(asked.terms.includes('children'));
  assert.ok(!asked.terms.some((term) => ['guide', 'good', 'with', 'near', 'a'].includes(term)));
  assert.equal(asked.declined, false);
  assert.deepEqual(reviewTerms('steelhead guides in Oregon').terms, ['steelhead']);
  const traits = reviewTerms('female christian guide good with kids');
  assert.equal(traits.declined, true);
  assert.ok(!traits.terms.includes('female') && !traits.terms.includes('christian') && traits.terms.includes('kids'));
  assert.equal(reviewTerms('a black guide on the Kenai').declined, true);
  assert.equal(reviewTerms('white sturgeon on the Columbia').declined, false, 'a fish is not a personal trait');
  assert.ok(reviewTerms('one two three four five six seven eight nine ten eleven').terms.length <= 8);
});

test('quotes are exact substrings of the review body, cut at a word boundary, and pick the sentence that holds the words', () => {
  const bodies = [
    ...ROWS.map((row) => row.body),
    'Short one!  Then a much longer second sentence that goes on.\nNew line here?',
    `${'Very long sentence about boats and kids '.repeat(12)}end.`,
    '   leading spaces. and lowercase start! ...',
  ];
  for (const body of bodies) {
    for (const terms of [[], ['kids'], ['heated', 'boat'], ['nothing']]) {
      const quote = quoteFor(body, terms);
      assert.ok(quote, body);
      assert.ok(body.includes(quote.text), `exact substring: ${quote.text}`);
      assert.ok(quote.text.length <= 200);
      assert.equal(quote.text, quote.text.trim());
    }
    for (const span of sentences(body)) assert.ok(body.slice(span.start, span.end).trim().length > 0);
  }
  assert.equal(quoteFor(bodyOf('aaaaaaaa-0000-4000-8000-000000000002'), ['heated'])!.text, 'He kept the heated cabin warm on a cold January morning, and my kids loved it.');
  assert.equal(quoteFor(bodyOf('aaaaaaaa-0000-4000-8000-000000000001'), ['shaded'])!.text, 'The boat has a shaded deck.');
  const long = quoteFor(`${'word '.repeat(80)}end.`, []);
  assert.equal(long!.truncated, true);
  assert.equal(quoteFor('', ['kids']), undefined);
});

test('search mode: review passages scoped to the state page by default; national only when the question asks; no scope, no search', async () => {
  const reviews = new FakeReviews();
  const oregon = await searchAnswer(catalog, directory, 'who is good with kids', undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' } });
  assert.deepEqual(reviews.calls.at(-1)!.states, ['Oregon']);
  assert.deepEqual(oregon.quotes!.map((quote) => quote.reviewId), ['aaaaaaaa-0000-4000-8000-000000000002']);
  assert.match(oregon.text, /^Published angler reviews in Oregon that mention “kids”: 1 passage about 1 guide/);

  const national = await searchAnswer(catalog, directory, 'anyone anywhere in the US good with kids', undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' } });
  assert.equal(reviews.calls.at(-1)!.states, undefined);
  assert.deepEqual(new Set(national.quotes!.map((quote) => quote.state)), new Set(['Florida', 'Oregon']));
  assert.ok(ASKS_NATIONAL.test('guides anywhere in the country') && !ASKS_NATIONAL.test('guides near Tillamook'));

  const before = reviews.calls.length;
  const open = await searchAnswer(catalog, directory, 'a guide good with kids', undefined, undefined, { reviews });
  assert.equal(reviews.calls.length, before, 'no place, no page, not national: the listing search asks where first and no review is searched');
  assert.equal(open.quotes, undefined);

  // A state named in the question wins over the page; the quoted guide's card comes first and the quote carries its ref.
  const florida = await searchAnswer(catalog, directory, 'kids friendly charter in Florida', undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' } });
  assert.deepEqual(reviews.calls.at(-1)!.states, ['Florida']);
  assert.equal(florida.cards[0]!.key, FLORIDA_KEY);
  assert.equal(florida.quotes![0]!.ref, florida.cards[0]!.ref);
  assert.equal(profileHrefOf(floridaCard!), `/${FLORIDA_KEY}`);
});

test('grounding: every passage shown is an exact substring of a published review the source returned; unpublished text never appears', async () => {
  const reviews = new FakeReviews();
  for (const question of ['who is good with kids', 'heated boat for beginners', 'patient guide for kids', 'any steelhead guide good with kids']) {
    const answer = await searchAnswer(catalog, directory, question, undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' }, announceNoQuotes: true });
    const shown = JSON.stringify(answer);
    assert.doesNotMatch(shown, /UNAPPROVED|bbbbbbbb-0000/);
    for (const quote of answer.quotes ?? []) {
      const row = ROWS.find((candidate) => candidate.reviewId === quote.reviewId)!;
      assert.equal(row.status, 'published');
      assert.ok(row.body.includes(quote.text), quote.text);
      assert.ok(quote.matched.length > 0);
      assert.equal(quote.reviewHref, row.reviewHref);
    }
  }
  const nothing = await searchAnswer(catalog, directory, 'who has a wheelchair ramp', undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' }, announceNoQuotes: true });
  // Patch 56: one plain line and a link to browse the state (ask-polish.test.tsx has the rest of the copy).
  assert.equal(nothing.text, 'Nothing in Oregon reviews or listings matches wheelchair or ramp yet.');
  assert.deepEqual(nothing.browse, { href: '/oregon', label: 'Browse all Oregon guides' });
  // Unreadable reviews: the answer goes on without passages and without claiming that nothing was found.
  const broken: ReviewSource = { async search() { throw new Error('down'); } };
  const down = await searchAnswer(catalog, directory, 'who is good with kids', undefined, undefined, { reviews: broken, context: { path: '/oregon', state: 'Oregon' }, announceNoQuotes: true });
  assert.equal(down.quotes, undefined);
  assert.doesNotMatch(down.text, /No published angler review|reviews or listings|review mentions/);
  // A personal trait is never searched, and the answer says so.
  const traits = await searchAnswer(catalog, directory, 'female guide good with kids', undefined, undefined, { reviews, context: { path: '/oregon', state: 'Oregon' } });
  assert.equal(traits.quotesNote, PERSONAL_TRAITS_NOTE);
  assert.ok(traits.text.startsWith(PERSONAL_TRAITS_NOTE));
  assert.ok(!reviews.calls.at(-1)!.terms.includes('female'));
});

test('search_reviews tool: strict schema, page scope default, "all" for the country, refs for known cards, errors without a source', async () => {
  const tool = TOOL_DEFS.find((candidate) => candidate.name === 'search_reviews')!;
  assert.deepEqual(tool.parameters.required, ['text', 'state']);
  assert.match(tool.description, /PUBLISHED/);
  const reviews = new FakeReviews();
  const registry = new CardRegistry();
  const run = (input: unknown, extra: Record<string, unknown> = {}): Promise<ToolOutcome> => executeTool({ id: 'c', name: 'search_reviews', input }, { catalog, directory, registry, reviews, ...extra });
  const paged = await run({ text: 'kids', state: null }, { pageState: 'Oregon' });
  assert.deepEqual(reviews.calls.at(-1)!.states, ['Oregon']);
  const content = JSON.parse(paged.content) as { review_passages: { passage_exact: string; ref?: string }[]; rules: string };
  assert.equal(content.review_passages.length, 1);
  assert.ok(bodyOf('aaaaaaaa-0000-4000-8000-000000000002').includes(content.review_passages[0]!.passage_exact));
  assert.match(content.rules, /word for word/);
  await run({ text: 'kids', state: 'all' }, { pageState: 'Oregon' });
  assert.equal(reviews.calls.at(-1)!.states, undefined);
  const fl = await run({ text: 'kids snapper', state: 'FL' });
  assert.deepEqual(reviews.calls.at(-1)!.states, ['Florida']);
  assert.equal(fl.quotes![0]!.ref, registry.refs()[0]);
  assert.equal(registry.get(fl.quotes![0]!.ref!)!.key, FLORIDA_KEY);
  assert.equal((await run({ text: 'kids', state: 'Narnia' })).isError, true);
  assert.equal((await run({ text: null, state: null })).isError, true);
  assert.equal((await executeTool({ id: 'c', name: 'search_reviews', input: { text: 'kids', state: null } }, { catalog, directory, registry })).isError, true);
});

test('assistant: passages are pre-retrieved and searchable, review rules are in the prompt, and only cited guides\' passages are shown', async () => {
  const reviews = new FakeReviews();
  let request: StartRequest | undefined;
  let toolResult = '';
  const provider: Provider = {
    name: 'script', model: 'script',
    start(started): ProviderSession {
      request = started;
      let step = 0;
      return {
        async next(options): Promise<ModelStep> {
          step += 1;
          if (step === 1) return { text: '', toolCalls: [{ id: 't1', name: 'search_reviews', input: { text: 'kids snapper', state: 'Florida' } }], usage: ZERO_USAGE, stop: 'tool_use' };
          // Without a review source the tool answers with an error and no passages: the script then cites L1.
          const ref = (JSON.parse(toolResult) as { review_passages?: { ref: string }[] }).review_passages?.[0]?.ref ?? 'L1';
          const text = `One reviewer wrote "had them reeling in snapper all morning" [${ref}].`;
          options.onText(text);
          return { text, toolCalls: [], usage: ZERO_USAGE, stop: 'end' };
        },
        addToolResults(results) { toolResult = results[0]!.content; },
      };
    },
  };
  const config = readConfig({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' });
  const run = await runAssistant({ provider, catalog, directory, reviews, config, question: 'charter good with kids in Florida', history: [], onText: () => undefined, context: { path: '/florida', state: 'Florida' } });
  assert.ok(request!.system.includes(REVIEW_RULES));
  assert.match(request!.blocks!.reviews!, /passage_exact/);
  assert.equal(run.cards[0]!.key, FLORIDA_KEY);
  assert.deepEqual(run.quotes.map((quote) => quote.reviewId), ['aaaaaaaa-0000-4000-8000-000000000001']);
  assert.ok(bodyOf(run.quotes[0]!.reviewId).includes(run.quotes[0]!.text));
  // Without a review source: no rules, no block, no passages.
  const plain = await runAssistant({ provider, catalog, directory, config, question: 'charter good with kids in Florida', history: [], onText: () => undefined });
  assert.ok(!request!.system.includes(REVIEW_RULES));
  assert.deepEqual(plain.quotes, []);
});

test('stream: search mode sends the passages before the cards; without reviews no quotes event', async () => {
  const withReviews = harness(SEARCH_MODE, 'default', { reviews: new FakeReviews() });
  const reply = await withReviews.ask('kids friendly charter in Florida');
  const types = reply.events.map((event) => event.type);
  assert.ok(types.includes('quotes') && types.indexOf('quotes') < types.indexOf('cards'), types.join(','));
  const quotes = (reply.events.find((event) => event.type === 'quotes') as { quotes: { text: string; reviewId: string }[] }).quotes;
  for (const quote of quotes) assert.ok(bodyOf(quote.reviewId).includes(quote.text));
  const without = await harness(SEARCH_MODE).ask('kids friendly charter in Florida');
  assert.ok(!without.events.some((event) => event.type === 'quotes'));
});

test('search line: plain names and places keep today\'s search; plain-words questions go to ask-anything', () => {
  const records = scopedRecords();
  const routes = (q: string): boolean => isQuestionLike(q) && !interpretPhrase(q, records, scopeGeo).clean;
  for (const plain of ['Tillamook', 'steelhead tillamook', 'Jody Smith', 'salmon near Newport', 'redfish', 'Kenai River', 'Sea Hunter', 'walleye Lake Erie', 'tarpon Islamorada', 'Deschutes steelhead', 'Buoy 10', 'chinook salmon Westport']) {
    assert.equal(routes(plain), false, plain);
  }
  for (const question of ['guide good with kids with a heated boat near Tillamook', 'who is patient with beginners in Oregon', 'which guides are good for families in Florida?', 'looking for a guide that has a heated boat', 'knowledgeable salmon guide in Washington', 'experienced guide for sturgeon in Oregon']) {
    assert.equal(routes(question), true, question);
  }
  assert.equal(isQuestionLike('kids'), false);
});

test('ask results: the answer\'s guides lead the normal cards, then the plain search for the place and fish; scope follows the page', () => {
  const records = scopedRecords();
  const record = records.find((candidate) => candidate.href === `/${FLORIDA_KEY}`) as ScopedRecord;
  assert.ok(record);
  const answer: FinderResult = { question: 'q', mode: 'search', text: '', cards: [{ ...floridaCard!, ref: 'L1' }], total: 1, links: [], speciesShown: false };
  const oregonPage = { kind: 'state' as const, slug: 'oregon', name: 'Oregon' };
  const read = interpretPhrase('guide good with kids near Tillamook', records, scopeGeo).query;
  assert.equal(askFallbackQuery(read, oregonPage, 'guide good with kids near Tillamook').scope.name, 'Oregon');
  assert.equal(askFallbackQuery(read, ALL_US, 'guide good with kids near Tillamook').scope.name, 'Pacific Northwest');
  assert.equal(askFallbackQuery(read, oregonPage, 'kids anywhere in the US').scope.kind, 'all');
  let asked: unknown;
  const shown: ScopedResult = askResults(answer, read, oregonPage, 'guide good with kids near Tillamook', (query) => { asked = query; return searchScoped(query); }, records);
  assert.equal(shown.rows[0]!.id, record.id);
  assert.equal((asked as { q: string }).q, '');
  assert.ok(shown.rows.length <= 20 && new Set(shown.rows.map((row) => row.id)).size === shown.rows.length);
});

test('rendering: quotes in quotation marks with the guide and the review link; the answer works with no key and no script', () => {
  const quote = { reviewId: 'aaaaaaaa-0000-4000-8000-000000000001', guideName: 'Captain <Dave>', state: 'Florida', profileHref: '/florida/x', reviewHref: '/florida/x#review-aaaaaaaa-0000-4000-8000-000000000001', rating: 5, text: 'had them <reeling> in', matched: ['kids'] };
  const html = renderToStaticMarkup(<ReviewQuotes quotes={[quote]} />);
  assert.match(html, /<blockquote[^>]*cite="\/florida\/x#review-aaaaaaaa-0000-4000-8000-000000000001"><q[^>]*>had them &lt;reeling&gt; in<\/q>/);
  assert.match(html, /5 of 5 stars · review of <a href="\/florida\/x">Captain &lt;Dave&gt;<\/a> \(Florida\)/);
  assert.match(html, /Read the full review/);
  assert.match(html, /does not verify them/);
  const answer = renderToStaticMarkup(<AskAnswer result={{ question: 'who is good with kids', mode: 'search', text: 'Published angler reviews in Florida …', cards: [], total: 0, links: [], speciesShown: false, quotes: [quote] }} assistant={false} path="/florida" />);
  assert.match(answer, /You asked<\/span> who is good with kids/);
  assert.match(answer, /had them &lt;reeling&gt; in/);
  assert.equal(withNames('One reviewer wrote "x" [L2]. See [L9].', [{ ...floridaCard!, ref: 'L2' }]), `One reviewer wrote "x" (${floridaCard!.name}). See.`);
});

test('profile "What anglers say": 2-3 deterministic passages with at least 3 published reviews; none with fewer; disclosed relationships skipped', () => {
  const review = (id: string, rating: number, body: string, publishedAt: string, relationship?: string) => ({ id, guideKey: 'OR:OG.1', status: 'published' as const, rating, body, publishedAt, ...(relationship ? { relationship } : {}) });
  const reviews = [
    review('00000000-0000-4000-8000-00000000000a', 5, 'Great day on the river with a patient guide. We caught fish.', '2026-12-01T10:00:00Z'),
    review('00000000-0000-4000-8000-00000000000b', 5, 'Second five star review with enough words to quote.', '2026-12-02T10:00:00Z'),
    review('00000000-0000-4000-8000-00000000000c', 3, 'Average trip, slow bite but the guide worked hard all day.', '2026-11-01T10:00:00Z'),
    review('00000000-0000-4000-8000-00000000000d', 1, 'Friend of the guide here, everything was perfect.', '2026-12-05T10:00:00Z', 'personal'),
    review('00000000-0000-4000-8000-00000000000e', 4, 'ok', '2026-12-06T10:00:00Z'),
  ];
  const picked = representativeQuotes(reviews, 5);
  assert.deepEqual(picked.map((quote) => quote.id), ['00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a']);
  assert.deepEqual(representativeQuotes([...reviews].reverse(), 5), picked, 'order of the list does not matter');
  for (const quote of picked) assert.ok(reviews.find((candidate) => candidate.id === quote.id)!.body.includes(quote.text));
  assert.deepEqual(representativeQuotes(reviews.slice(0, 2), 2), []);
  const page: PublishedReviewPage = { guideKey: 'OR:OG.1', total: 5, average: 4, reviews };
  const html = renderToStaticMarkup(<AnglersSay page={page} profilePath="/guides/og-1" guideName="Test Guide" />);
  assert.match(html, /<h3 id="anglers-say-heading">What anglers say<\/h3>/);
  assert.equal((html.match(/<blockquote/g) ?? []).length, 3);
  assert.match(html, /href="#review-00000000-0000-4000-8000-00000000000b"/);
  assert.doesNotMatch(html, /Friend of the guide/);
  assert.equal(renderToStaticMarkup(<AnglersSay page={{ ...page, total: 2, reviews: reviews.slice(0, 2) }} profilePath="/guides/og-1" guideName="Test Guide" />), '');
});

test('findReviewQuotes: at most 2 passages per guide and 4 guides; directory guides without a card still get their passage, without a ref', async () => {
  const many: ReviewHit[] = Array.from({ length: 12 }, (_, index) => ({ reviewId: `cccccccc-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`, guideName: `G${index % 6}`, state: 'Oregon', profileHref: `/guides/og-000000${index % 6}`, reviewHref: `/guides/og-000000${index % 6}#review-x`, rating: 5, body: `Great with kids number ${index}.` }));
  const answer = await findReviewQuotes({ reviews: { async search() { return many; } }, catalog, directory, question: 'good with kids', context: { path: '/oregon', state: 'Oregon' } });
  assert.ok(answer && answer.quotes.length <= 6);
  const perGuide = new Map<string, number>();
  for (const quote of answer!.quotes) perGuide.set(quote.profileHref, (perGuide.get(quote.profileHref) ?? 0) + 1);
  assert.ok(perGuide.size <= 4 && [...perGuide.values()].every((count) => count <= 2));
  assert.deepEqual(answer!.cards, []);
});
