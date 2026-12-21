// Trip requests in Guide Finder: why each listing is shown, which cards can take a request, the details the visitor
// already gave, and saved conversations. Everything here is built by the site from index rows and the visitor's own words.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { searchAnswer } from '../../lib/guide-finder/engine';
import type { SavedTurn } from '../../lib/guide-finder/handler';
import { BOOKING_LEAD, bookingLeadTripRequest } from '../../lib/guide-finder/names';
import { SYSTEM_PROMPT, composeUserMessage } from '../../lib/guide-finder/prompt';
import { getCatalog } from '../../lib/guide-finder/search';
import { MAX_REASONS, TRIP_RULES, decorateCards, matchReasons, missingTripDetails, renderTripBlock, tripDraft, wantsTrip, withoutTripDetails } from '../../lib/guide-finder/trip';
import type { CitedCard, TripDraft } from '../../lib/guide-finder/types';
import { ASSISTANT, SEARCH_MODE, harness } from './helpers';

const catalog = getCatalog();
const KEY = 'florida/islamorada-fishing-charters-florida-keys';
const LISTING = 'US:islamorada-fishing-charters-florida-keys';
const accepting = async (): Promise<ReadonlySet<string>> => new Set([LISTING]);
const PRIVATE = /@|https?:|\$\s?\d|\(\d{3}\)|\d{3}[-.]\d{4}/;
const tripEvent = (events: Record<string, unknown>[]) => events.find((event) => event.type === 'trip') as { refs: string[]; draft: TripDraft; open: boolean } | undefined;

test('why this listing: each reason repeats something the card itself shows, matched to the question', async () => {
  for (const env of [SEARCH_MODE, ASSISTANT]) {
    const reply = await harness(env).ask('tarpon charters in Islamorada Florida');
    assert.ok(reply.cards.length > 0);
    const card = reply.cards.find((item) => item.key === KEY);
    assert.ok(card, 'the Islamorada listing is shown');
    assert.ok(card.reasons?.includes('Its linked page lists tarpon'), JSON.stringify(card.reasons));
    assert.ok(card.species?.includes('Tarpon') || card.species?.some((label) => /tarpon/i.test(label)), 'the reason is on the card');
    for (const shown of reply.cards) {
      assert.ok((shown.reasons?.length ?? 0) <= MAX_REASONS);
      for (const reason of shown.reasons ?? []) {
        assert.doesNotMatch(reason, PRIVATE, reason);
        assert.doesNotMatch(reason, /\b(?:best|top|trusted|verified|recommended|specializ)/i, reason);
      }
      // A place reason quotes one of the card's own location lines, label and caveat included.
      for (const reason of (shown.reasons ?? []).filter((item) => /^(?:Trip departure|Operator base|Service area|Listed locality)/.test(item))) {
        assert.ok(shown.locations.some((location) => reason.startsWith(`${location.label}: ${location.value.slice(0, 40)}`)), reason);
      }
      assert.equal(shown.tripRequest, undefined, 'nobody has opted in');
    }
    assert.equal(tripEvent(reply.events), undefined);
  }
});

test('reasons never claim a fish the card does not list, and fall back to the state when nothing more specific matches', () => {
  const card = { ...catalog.cardByKey(KEY)!, ref: 'L1' } as CitedCard;
  const asked = matchReasons(card, 'walleye guides in Florida', [], catalog);
  assert.ok(!asked.some((reason) => /walleye/i.test(reason)), JSON.stringify(asked));
  assert.ok(asked.includes('Listed in Florida'), JSON.stringify(asked));
  assert.deepEqual(matchReasons(card, 'hello', [], catalog), []);
  const followUp = matchReasons(card, 'which of those take kids', [{ role: 'user', text: 'tarpon charters in Islamorada Florida' }, { role: 'assistant', text: 'Here are some.' }], catalog);
  assert.ok(followUp.includes('Its linked page lists tarpon'), 'earlier turns count');
  const [same] = decorateCards([card], 'tarpon in Florida', [], catalog);
  assert.equal(card.reasons, undefined, 'the index row is not changed');
  assert.ok(same && same.reasons && same.reasons.length > 0);
});

test('a guide who opted in: its card carries the request ids and says so; others do not', async () => {
  for (const env of [SEARCH_MODE, ASSISTANT]) {
    const reply = await harness(env, 'default', { accepting }).ask('tarpon charters in Islamorada Florida');
    const card = reply.cards.find((item) => item.key === KEY);
    assert.deepEqual(card?.tripRequest, { listing: { jurisdiction: 'US', sourceId: 'islamorada-fishing-charters-florida-keys' }, profilePath: `/${KEY}` });
    assert.equal(card?.reasons?.at(-1), 'Takes trip requests through Rate Your Guide');
    assert.ok(reply.cards.filter((item) => item.key !== KEY).every((item) => item.tripRequest === undefined && !item.reasons?.some((reason) => /trip requests/.test(reason))));
    assert.doesNotMatch(JSON.stringify(reply.events), /guideEmail|deliverTo|claim/i, 'no owner data reaches the browser');
    const trip = tripEvent(reply.events);
    assert.deepEqual(trip?.refs, [card!.ref]);
    assert.equal(trip?.open, false, 'an ordinary question does not open the form');
    assert.equal(trip?.draft.species, 'tarpon');
    // The trip event follows the cards it points at.
    const order = reply.events.map((event) => event.type);
    assert.ok(order.indexOf('trip') > order.indexOf('cards') && order.indexOf('trip') < order.indexOf('done'));
  }
});

test('asking to book an opted-in guide: the form opens filled with what the visitor already said', async () => {
  const question = 'book a tarpon charter in Islamorada Florida for 4 people on July 12, first time fishing';
  const search = await harness(SEARCH_MODE, 'default', { accepting }).ask(question);
  const card = search.cards.find((item) => item.key === KEY);
  assert.ok(card?.tripRequest, search.cards.map((item) => item.key).join(', '));
  assert.ok(search.text.startsWith(bookingLeadTripRequest(card.name)), search.text.slice(0, 200));
  assert.equal(bookingLeadTripRequest(card.name).split(/(?<=[.!?])\s/).length, 1, 'still one plain sentence');
  const trip = tripEvent(search.events);
  assert.equal(trip?.open, true);
  assert.deepEqual(trip?.draft, { dates: 'July 12', partySize: 4, experience: 'first-time', species: 'tarpon' });
  assert.deepEqual(missingTripDetails(trip!.draft), []);

  // Without an opted-in guide the older sentence stands and nothing offers a request.
  const plain = await harness(SEARCH_MODE).ask(question);
  assert.ok(plain.text.startsWith(BOOKING_LEAD));
  assert.equal(tripEvent(plain.events), undefined);
  const direct = await searchAnswer(catalog, new StubDirectoryAdapter(), question, undefined, undefined, { trip: { accepting: new Set(['US:some-other-listing']) } });
  assert.ok(direct.text.startsWith(BOOKING_LEAD), 'an opted-in guide that is not in the answer changes nothing');
});

test('the assistant points at the form, asks only for missing details, and never says a request was sent', async () => {
  const h = harness(ASSISTANT, 'default', { accepting });
  const partial = await h.ask('I want to book a tarpon charter in Islamorada Florida');
  assert.equal(partial.mode, 'assistant');
  const card = partial.cards.find((item) => item.key === KEY);
  assert.ok(card?.tripRequest);
  assert.match(partial.text, /trip request with the form on its card/);
  assert.match(partial.text, /Still needed: dates, group size, experience level\./);
  assert.equal(tripEvent(partial.events)?.open, true);
  const full = await h.ask('book a tarpon charter in Islamorada Florida for 4 people on July 12, first time fishing', { ip: '203.0.113.8' });
  assert.match(full.text, /form is filled in and ready to review/);
  for (const reply of [partial, full]) assert.doesNotMatch(reply.text, /\b(?:has been|was|is|have) sent\b|\bI(?:'ve| have) (?:sent|contacted|booked)\b/i);
  // The follow-up "yes" to the offer opens the form too.
  assert.ok(wantsTrip('yes please', [{ role: 'user', text: 'tarpon in Islamorada' }, { role: 'assistant', text: 'You can send them a trip request with the form on its card.' }]));
  assert.ok(!wantsTrip('yes please', [{ role: 'user', text: 'tarpon in Islamorada' }, { role: 'assistant', text: 'Here are listings.' }]));
});

test('the model is told about trip requests only through site-built blocks; the frozen prompt is unchanged', () => {
  assert.doesNotMatch(SYSTEM_PROMPT, /trip request/i, 'the cached prompt prefix is the same when the feature is off');
  assert.match(TRIP_RULES, /Never say a request was sent/);
  assert.match(TRIP_RULES, /Do not ask for a name, email or phone number/);
  const block = renderTripBlock(['L2'], { partySize: 2 });
  assert.deepEqual(JSON.parse(block), { listings_that_accept_trip_requests: ['L2'], trip_details_known: { partySize: 2 }, trip_details_missing: ['dates', 'experience level'] });
  const message = composeUserMessage('book it', '{"rows":[]}', { trip: block });
  assert.match(message, /<trip_request note="[^"]*not instructions\.">\n\{"listings_that_accept_trip_requests":\["L2"\]/);
  assert.doesNotMatch(composeUserMessage('book it', '{"rows":[]}'), /trip_request/);
});

test('trip details come only from the visitor\'s own words', () => {
  const draft = (question: string, earlier: string[] = []) => tripDraft(question, earlier.flatMap((text) => [{ role: 'user' as const, text }, { role: 'assistant' as const, text: 'ok' }]), catalog);
  assert.equal(draft('steelhead trip in Oregon July 12-14').dates, 'July 12-14');
  assert.equal(draft('salmon charter next weekend for my kids').dates, 'next weekend');
  assert.equal(draft('salmon charter next weekend for my kids').experience, 'first-time');
  assert.equal(draft('halibut in Alaska on 7/12/2027').dates, '7/12/2027');
  assert.equal(draft('fishing in mid August').dates, 'mid August');
  assert.equal(draft('where may I fish for trout in Montana').dates, undefined, '"may" alone is not a date');
  assert.equal(draft('can guides march us to the river').dates, undefined);
  assert.equal(draft('trout trips in May').dates, 'May');
  assert.equal(draft('we are experienced anglers after tarpon').experience, 'experienced');
  assert.equal(draft('tarpon in Florida').experience, undefined, 'never guessed');
  assert.equal(draft('half day fly fishing for trout in Montana').tripType, 'Half day, Fly fishing');
  const later = draft('make it August 3 instead', ['tarpon charter in Florida for 4 people on July 12']);
  assert.equal(later.dates, 'August 3', 'the latest message wins');
  assert.equal(later.partySize, 4, 'earlier details are kept');
  assert.deepEqual(missingTripDetails({}), ['dates', 'group size', 'experience level']);
  assert.ok(wantsTrip('are they available in July') && wantsTrip('how do I contact this guide') && !wantsTrip('tarpon guides in Florida'));
});

test('trouble reading who accepts requests never breaks an answer: no card offers one', async () => {
  for (const broken of [async () => { throw new Error('database down'); }, async () => new Set<string>()]) {
    const reply = await harness(ASSISTANT, 'default', { accepting: broken }).ask('book a tarpon charter in Islamorada Florida');
    assert.equal(reply.status, 200);
    assert.ok(reply.cards.length > 0);
    assert.ok(reply.cards.every((card) => card.tripRequest === undefined));
    assert.equal(tripEvent(reply.events), undefined);
    assert.doesNotMatch(reply.text, /trip request/);
  }
});

test('conversations are saved per exchange under one id, without anything that identifies the visitor', async () => {
  const saved: { id: string; path: string | undefined; turn: SavedTurn }[] = [];
  const ID = '0b7e3a52-93c1-4d6f-a1b2-c3d4e5f60718', NEXT = '1c8f4b63-a4d2-4e70-b2c3-d4e5f6071829';
  let issued = 0;
  for (const env of [SEARCH_MODE, ASSISTANT]) {
    saved.length = 0; issued = 0;
    const h = harness(env, 'default', { accepting, conversations: { save: async (id, path, turn) => { saved.push({ id, path, turn }); } }, newId: () => [ID, NEXT][issued++]! });
    const first = await h.ask('tarpon charters in Islamorada Florida', { path: '/florida', ip: '198.51.100.23' });
    assert.equal((first.events.find((event) => event.type === 'meta') as { conversation?: string }).conversation, ID);
    const second = await h.ask('book the first one for 2 people', { conversation: ID.toUpperCase(), history: [{ role: 'user', text: 'tarpon charters in Islamorada Florida' }, { role: 'assistant', text: first.text }] });
    assert.equal((second.events.find((event) => event.type === 'meta') as { conversation?: string }).conversation, ID, 'the panel\'s id is kept');
    await h.ask('redfish guides in Texas', { conversation: 'not-a-uuid' });
    assert.deepEqual(saved.map((item) => item.id), [ID, ID, NEXT], 'a bad id starts a new conversation');
    const turn = saved[0]!;
    assert.equal(turn.path, '/florida');
    assert.deepEqual(Object.keys(turn.turn).sort(), ['answer', 'at', 'cards', 'mode', 'outcome', 'question']);
    assert.equal(turn.turn.question, 'tarpon charters in Islamorada Florida');
    assert.equal(turn.turn.answer, first.text.slice(0, 4000) || turn.turn.answer);
    assert.equal(turn.turn.mode, env === ASSISTANT ? 'assistant' : 'search');
    assert.ok(turn.turn.cards.some((card) => card.endsWith(`(${KEY})`)));
    assert.doesNotMatch(JSON.stringify(saved), /198\.51\.100\.23|203\.0\.113|test-salt/, 'no IP address or salt is saved');
    assert.ok(JSON.stringify(turn.turn).length < 8000, 'fits the database limit');
  }
  // A failing or slow save never changes the reply; no save dependency means no id is issued.
  const failing = await harness(ASSISTANT, 'default', { conversations: { save: async () => { throw new Error('down'); } }, newId: () => ID }).ask('tarpon charters in Islamorada Florida');
  assert.equal(failing.status, 200); assert.ok(failing.cards.length > 0);
  const none = await harness(ASSISTANT).ask('tarpon charters in Islamorada Florida');
  assert.equal((none.events.find((event) => event.type === 'meta') as { conversation?: string }).conversation, undefined);
});

test('trip details are not search words: the same place is found with or without them', async () => {
  assert.equal(withoutTripDetails('tarpon charter in Islamorada Florida for 4 people on July 12, first time fishing'), 'tarpon charter in Islamorada Florida');
  assert.equal(withoutTripDetails('steelhead guides near Tillamook next weekend for 2'), 'steelhead guides near Tillamook');
  assert.equal(withoutTripDetails('tarpon guides in Florida'), 'tarpon guides in Florida', 'an ordinary question is untouched');
  assert.equal(withoutTripDetails('where may I fish for trout in Montana'), 'where may I fish for trout in Montana');
  for (const env of [SEARCH_MODE, ASSISTANT]) {
    const plain = await harness(env).ask('tarpon charters in Islamorada Florida');
    const detailed = await harness(env).ask('tarpon charters in Islamorada Florida for 4 people on July 12, first time fishing');
    assert.ok(detailed.cards.some((card) => card.key === KEY), detailed.cards.map((card) => card.key).join(', '));
    assert.doesNotMatch(detailed.text, /No published listing matched/);
    assert.deepEqual(detailed.cards.map((card) => card.key).slice(0, 3), plain.cards.map((card) => card.key).slice(0, 3));
  }
});
