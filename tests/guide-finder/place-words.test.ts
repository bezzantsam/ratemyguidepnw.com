// Which words of a question are places: group size is not, fish and water phrases are not, and a state's name inside a
// longer place name ("Kentucky Lake") is not the state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import { plainSearch, searchAnswer } from '../../lib/guide-finder/engine';
import { MAX_LIMIT, getCatalog } from '../../lib/guide-finder/search';
import { interpretPhrase } from '../../lib/scoped-search/phrase';
import { scopeGeo, scopedRecords } from '../../lib/scoped-search/live';

const catalog = getCatalog();
const directory = new StubDirectoryAdapter();
const run = (question: string) => catalog.plainSearch(question, MAX_LIMIT);
const same = (question: string, plain: string): void => {
  const [asked, expected] = [run(question), run(plain)];
  assert.equal(asked.total, expected.total, question);
  assert.deepEqual(asked.rows.map((card) => card.key), expected.rows.map((card) => card.key), question);
};

test('group size is never a place word', () => {
  for (const [question, plain] of [
    ['halibut charter Homer Alaska for 6', 'halibut charter Homer Alaska'],
    ['halibut charter Homer Alaska for six', 'halibut charter Homer Alaska'],
    ['halibut charter Homer Alaska, party of 6', 'halibut charter Homer Alaska'],
    ['halibut charter Homer Alaska for 2 adults and 2 kids', 'halibut charter Homer Alaska'],
    ['6 of us want halibut in Homer Alaska', 'halibut in Homer Alaska'],
    ['striped bass Point Pleasant for 4', 'striped bass Point Pleasant'],
    ['family of 5 fishing Islamorada', 'family fishing Islamorada'],
    ['6 passenger charter Destin', 'charter Destin'],
  ] as const) {
    assert.equal(catalog.parseQuery(question).text, catalog.parseQuery(plain).text, question);
    same(question, plain);
  }
  assert.ok(run('halibut charter Homer Alaska for 6').total > 20);
});

test('durations and numbers in names and places stay search words', () => {
  assert.match(catalog.parseQuery('fishing for 4 hours in Destin').text ?? '', /4 hours/);
  assert.match(catalog.parseQuery('charter near Mile 7 Marina').text ?? '', /mile 7/);
  assert.match(catalog.parseQuery('walleye on 10 Mile Lake').text ?? '', /10 mile lake/);
});

test('a fish or water phrase is read whole, not left behind as a place word', () => {
  assert.equal(run('deep sea fishing Ocean City Maryland').total, run('fishing Ocean City Maryland').total);
  const sea = run('deep sea fishing Ocean City');
  assert.ok(sea.total >= run('fishing Ocean City Maryland').total, `${sea.total}`);
  for (const [question, fish] of [['speckled trout Galveston', 'speckled trout'], ['striped bass Point Pleasant', 'striped bass'], ['yellowtail Key West', 'yellowtail']] as const) {
    const text = catalog.parseQuery(question).text ?? '';
    assert.ok(text.includes(fish), `${question} -> ${text}`);
    assert.equal(run(question).species?.asked.length, 1, question);
  }
  assert.match(run('speckled trout Galveston').species!.asked[0]!, /speckled|spotted/i);
  assert.match(run('striped bass Point Pleasant').species!.asked[0]!, /strip/i);
  // Words that are not part of a recognised phrase are still filler.
  assert.equal(catalog.parseQuery('deep fishing spot near Destin').text, 'destin');
});

test('asking for a kind of trip with no place asks where', async () => {
  const result = await plainSearch(catalog, directory, 'deep sea fishing charters');
  assert.equal(result.status, 'needs_place');
});

test('"Kentucky Lake" is a lake, in two states, not every lake in Kentucky', () => {
  for (const question of ['crappie guide Kentucky Lake', 'Kentucky Lake', 'kids pontoon crappie trip Kentucky Lake in April']) {
    assert.equal(catalog.parseQuery(question).state, undefined, question);
    const result = run(question);
    assert.equal(result.status, 'ok', question);
    for (const card of result.rows) assert.match([card.name, card.region.title, ...card.locations.map((line) => line.value)].join(' | '), /kentucky(?: and barkley)? lake/i, `${question}: ${card.name}`);
  }
  const states = new Set<string>();
  for (const state of ['Kentucky', 'Tennessee']) if (catalog.search({ state, place: 'Kentucky Lake' }).total > 0) states.add(state);
  assert.equal(states.size, 2);
  assert.ok(run('Kentucky Lake').total > catalog.search({ state: 'Kentucky', place: 'Kentucky Lake' }).total);
});

test('a later mention of the state still sets it, and general phrases still mean the state', () => {
  for (const [question, state] of [
    ['crappie Kentucky Lake in Kentucky', 'Kentucky'], ['crappie Kentucky Lake Tennessee', 'Tennessee'], ['Virginia Beach Virginia', 'Virginia'],
    ['Michigan City Indiana', 'Indiana'], ['Texas lakes bass', 'Texas'], ['Colorado lake fishing', 'Colorado'], ['Ohio lake fishing', 'Ohio'],
    ['Virginia lake fishing', 'Virginia'], ['Utah lake trout', 'Utah'], ['Kentucky lakes', 'Kentucky'], ['Florida Keys tarpon', 'Florida'],
    ['Central Florida bass', 'Florida'], ['ice fishing Devils Lake North Dakota', 'North Dakota'], ['Devils Lake Wisconsin fishing', 'Wisconsin'],
    ['Devils Lake Oregon fishing', 'Oregon'], ['Walker Lake Nevada', 'Nevada'],
  ] as const) assert.equal(catalog.parseQuery(question).state, state, question);
  for (const question of ['Lake Michigan salmon', 'salmon on Lake Washington', 'Port Washington fishing', 'Mississippi Sound redfish', 'Colorado Springs fishing', 'Missouri River walleye']) {
    assert.equal(catalog.parseQuery(question).state, undefined, question);
  }
});

test('Devils Lake ice fishing finds the same guides however it is worded', async () => {
  const expected = run('Devils Lake North Dakota').total;
  assert.ok(expected >= 20, `${expected}`);
  for (const question of ['Devils Lake ice fishing', 'ice fishing Devils Lake North Dakota', 'Devils Lake ice fishing guide', 'ice fishing Devils Lake']) {
    assert.equal(run(question).total, expected, question);
    const answer = await searchAnswer(catalog, directory, question);
    assert.equal(answer.total, expected, question);
  }
});

test('/search reads the same words the same way', () => {
  const read = (text: string) => interpretPhrase(text, scopedRecords(), scopeGeo);
  assert.equal(read('halibut charter Homer Alaska for 6').query.q, 'homer');
  assert.equal(read('striped bass Point Pleasant for 4').query.q, 'point pleasant');
  assert.equal(read('Devils Lake ice fishing').query.q, 'devils lake');
});

test('a fish on a "Lake Something" is not a place called "<fish> Lake"', () => {
  for (const question of ['bass guide on Lake Lanier', 'striped bass guide on Lake Lanier', 'bass Lake Lanier']) {
    const result = run(question);
    assert.equal(result.species?.asked.length, 1, question);
    assert.ok(result.rows.length > 0 && result.rows.every((card) => card.state === 'Georgia'), question);
  }
  // Bass Lake itself is still a place.
  assert.match(catalog.search({ text: 'trout lake washington' }).message, /trout/i);
  for (const question of ['Bass Lake', 'fishing guide Bass Lake California']) assert.ok(run(question).rows.some((card) => /bass lake/i.test(card.locations.map((line) => line.value).join(' '))), question);
});
