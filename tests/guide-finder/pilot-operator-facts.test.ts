import test from 'node:test';
import assert from 'node:assert/strict';
import { operatorFacts, withPilotOperatorFacts } from '../../lib/guide-finder/pilot-operator-facts';
import { conversationSearch } from '../../lib/guide-finder/conversation';
import { runAssistant } from '../../lib/guide-finder/engine';
import { CardRegistry, executeTool, renderForModel } from '../../lib/guide-finder/tools';
import { getCatalog } from '../../lib/guide-finder/search';
import { StubDirectoryAdapter } from '../../lib/guide-finder/directory-adapter';
import type { Provider, StartRequest } from '../../lib/guide-finder/provider';
import { ZERO_USAGE } from '../../lib/guide-finder/cost';
const catalog = getCatalog(), directory = new StubDirectoryAdapter();
const hunter = catalog.cardByKey('alabama/al-sea-hunter')!;
const lady = catalog.cardByKey('alabama/al-zekes-lady')!;

test('real listings, get_guide and guide_facts shapes preserve exact vessel evidence', async () => {
  const registry = new CardRegistry();
  const initial = JSON.parse(withPilotOperatorFacts(renderForModel({ status: 'ok', message: 'Fixture', rows: [lady, hunter], total: 2 }, registry), registry));
  assert.deepEqual(initial.operatorFacts.map((row: { ref: string }) => row.ref), ['L1', 'L2']);
  assert.equal(initial.operatorFacts[0].structured.maxPassengers, 45);
  assert.equal(initial.operatorFacts[0].structured.overnight, false);
  assert.equal(initial.operatorFacts[1].structured.maxPassengers, 26);
  assert.equal(initial.operatorFacts[1].structured.overnight, true);
  assert.equal(initial.operatorFacts[1].structured.species, undefined);
  assert.ok(!JSON.stringify(initial.operatorFacts).includes('https:'));
  const detail = await executeTool({ id: 'd', name: 'get_guide', input: { ref: 'L2' } }, { catalog, directory, registry });
  assert.equal(JSON.parse(withPilotOperatorFacts(detail.content, registry)).operatorFacts[0].ref, 'L2');
  const facts = await executeTool({ id: 'f', name: 'guide_facts', input: { ref: 'L1', query: 'overnight' } }, { catalog, directory, registry });
  assert.equal(JSON.parse(facts.content).operatorFacts[0].structured.overnight, false);
  assert.equal(registry.get('L1')?.operatorEvidence?.url, operatorFacts(lady)?.url);
  const complete = await executeTool({ id: 'all', name: 'guide_facts', input: { ref: 'L2', query: '' } }, { catalog, directory, registry, operatorFacts: { guide: [{ id: 'al-sea-hunter', name: 'Sea Hunter', state: 'Alabama', path: '/alabama/al-sea-hunter', place: 'Orange Beach', summary: 'Snapper', e: { 'species:snapper': [0, 739962] } }], urls: [operatorFacts(hunter)!.url], index: { 'species:snapper': [0] }, words: { snapper: ['species:snapper'] }, placeNames: ['Orange Beach'] } });
  const body = JSON.parse(complete.content);
  assert.ok(body.records.length > 0, 'national website facts survive pilot augmentation');
  assert.ok(body.records[0].facts.some((fact: {evidence_url: string}) => fact.evidence_url));
  assert.equal(body.operatorFacts[0].structured.maxPassengers, 26);
  assert.ok(Buffer.byteLength(complete.content, 'utf8') <= 5000);
});

test('refs in prose, old results and malformed payloads never attach pilot evidence', () => {
  const registry = new CardRegistry(); registry.add(lady); registry.add(hunter);
  for (const raw of ['error', '[]', 'null', '42', '{"message":"L1"}', '{"listings":[{"ref":"L20"}]}', '{"ref":"L0"}', '{"nested":{"ref":"L1"}}']) {
    assert.equal(withPilotOperatorFacts(raw, registry), raw);
  }
  assert.equal(operatorFacts({ ...hunter, key: 'florida/al-sea-hunter' }), undefined);
  assert.equal(operatorFacts({ ...hunter, origin: 'directory' }), undefined);
  const one = JSON.parse(withPilotOperatorFacts('{"records":[{"ref":"L2"}]}', registry));
  assert.deepEqual(one.operatorFacts.map((row: {ref: string}) => row.ref), ['L2']);
});

test('only user preferences carry forward; changed location, party and species replace earlier values', () => {
  const history = [{ role: 'user' as const, text: 'Compare "Sea Hunter" and "Zeke’s Lady" in Orange Beach for 20 people for red snapper' },
    { role: 'assistant' as const, text: 'Made up facts for 99 people [L88].' }];
  const followup = conversationSearch('What about overnight?', history, catalog);
  assert.equal(followup.preferences.partySize, 20);
  assert.ok(followup.preferences.species?.some(s => /snapper/i.test(s)));
  assert.equal(followup.preferences.overnight, true);
  assert.match(followup.question, /Sea Hunter/);
  assert.match(followup.question, /Orange Beach/i);
  assert.ok(!followup.question.includes('L88'));
  const change = conversationSearch('Instead in Florida for 30 people for tarpon', history, catalog);
  assert.equal(change.preferences.partySize, 30);
  assert.equal(change.preferences.state, 'Florida');
  assert.deepEqual(change.preferences.species, ['Tarpon']);
  assert.equal(change.preferences.operators, undefined);
  assert.ok(!change.question.includes('Sea Hunter'));
  const unknown = conversationSearch('Instead near Omaha for 25 people', history, catalog);
  assert.equal(unknown.preferences.place?.toLowerCase(), 'omaha');
  assert.equal(unknown.preferences.operators, undefined);
  assert.ok(!unknown.question.includes('Orange Beach'));
  const hours = conversationSearch('A 6-hour trip', history, catalog);
  assert.equal(hours.preferences.partySize, 20);
  assert.equal(hours.preferences.durationHours, 6);
  const reset = conversationSearch('Start over, guides in Alaska', history, catalog);
  assert.equal(reset.preferences.partySize, undefined);
  assert.equal(reset.preferences.species, undefined);
});

test('offline three-turn journey resolves a 30-person party and the selected boat’s overnight policy', async () => {
  const requests: StartRequest[] = [];
  const provider: Provider = { name: 'fixture', model: 'fixture', start(request) {
    const stage = requests.length;
    requests.push(request);
    const payload = JSON.parse(request.retrieved!);
    const facts = payload.operatorFacts as Array<{ ref: string; structured: { maxPassengers: number; overnight: boolean } }>;
    const ladyFact = facts.find(fact => fact.structured.maxPassengers === 45);
    const hunterFact = facts.find(fact => fact.structured.maxPassengers === 26);
    assert.ok(ladyFact && hunterFact, 'both exact boats reach the provider');
    if (stage > 0) assert.equal(payload.angler_preferences.partySize, 30);
    const suitable = facts.filter(fact => fact.structured.maxPassengers >= 30);
    assert.deepEqual(suitable.map(fact => fact.ref), [ladyFact.ref]);
    const text = [
      `The operator advertises capacity of up to 26 for Sea Hunter [${hunterFact.ref}] and 45 for Zeke’s Lady [${ladyFact.ref}].`,
      `Zeke’s Lady has the advertised capacity for 30 [${ladyFact.ref}].`,
      `The operator lists no overnight trips for Zeke’s Lady [${ladyFact.ref}].`,
    ][stage]!;
    if (stage === 2) {
      assert.equal(payload.angler_preferences.overnight, true);
      assert.equal(suitable[0]?.structured.overnight, false);
      assert.match(request.history.at(-1)?.text ?? '', /Zeke’s Lady/);
    }
    return { async next({onText}) { onText(text); return { text, toolCalls: [], usage: ZERO_USAGE, stop: 'end' }; }, addToolResults() {} };
  }};
  const history: Array<{role: 'user' | 'assistant'; text: string}> = [];
  for (const question of ['Compare "Sea Hunter" and "Zeke’s Lady" in Orange Beach', 'We have 30 people. Which fits?', 'Can that boat go overnight?']) {
    const answer = await runAssistant({
      provider, catalog, directory, question, history,
      config: { preRetrieve: true, maxOutputTokens: 800, maxToolRounds: 2, maxToolCallsPerRound: 3, effort: 'none' }, onText() {},
    });
    assert.equal(answer.modelCalls, 1);
    assert.equal(answer.toolCalls, 0);
    assert.ok(answer.cards.every(card => card.operatorEvidence?.checked === '2026-12-12'));
    assert.ok(answer.links.some(link => link.href === operatorFacts(lady)?.url));
    if (history.length === 0) assert.ok(answer.links.some(link => link.href === operatorFacts(hunter)?.url));
    else assert.deepEqual(answer.cards.map(card => card.key), [lady.key]);
    history.push({ role: 'user', text: question }, { role: 'assistant', text: answer.text });
  }
  assert.equal(requests.length, 3);
});
