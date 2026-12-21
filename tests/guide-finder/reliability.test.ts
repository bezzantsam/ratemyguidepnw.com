import assert from 'node:assert/strict';
import test from 'node:test';
import { askFallbackQuery } from '../../lib/ask-anything/results';
import { parseScopedQuery, scopedUrl, resolveScope, singleStateName, DEFAULT_QUERY, MAX_SPECIES_CHOICES, hasMatchingRecord, nationalRecord, runScopedSearch, type CaptainFacts } from '../../lib/scoped-search/core';
import { scopedRecords, scopeGeo, searchScoped } from '../../lib/scoped-search/live';
import { interpretPhrase } from '../../lib/scoped-search/phrase';
import { createRatingBatcher } from '../../lib/state-page-ratings';
import { getCatalog } from '../../lib/guide-finder/search';
import { SEARCH_MODE, harness } from './helpers';

const records = scopedRecords();
const read = (text: string) => interpretPhrase(text, records, scopeGeo);

test('uppercase state suffixes distinguish namesakes, including when only statewide alternatives exist', () => {
  for (const [text, state] of [['Portland OR', 'Oregon'], ['Portland, ME', 'Maine'], ['Newport RI', 'Rhode Island'],
    ['Charleston SC', 'South Carolina'], ['Jacksonville NC', 'North Carolina'], ['Columbia SC', 'South Carolina']] as const) {
    const result = read(text);
    assert.equal(result.query.scope.name, state, text);
    const matches = searchScoped(result.query);
    assert.ok(matches.total > 0 && matches.rows.every(row => row.state === state), text);
    if (!result.query.q) assert.match(result.note ?? '', /No guide matched/);
  }
  assert.equal(read('find me trout in Oregon').query.scope.name, 'Oregon');
});

test('cities and compound place names survive state, country and species parsing', () => {
  for (const [text, state, q, species] of [
    ['Miami tarpon', 'Florida', 'miami', 'Tarpon'], ['East Chicago', 'Indiana', 'east chicago', ''],
    ['Panama City Beach', 'Florida', 'panama city beach', ''], ['Lake Ontario salmon', 'New York', 'lake ontario', 'Salmon (any)'],
    ['Cape Cod', 'Massachusetts', 'cape cod', ''], ['Cape Cod striped bass', 'Massachusetts', 'cape cod', 'Striped bass'],
    ['Chicago salmon charter on Lake Michigan', 'Illinois', 'chicago lake michigan', 'Salmon (any)'],
  ] as const) {
    const parsed = read(text);
    assert.equal(parsed.clean, true, text);
    assert.deepEqual([parsed.query.scope.name, parsed.query.q, parsed.query.species], [state, q, species]);
    assert.ok(searchScoped(parsed.query).total > 0);
  }
  assert.match(read('Ontario salmon').note ?? '', /no guides in Ontario/);
  assert.equal(read('chinook').query.species, 'Chinook salmon');
  assert.equal(read('rockfish California').query.species, 'Rockfish & cabezon');
});

test('a published vessel or captain is searchable without changing the primary card name', () => {
  for (const [text, name] of [['Reverie', "Peeler's Alaskan Experience"], ['F/V Cold Smoke', 'Fin & Fjord Adventures'],
    ['Billistic II', 'Blue Water Connection'], ['Tony Horsley', 'Bowed Up Fishing Charters']] as const) {
    const result = read(text);
    assert.ok(result.clean && result.query.q, text);
    assert.equal(searchScoped(result.query).rows[0]?.name, name, text);
  }
});

test('filter counts include published facts once per guide and keep the selection within the cap', () => {
  const row = nationalRecord({id: 'a', name: 'One', state: 'Maine', path: '/maine/a', species: ['Coho salmon']});
  const captain: CaptainFacts = {
    read: () => ({terms: [], rest: []}), has: () => false, vocabulary: new Set<string>(), reason: () => 'Chinook',
    species: () => [{group: 'Chinook salmon', fact: 'a'}, {group: 'Coho salmon', fact: 'b'}],
  };
  for (const species of ['Salmon (any)', 'Chinook salmon']) {
    const result = runScopedSearch([row], scopeGeo, {...DEFAULT_QUERY, species}, {captain});
    assert.equal(result.total, 1);
    for (const label of [species, 'Coho salmon', 'Chinook salmon']) {
      assert.equal(result.speciesChoices.find(choice => choice.label === label)?.count, 1, label);
    }
  }
  const choices = searchScoped({...DEFAULT_QUERY, species: 'Char'}).speciesChoices;
  assert.equal(choices.length, MAX_SPECIES_CHOICES);
  assert.ok(choices.some(choice => choice.label === 'Char'));
});

test('a phrase existence check stops on its first match and respects the filters', () => {
  const row = records[0]!;
  const later = {...row, get hay(): string { throw Error('read beyond first match'); }};
  assert.equal(hasMatchingRecord([row, later], scopeGeo, {...DEFAULT_QUERY, q: row.hay.split(' ')[0]!}), true);
  assert.equal(hasMatchingRecord([row], scopeGeo, {...DEFAULT_QUERY, q: 'never-present-zzzz'}), false);
});

test('an old ratings batch cannot undo moderation or drop unaffected cards', async () => {
  type Values = Map<string, {count: number; averageQuality: number}>;
  for (const fail of [false, true]) {
    const flush: (() => void)[] = [], finish: ((data: Values) => void)[] = [], reject: (() => void)[] = [];
    const seen: [string, number | undefined][] = [];
    const batch = createRatingBatcher(() => new Promise<Values>((resolve, no) => {
      finish.push(resolve);
      reject.push(() => no(Error('late failure')));
    }), (id, rating) => seen.push([id, rating?.count]), task => flush.push(task));
    batch.request(['a', 'b']);
    flush.shift()!();
    batch.refresh(['a']);
    flush.shift()!();
    finish[1]!(new Map([['a', {count: 2, averageQuality: 4}]]));
    await Promise.resolve();
    if (fail) reject[0]!();
    else finish[0]!(new Map([['a', {count: 1, averageQuality: 3}], ['b', {count: 3, averageQuality: 5}]]));
    await Promise.resolve();
    assert.deepEqual(seen, [['a', 2], ['b', fail ? undefined : 3]]);
  }
});

test('a queued moderation refresh invalidates an outstanding response before flush', async () => {
  const flush: (() => void)[] = [];
  const seen: string[] = [];
  const batch = createRatingBatcher(async () => new Map(), id => seen.push(id), task => flush.push(task));
  batch.request(['a', 'b']);
  flush.shift()!();
  batch.refresh(['a']);
  await Promise.resolve();
  assert.deepEqual(seen, ['b']);
  flush.shift()!();
  await Promise.resolve();
  assert.deepEqual(seen, ['b', 'a']);
});

test('a failed plain search ends with a readable response', async () => {
  const catalog = new Proxy(getCatalog(), {get(target, key) {
    if (key === 'parseQuery') return () => { throw Error('fixture failure'); };
    return Reflect.get(target, key);
  }});
  const h = harness(SEARCH_MODE, 'default', {catalog});
  const answer = await h.ask('charters in Key West');
  assert.equal(h.lastLog().outcome, 'error');
  assert.ok(answer.reset);
  assert.match(answer.text, /try again/);
  assert.equal(answer.events.at(-1)?.type, 'done');
});

test('a single-state region carries page context and takes precedence when explicitly named', () => {
  const page = resolveScope('Oregon', scopeGeo)!;
  for (const name of ['Alaska', 'Hawaii', 'California']) {
    const scope = resolveScope(name, scopeGeo)!;
    assert.equal(singleStateName(scope), name);
    const question = 'Who takes kids in ' + name + '?';
    assert.equal(askFallbackQuery(read(question).query, page, question).scope.name, name);
    assert.equal(askFallbackQuery(DEFAULT_QUERY, page, 'Who takes kids here?', {placeScope: scope}).scope.name, name);
  }
  assert.equal(singleStateName(resolveScope('Pacific Northwest', scopeGeo)!), undefined);
});

test('a long shared query never breaks canonical metadata at an emoji boundary', () => {
  for (const length of [78, 79]) {
    const {query} = parseScopedQuery({q: 'x'.repeat(length) + '🎣'}, scopeGeo);
    assert.equal(query.q, 'x'.repeat(length) + (length === 78 ? '🎣' : ''));
    assert.equal(new URL(scopedUrl(query), 'https://example.invalid').searchParams.get('q'), query.q);
  }
});

test('a Great Lake or Cape Cod must match as a place, even across multiple states', () => {
  for (const [text, place] of [['walleye Lake Erie', 'lake erie'], ['Cape Cod striped bass', 'cape cod']] as const) {
    const matches = new Set(searchScoped(read(text).query).ids);
    assert.ok(matches.size > 0);
    for (const row of records) if (matches.has(row.id)) assert.ok((' ' + row.hay + ' ').includes(' ' + place + ' '), row.name);
  }
});

test('an Idaho search uses the Idaho card facts after deduplication with Oregon', () => {
  const scope = resolveScope('Idaho', scopeGeo)!;
  const query = {...DEFAULT_QUERY, scope, species: 'Rainbow trout', water: 'Fly and wade water'};
  const result = searchScoped(query);
  const id = 'OG.0001277';
  assert.equal(result.ids.filter(key => key === id).length, 1);
  assert.ok(!result.ids.includes('id-helfrich-river-outfitters'));
  const original = records.find(record => record.id === id)!;
  assert.ok(hasMatchingRecord([original], scopeGeo, query));
  assert.ok(!hasMatchingRecord([original], scopeGeo, {...query, scope: resolveScope('Oregon', scopeGeo)!}));
  assert.ok(!original.species.includes('Rainbow trout'));
});
