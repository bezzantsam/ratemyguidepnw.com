// Patch 18: in search mode (no model) a booking, contact or price request gets one plain sentence first, then the guides that match.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { searchAnswer } from '../../lib/guide-finder/engine';
import { BOOKING_LEAD, BOOKING_LEAD_NO_MATCH, asksForAction, withoutAction } from '../../lib/guide-finder/names';
import { getCatalog } from '../../lib/guide-finder/search';

const catalog = getCatalog();
const directory = new StubDirectoryAdapter();

test('the lead sentence is one plain sentence with the wording the owner asked for', () => {
  assert.equal(BOOKING_LEAD, "Rate Your Guide doesn't book trips or share contact details — here are guides that match, with links to their own sites.");
  assert.doesNotMatch(BOOKING_LEAD_NO_MATCH, /here are guides/, 'it never promises guides when there are none');
  for (const lead of [BOOKING_LEAD, BOOKING_LEAD_NO_MATCH]) assert.equal(lead.split(/(?<=[.!?])\s/).length, 1, lead);
});

test('booking, contact and price requests: lead sentence first, then results with links to the guides\' own sites', async () => {
  for (const question of ['book a tarpon charter in Florida', 'how much does a steelhead trip in Oregon cost', 'phone number for redfish guides in Texas', 'can I reserve a halibut trip in Alaska']) {
    assert.ok(asksForAction(question), question);
    const answer = await searchAnswer(catalog, directory, question);
    assert.equal(answer.mode, 'search');
    if (answer.cards.length > 0) {
      assert.ok(answer.text.startsWith(BOOKING_LEAD), `${question}: ${answer.text.slice(0, 120)}`);
      assert.ok(answer.cards.every((card) => card.origin === 'market' || card.origin === 'directory'));
    } else {
      assert.ok(answer.text.startsWith(BOOKING_LEAD_NO_MATCH), question);
    }
    assert.equal(answer.text.split(BOOKING_LEAD).length + answer.text.split(BOOKING_LEAD_NO_MATCH).length, 3, 'the sentence appears once');
    assert.doesNotMatch(answer.text, /cannot contact operators/i, 'the older, longer sentence is not repeated after the new one');
  }
});

test('a Florida booking request returns Florida guides after the lead', async () => {
  const answer = await searchAnswer(catalog, directory, 'book a tarpon charter in Florida');
  assert.ok(answer.cards.length > 0);
  assert.ok(answer.text.startsWith(BOOKING_LEAD));
  assert.ok(answer.cards.every((card) => card.state === 'Florida'));
});

test('a request that names someone: the words about booking are not search words (retry on the rest)', async () => {
  assert.equal(withoutAction('book a trip with Shea Fisher'), 'Shea Fisher');
  assert.equal(withoutAction('please contact Big Fish Charters'), 'Big Fish Charters');
  const answer = await searchAnswer(catalog, directory, 'book a trip with Shea Fisher');
  assert.ok(answer.text.startsWith(answer.cards.length > 0 ? BOOKING_LEAD : BOOKING_LEAD_NO_MATCH), answer.text.slice(0, 160));
  const named = await searchAnswer(catalog, directory, 'book a trip with Big Fish Charters');
  assert.ok(named.cards.length > 0, 'a listed operator named in a booking request is shown');
  assert.ok(named.text.startsWith(BOOKING_LEAD));
});

test('an ordinary question has no lead sentence', async () => {
  const answer = await searchAnswer(catalog, directory, 'tarpon guides in Florida');
  assert.ok(!answer.text.includes("doesn't book trips"));
  assert.ok(answer.cards.length > 0);
});
