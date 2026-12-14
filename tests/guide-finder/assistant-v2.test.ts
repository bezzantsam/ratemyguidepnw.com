// Guide Finder v2 (patch 17): Anthropic-only default, hard budget guards (daily request cap, monthly spend cap, kill switch,
// fallback to deterministic search), optional escalation, the checked /search link and follow-up chips, and the shape of the
// request sent to the Anthropic API. All offline: no key, no network (the provider's fetch is a stand-in).
import assert from 'node:assert/strict';
import test from 'node:test';
import { CEILING, DEFAULT_ESCALATION_MODEL, readConfig } from '../../lib/guide-finder/config';
import { PRICES, worstCaseUsd } from '../../lib/guide-finder/cost';
import { escalationCandidate, isMultiStep, multiStepSignals } from '../../lib/guide-finder/escalation';
import { buildExtras, MAX_FOLLOWUPS } from '../../lib/guide-finder/extras';
import { NOTICE } from '../../lib/guide-finder/handler';
import { SYSTEM_PROMPT } from '../../lib/guide-finder/prompt';
import type { StartRequest } from '../../lib/guide-finder/provider';
import { ProviderError } from '../../lib/guide-finder/provider';
import { ANTHROPIC_VERSION, AnthropicProvider } from '../../lib/guide-finder/provider-anthropic';
import { Limiter, MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import type { ScopedSource } from '../../lib/guide-finder/scoped';
import { TOOL_DEFS } from '../../lib/guide-finder/tools';
import macro from '../../lib/national-profiles/macro-regions.json';
import profiles from '../../lib/national-profiles/profiles-index.json';
import type { IndexedProfile, ScopedQuery } from '../../lib/scoped-search/core';
import { buildRecords, runScopedSearch, scopedUrl } from '../../lib/scoped-search/core';
import { interpretPhrase } from '../../lib/scoped-search/phrase';
import { ASSISTANT, SEARCH_MODE, harness } from './helpers';

const geo = { regions: macro.macro_regions, stateRegion: macro.states };
const directoryEntries = [
  { id: 'og-0000001', name: 'Dana Rivers', business: 'Lower Canyon Drift Co', states: ['Oregon'], href: '/guides/og-0000001', areas: ['North Coast'], advertisedSpecies: ['Steelhead', 'Chinook Salmon'] },
  { id: 'wa-001', name: 'Lee Harbor', business: 'Grays Harbor Example Charters', states: ['Washington'], href: '/washington/wa-001', areas: [], advertisedSpecies: ['Halibut'] },
];
const { records } = buildRecords(directoryEntries, profiles as unknown as IndexedProfile[], geo);
const scoped: ScopedSource = {
  geo,
  async run(query: ScopedQuery) { return runScopedSearch(records, geo, query); },
  async interpret(text: string) { return interpretPhrase(text, records, geo); },
};

const KEY = { ANTHROPIC_API_KEY: 'test-key-not-real' };
const LIVE: Record<string, string> = { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_IP_SALT: 'salt', ...KEY };
const MULTI = 'Compare tarpon guides in Islamorada with bonefish guides in Key West and plan a three day trip, then tell me which is better for beginners?';

// ---------- defaults and ceilings ----------

test('defaults: Anthropic Haiku 5.5, assistant off, kill switch off, conservative caps, escalation off', () => {
  const config = readConfig({ GUIDE_FINDER_ENABLED: 'true' });
  assert.equal(config.provider, 'anthropic');
  assert.equal(config.model, 'claude-haiku-5-5');
  assert.equal(config.searchOnly, 'assistant_off');
  assert.deepEqual([config.dailyBudgetUsd, config.monthlyBudgetUsd, config.globalDaily, config.ipDaily, config.ipPerMinute], [1, 15, 500, 20, 6]);
  assert.equal(config.escalate, false);
  assert.equal(config.escalationModel, DEFAULT_ESCALATION_MODEL);
  assert.equal(DEFAULT_ESCALATION_MODEL, 'claude-sonnet-5-5');
  // The two models the docs list, with the prices of the pricing page (checked 2026-12-07).
  assert.deepEqual([PRICES['claude-haiku-5-5']?.input, PRICES['claude-haiku-5-5']?.cacheWrite, PRICES['claude-haiku-5-5']?.cacheRead, PRICES['claude-haiku-5-5']?.output], [0.10, 0.125, 0.01, 0.50]);
  assert.deepEqual([PRICES['claude-sonnet-5-5']?.input, PRICES['claude-sonnet-5-5']?.cacheWrite, PRICES['claude-sonnet-5-5']?.cacheRead, PRICES['claude-sonnet-5-5']?.output], [2, 2.5, 0.10, 10]);
  // Env cannot lift a cap past its ceiling; a typo cannot remove one.
  const greedy = readConfig({ ...LIVE, GUIDE_FINDER_MONTHLY_BUDGET_USD: '99999', GUIDE_FINDER_ESCALATE_DAILY: '1e9', GUIDE_FINDER_GLOBAL_DAILY: '1e9' });
  assert.deepEqual([greedy.monthlyBudgetUsd, greedy.escalateDaily, greedy.globalDaily], [CEILING.monthlyBudgetUsd, CEILING.escalateDaily, CEILING.globalDaily]);
  assert.equal(readConfig({ ...LIVE, GUIDE_FINDER_MONTHLY_BUDGET_USD: 'abc' }).monthlyBudgetUsd, 15);
});

test('the key is only an environment variable name: a config with no key is search-only and carries no secret', () => {
  const config = readConfig({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true' });
  assert.equal(config.searchOnly, 'no_key');
  const keyed = readConfig({ ...LIVE, GUIDE_FINDER_COUNTER_STORE: 'memory' });
  assert.equal(keyed.searchOnly, undefined);
  assert.doesNotMatch(JSON.stringify(keyed), /test-key-not-real/, 'readConfig records only whether a key is present');
});

// ---------- budget guards ----------

test('monthly cap: reservations count against the UTC month, denial returns them, the next month reopens', async () => {
  let clock = Date.UTC(2026, 11, 6, 12, 0, 0);
  const store = new MemoryCounterStore(() => clock);
  const settings = { ipPerMinute: 60, ipDaily: 1000, globalDaily: 1000, dailyBudgetUsd: 100, monthlyBudgetUsd: 1, ipSalt: 's' };
  const limiter = new Limiter(store, settings, () => clock);
  const decisions = await Promise.all(Array.from({ length: 10 }, (_unused, n) => limiter.checkAssistant(`198.51.100.${n}`, 0.3)));
  assert.equal(decisions.filter((decision) => decision.allowed).length, 3);
  assert.ok(decisions.filter((decision) => !decision.allowed).every((decision) => !decision.allowed && decision.reason === 'monthly_budget'));
  assert.ok(Math.abs((await limiter.spentThisMonth()) - 0.9) < 1e-9, 'denied reservations are handed back');
  assert.ok(Math.abs((await limiter.spentToday()) - 0.9) < 1e-9, 'the day total is returned too');
  // Settling to the measured cost moves both totals.
  for (const decision of decisions) {
    if (decision.allowed) await limiter.settle(decision.reservation, 0.01);
  }
  assert.ok(Math.abs((await limiter.spentThisMonth()) - 0.03) < 1e-9);
  const next = await limiter.checkAssistant('198.51.100.99', 0.3);
  assert.ok(next.allowed);
  // Real spend at the ceiling closes the month even though each day is under its own budget...
  await limiter.settle(next.reservation, 0.98);
  assert.deepEqual(await limiter.checkAssistant('198.51.100.98', 0.3), { allowed: false, reason: 'monthly_budget' });
  clock = Date.UTC(2026, 11, 20, 0, 0, 1);
  assert.deepEqual(await limiter.checkAssistant('198.51.100.98', 0.3), { allowed: false, reason: 'monthly_budget' }, 'later in the same month');
  // ...until the UTC month rolls over.
  clock = Date.UTC(2027, 0, 1, 0, 0, 1);
  assert.equal(await limiter.spentThisMonth(), 0);
  assert.equal((await limiter.checkAssistant('198.51.100.98', 0.3)).allowed, true);
  assert.deepEqual(await new Limiter(store, { ...settings, monthlyBudgetUsd: 0 }, () => clock).checkAssistant('198.51.100.1', 0), { allowed: false, reason: 'budget' });
});

test('monthly cap through the handler: search mode answers, no provider is created, the notice says why', async () => {
  const h = harness({ ...ASSISTANT, GUIDE_FINDER_MONTHLY_BUDGET_USD: '0.5' });
  await h.store.add('gf:usdm:2026-12', 0.499, 3600); // spend already recorded this month by other instances
  const reply = await h.ask('walleye charter Devils Lake');
  assert.equal(reply.mode, 'search');
  assert.equal(reply.notice, NOTICE.limit);
  assert.ok(reply.cards.length > 0);
  assert.equal(h.lastLog().outcome, 'search_monthly_budget');
  assert.equal(h.providerRequests(), 0);
  assert.ok(Math.abs((await h.store.add('gf:usdm:2026-12', 0, 60)) - 0.499) < 1e-9, 'the denied reservation was returned');
});

test('a successful answer is settled to measured token cost in both the day and the month', async () => {
  const h = harness(ASSISTANT);
  const reserve = worstCaseUsd(h.config.model, h.config);
  const reply = await h.ask('charters in Key West');
  assert.equal(reply.mode, 'assistant');
  const logged = h.lastLog().est_usd as number;
  const day = await h.store.add('gf:usd:2026-12-06', 0, 60);
  const month = await h.store.add('gf:usdm:2026-12', 0, 60);
  assert.ok(logged > 0 && logged < reserve);
  assert.ok(Math.abs(day - logged) < 1e-5 && Math.abs(month - logged) < 1e-5, `day ${day} month ${month} logged ${logged}`);
});

test('daily request cap: the request after the cap is answered by search, with the limit notice', async () => {
  const h = harness({ ...ASSISTANT, GUIDE_FINDER_GLOBAL_DAILY: '2', GUIDE_FINDER_IP_DAILY: '50', GUIDE_FINDER_IP_PER_MINUTE: '60' });
  assert.equal((await h.ask('charters in Key West', { ip: '198.51.100.1' })).mode, 'assistant');
  assert.equal((await h.ask('charters in Key West', { ip: '198.51.100.2' })).mode, 'assistant');
  const third = await h.ask('charters in Key West', { ip: '198.51.100.3' });
  assert.equal(third.mode, 'search');
  assert.equal(third.notice, NOTICE.limit);
  assert.ok(third.cards.length > 0, 'the deterministic answer is still complete');
  assert.equal(h.lastLog().outcome, 'search_global_daily');
  assert.equal(h.providerRequests(), 2);
});

test('kill switch, missing key and a provider that errors all end in the same deterministic answer', async () => {
  const killed = harness({ ...ASSISTANT, GUIDE_FINDER_KILL: 'true' });
  const noKey = harness({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_COUNTER_STORE: 'memory' });
  const broken = harness(ASSISTANT, 'error');
  const plain = await harness(SEARCH_MODE).ask('walleye charter Devils Lake');
  for (const [h, outcome] of [[killed, 'search_killed'], [noKey, 'search_no_key'], [broken, 'fallback_unavailable']] as const) {
    const reply = await h.ask('walleye charter Devils Lake');
    assert.equal(reply.mode, 'search', outcome);
    assert.deepEqual(reply.cards.map((card) => card.key), plain.cards.map((card) => card.key), `${outcome}: same cards as plain search`);
    assert.equal(h.lastLog().outcome, outcome);
  }
  assert.equal(killed.providerRequests(), 0);
  assert.equal(noKey.providerRequests(), 0);
});

test('a request crossing New Year settles against the day and month that admitted it', async () => {
  const h = harness(ASSISTANT, 'default', { providerFor() {
    h.setClock(Date.UTC(2027, 0, 1, 0, 0, 1));
    return h.provider;
  } });
  h.setClock(Date.UTC(2026, 11, 31, 23, 59, 59));
  await h.store.add('gf:usd:2027-01-01', 0.25, 3600);
  await h.store.add('gf:usdm:2027-01', 0.25, 3600);
  assert.equal((await h.ask('charters in Key West')).mode, 'assistant');
  const cost = h.lastLog().est_usd as number;
  assert.ok(cost > 0);
  for (const key of ['gf:usd:2026-12-31', 'gf:usdm:2026-12']) {
    assert.ok(Math.abs(await h.store.add(key, 0, 60) - cost) < 1e-5, key);
  }
  for (const key of ['gf:usd:2027-01-01', 'gf:usdm:2027-01']) {
    assert.equal(await h.store.add(key, 0, 60), 0.25, key);
  }
});

test('one escalated request can use its cheaper model at a one-request quota', async () => {
  const h = harness({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_COUNTER_STORE: 'memory',
    GUIDE_FINDER_DAILY_BUDGET_USD: '0.05', GUIDE_FINDER_IP_DAILY: '1', GUIDE_FINDER_GLOBAL_DAILY: '1' });
  assert.equal((await h.ask(MULTI)).mode, 'assistant');
  assert.deepEqual(h.models, ['claude-haiku-5-5']);
  assert.equal(await h.store.add('gf:g:2026-12-06', 0, 60), 1);
  assert.equal((await h.ask(MULTI)).mode, 'search');
  assert.equal(h.lastLog().outcome, 'search_ip_daily');
  assert.equal((await h.ask(MULTI, { ip: '198.51.100.2' })).mode, 'search');
  assert.equal(h.lastLog().outcome, 'search_global_daily');
  assert.equal(h.providerRequests(), 1);
});

function failingOnTurn(failAt: number, kind: 'unavailable' | 'rate_limited' | 'aborted', script: 'tool-first' | 'default', accepted = false, env: Record<string, string> = PRICED) {
  const h = harness(env, script, { providerFor() {
    return { name: h.provider.name, model: h.provider.model, start(request) {
      const session = h.provider.start(request);
      let turns = 0;
      return { ...session, async next(options) {
        if (++turns === failAt) throw new ProviderError(kind, 'fixture', accepted);
        return session.next(options);
      } };
    } };
  } });
  return h;
}
const PRICED: Record<string, string> = { ...LIVE, GUIDE_FINDER_COUNTER_STORE: 'memory' };
const reservationUsd = (): number => worstCaseUsd('claude-haiku-5-5', readConfig(PRICED));

test('a call the provider accepted and then lost keeps the whole reservation as unknown spend: it may have billed tokens it never reported', async () => {
  const h = failingOnTurn(2, 'unavailable', 'tool-first', true);
  const reply = await h.ask('charters in Key West');
  assert.equal(reply.mode, 'search');
  assert.ok(reply.cards.length > 0);
  const log = h.lastLog();
  assert.equal(log.outcome, 'fallback_unavailable');
  assert.equal(log.model_calls, 1);
  const measured = log.est_usd as number;
  assert.ok(measured > 0);
  for (const key of ['gf:usd:2026-12-06', 'gf:usdm:2026-12']) {
    const held = await h.store.add(key, 0, 60);
    assert.ok(Math.abs(held - Math.max(measured, reservationUsd())) < 1e-5, `${key} keeps the whole reservation`);
  }
  assert.ok(Math.abs((await h.store.add('gf:unk:2026-12-06', 0, 60)) - Math.max(0, reservationUsd() - measured)) < 1e-5, 'only the part of the reservation above what was measured is held as unknown spend');
});

test('accepted-then-lost streams with no usage keep the reservation; every failure before acceptance, and an abort before the first byte, refund it', async () => {
  const dead = failingOnTurn(1, 'unavailable', 'default', true);
  assert.equal((await dead.ask('charters in Key West')).mode, 'search');
  assert.equal(dead.lastLog().outcome, 'fallback_unavailable');
  assert.ok(Math.abs((await dead.store.add('gf:usd:2026-12-06', 0, 60)) - reservationUsd()) < 1e-5);
  assert.ok(Math.abs((await dead.store.add('gf:unk:2026-12-06', 0, 60)) - reservationUsd()) < 1e-5, 'with nothing measured the whole reservation is unknown spend');
  const diedAborted = failingOnTurn(1, 'aborted', 'default', true);
  await diedAborted.ask('charters in Key West');
  assert.ok(Math.abs((await diedAborted.store.add('gf:usd:2026-12-06', 0, 60)) - reservationUsd()) < 1e-5, 'an abort after the provider accepted the call may still bill');
  // Not accepted: refused or unreachable connection, abort before the first byte, any HTTP error status.
  for (const [kind, note] of [['unavailable', 'connection failed'], ['aborted', 'client aborted'], ['rate_limited', 'HTTP 429']] as const) {
    const refunded = failingOnTurn(1, kind, 'default', false);
    await refunded.ask('charters in Key West');
    assert.equal(await refunded.store.add('gf:usd:2026-12-06', 0, 60), 0, `${note} billed nothing`);
    assert.equal(await refunded.store.add('gf:usdm:2026-12', 0, 60), 0, `${note} billed nothing this month`);
    assert.equal(await refunded.store.add('gf:unk:2026-12-06', 0, 60), 0, `${note} holds no unknown spend`);
  }
});

test('a rate_limit_error reported inside an accepted stream is possibly billed, unlike an HTTP 429', async () => {
  const inStream = failingOnTurn(1, 'rate_limited', 'default', true);
  await inStream.ask('charters in Key West');
  assert.equal(inStream.lastLog().outcome, 'fallback_rate_limited');
  assert.ok(Math.abs((await inStream.store.add('gf:usd:2026-12-06', 0, 60)) - reservationUsd()) < 1e-5);
  const http429 = failingOnTurn(1, 'rate_limited', 'default', false);
  await http429.ask('charters in Key West');
  assert.equal(await http429.store.add('gf:usd:2026-12-06', 0, 60), 0);
});

test('aborted requests and provider outages before acceptance never close the assistant', async () => {
  const env = { ...PRICED, GUIDE_FINDER_DAILY_BUDGET_USD: String(reservationUsd() * 2.5), GUIDE_FINDER_IP_DAILY: '500', GUIDE_FINDER_GLOBAL_DAILY: '500', GUIDE_FINDER_IP_PER_MINUTE: '500' };
  const h = failingOnTurn(1, 'unavailable', 'default', false, env);
  for (let n = 0; n < 40; n += 1) await h.ask('charters in Key West', { ip: `198.51.100.${(n % 200) + 1}` });
  assert.equal(h.providerRequests(), 40, 'every request still reaches the provider');
  assert.equal(await h.store.add('gf:usd:2026-12-06', 0, 60), 0);
  assert.notEqual(h.lastLog().outcome, 'search_budget');
});

test('spend held for lost accepted calls is bounded to a fraction of the day, logged when reached, and the cap is still never overspent', async () => {
  const daily = reservationUsd() * 20;
  const env = { ...PRICED, GUIDE_FINDER_DAILY_BUDGET_USD: String(daily), GUIDE_FINDER_IP_DAILY: '500', GUIDE_FINDER_GLOBAL_DAILY: '500', GUIDE_FINDER_IP_PER_MINUTE: '500' };
  const h = failingOnTurn(1, 'unavailable', 'default', true, env);
  for (let n = 0; n < 12; n += 1) await h.ask('charters in Key West', { ip: `198.51.100.${n + 1}` });
  const bound = daily * 0.1;
  const unknown = await h.store.add('gf:unk:2026-12-06', 0, 60);
  assert.ok(unknown <= bound + 1e-9, `unknown spend ${unknown} stays within ${bound}`);
  assert.ok(unknown > bound - reservationUsd() - 1e-9 || unknown >= bound - 1e-9, 'the bound is used, not skipped');
  assert.ok(h.logs.some(line => line.includes('guide_finder_unknown_spend_bound')), 'reaching the bound is logged');
  assert.ok(h.providerRequests() < 12, 'once the bound is reached the assistant is closed for the day and requests fall to plain search');
  assert.equal(h.lastLog().outcome, 'search_budget');
  const total = await h.store.add('gf:usd:2026-12-06', 0, 60);
  assert.ok(total <= daily + 1e-9, 'the daily cap is never exceeded');
  assert.ok(Math.abs(total - unknown) < 1e-5, 'only the held unknown spend remains counted');
});

test('a failed monthly reservation releases its confirmed daily debit', async () => {
  const backing = new MemoryCounterStore();
  const store = { kind: 'fixture', async add(key: string, amount: number, ttl: number) {
    if (key.startsWith('gf:usdm:') && amount > 0) throw new Error('fixture');
    return backing.add(key, amount, ttl);
  } };
  const h = harness(ASSISTANT, 'default', { store });
  assert.equal((await h.ask('charters in Key West')).mode, 'search');
  assert.equal(h.lastLog().outcome, 'search_limiter_down');
  assert.equal(h.providerRequests(), 0);
  assert.equal(await backing.add('gf:usd:2026-12-06', 0, 60), 0);
});

// ---------- escalation ----------

test('multi-step test is deterministic and conservative', () => {
  assert.equal(isMultiStep('steelhead near Tillamook'), false);
  assert.equal(isMultiStep('tarpon Florida Keys'), false);
  assert.equal(isMultiStep('Compare tarpon guides in Islamorada with bonefish in Key West'), false, 'one sign is not enough');
  assert.equal(isMultiStep(MULTI), true);
  assert.equal(isMultiStep('plan a 3 day trip and compare Kenai and Homer'), true);
  assert.equal(multiStepSignals('Which is better?'), 1);
  assert.equal(isMultiStep('compare them'), false);
  assert.equal(isMultiStep('compare them and plan a 2 day trip'), true);
});

test('escalation is off by default; with the flag only Anthropic, only a priced model, only a multi-step question', () => {
  const base = readConfig(LIVE);
  assert.equal(escalationCandidate(base, MULTI), undefined);
  const on = readConfig({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true' });
  assert.equal(escalationCandidate(on, MULTI), 'claude-sonnet-5-5');
  assert.equal(escalationCandidate(on, 'steelhead near Tillamook'), undefined);
  assert.equal(escalationCandidate(readConfig({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_ESCALATION_MODEL: 'claude-unknown-9' }), MULTI), undefined, 'a model with no price is never used');
  assert.equal(escalationCandidate(readConfig({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_ESCALATION_MODEL: 'claude-haiku-5-5' }), MULTI), undefined, 'same model: nothing to escalate to');
  const openai = readConfig({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'openai', OPENAI_API_KEY: 'x', GUIDE_FINDER_ESCALATE: 'true' });
  assert.equal(escalationCandidate(openai, MULTI), undefined, 'escalation never changes provider');
});

test('escalation through the handler: larger model asked for, reserved at its own price, logged; daily quota then default model', async () => {
  const h = harness({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_ESCALATE_DAILY: '1', GUIDE_FINDER_COUNTER_STORE: 'memory', GUIDE_FINDER_DAILY_BUDGET_USD: '5' });
  const simple = await h.ask('charters in Key West', { ip: '198.51.100.10' });
  assert.equal(simple.mode, 'assistant');
  assert.deepEqual(h.models, ['claude-haiku-5-5']);
  assert.notEqual(h.lastLog().escalated, true);
  const first = await h.ask(MULTI, { ip: '198.51.100.11' });
  assert.equal(first.mode, 'assistant');
  assert.deepEqual(h.models, ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.equal(h.lastLog().escalated, true);
  assert.ok(worstCaseUsd('claude-sonnet-5-5', h.config) > 15 * worstCaseUsd('claude-haiku-5-5', h.config), 'the reservation is the larger model\'s');
  // The quota of one escalation a day is used: the next multi-step question is answered by the default model, not refused.
  const second = await h.ask(MULTI, { ip: '198.51.100.12' });
  assert.equal(second.mode, 'assistant');
  assert.equal(h.models.at(-1), 'claude-haiku-5-5');
  assert.notEqual(h.lastLog().escalated, true);
});

test('escalation off: a multi-step question uses the default model', async () => {
  const h = harness({ ...LIVE, GUIDE_FINDER_COUNTER_STORE: 'memory' });
  await h.ask(MULTI);
  assert.deepEqual(h.models, ['claude-haiku-5-5']);
});

test('when the budget cannot hold the larger model\'s reservation the default model still answers', async () => {
  const h = harness({ ...LIVE, GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_COUNTER_STORE: 'memory', GUIDE_FINDER_DAILY_BUDGET_USD: '0.05' });
  assert.ok(worstCaseUsd('claude-sonnet-5-5', h.config) > 0.05 && worstCaseUsd('claude-haiku-5-5', h.config) < 0.05);
  const reply = await h.ask(MULTI);
  assert.equal(reply.mode, 'assistant');
  assert.deepEqual(h.models, ['claude-haiku-5-5']);
});

// ---------- the checked /search link and follow-up chips ----------

test('every answer carries the /search view of the same question, built by the site from the validated query', async () => {
  const h = harness(SEARCH_MODE, 'default', { scoped });
  const reply = await h.ask('steelhead in the Pacific Northwest');
  assert.ok(reply.searchLink, 'a link is offered');
  const { query } = await scoped.interpret!('steelhead in the Pacific Northwest');
  assert.equal(reply.searchLink.href, scopedUrl({ ...query, page: 1 }));
  assert.match(reply.searchLink.href, /^\/search\?scope=pacific-northwest&species=steelhead/);
  assert.match(reply.searchLink.label, /^See all [\d,]+ steelhead guides in the Pacific Northwest$/);
  // Same link in assistant mode.
  const assistant = await harness(ASSISTANT, 'default', { scoped }).ask('steelhead in the Pacific Northwest');
  assert.equal(assistant.searchLink?.href, reply.searchLink.href);
  // And the number in the label is what /search will show.
  const total = runScopedSearch(records, geo, query).total;
  assert.ok(reply.searchLink.label.includes(total.toLocaleString('en-US')));
});

test('follow-up chips: each has results in scope (checked by running it), none repeats the question, at most four', async () => {
  const extras = await buildExtras('steelhead in the Pacific Northwest', scoped);
  assert.ok(extras.followups.length > 0 && extras.followups.length <= MAX_FOLLOWUPS);
  const current = scopedUrl({ ...(await scoped.interpret!('steelhead in the Pacific Northwest')).query, page: 1 });
  const seen = new Set<string>();
  for (const chip of extras.followups) {
    const { query } = await scoped.interpret!(chip.question);
    const found = runScopedSearch(records, geo, query);
    assert.ok(found.total > 0, `${chip.question} has results`);
    assert.equal(found.total, chip.count, `${chip.question}: the chip's count is the search's count`);
    assert.ok(chip.label.endsWith(`(${chip.count.toLocaleString('en-US')})`));
    const url = scopedUrl({ ...query, page: 1 });
    assert.notEqual(url, current);
    assert.ok(!seen.has(url), 'no two chips lead to the same search');
    seen.add(url);
  }
  // A species with no listing in the scope is never a chip.
  assert.ok(!extras.followups.some((chip) => /tarpon/i.test(chip.question)), 'no tarpon in the Pacific Northwest');
});

test('no link and no chips where there is nothing honest to offer', async () => {
  for (const question of ['tarpon in the Bahamas', 'find me a guide', 'book me a trip with Marvin', 'what do you cover']) {
    const extras = await buildExtras(question, scoped);
    assert.deepEqual(extras.followups, [], question);
    assert.equal(extras.searchLink, undefined, question);
  }
  // Without the scoped source nothing is offered and nothing throws.
  assert.deepEqual(await buildExtras('steelhead in the Pacific Northwest', undefined), { followups: [] });
  const broken: ScopedSource = { geo, run: async () => { throw new Error('unreadable'); }, interpret: async () => { throw new Error('unreadable'); } };
  assert.deepEqual(await buildExtras('steelhead in the Pacific Northwest', broken), { followups: [] });
});

test('extras are sent after the cards in both modes, and a handler without the scoped source simply omits them', async () => {
  for (const env of [SEARCH_MODE, ASSISTANT]) {
    const reply = await harness(env, 'default', { scoped }).ask('steelhead in the Pacific Northwest');
    const types = reply.events.map((event) => event.type);
    assert.ok(types.indexOf('extras') > types.indexOf('cards') && types.indexOf('extras') < types.indexOf('done'), types.join(','));
    assert.ok(reply.followups.length > 0);
  }
  const bare = await harness(SEARCH_MODE).ask('steelhead in the Pacific Northwest');
  assert.equal(bare.searchLink, undefined);
  assert.deepEqual(bare.followups, []);
});

// ---------- output guard and refusals still hold ----------

test('citation guard: unknown refs and invented names drop out, links and prices are removed, cards come only from retrieved rows', async () => {
  const invent = await harness(ASSISTANT, 'invent', { scoped }).ask('charters in Key West');
  const retrievedKeys = new Set((await harness(SEARCH_MODE).ask('charters in Key West')).cards.map((card) => card.key));
  assert.ok(invent.cards.every((card) => retrievedKeys.has(card.key)), 'every card is a retrieved row');
  assert.doesNotMatch(invent.text, /\[L(?:9|99|\d{3,})\]/);
  const leak = await harness(ASSISTANT, 'leak', { scoped }).ask('charters in Key West');
  assert.doesNotMatch(leak.text, /https?:\/\/|www\.|\$\s?\d|@[\w-]+\.\w+|\d{3}[\s.-]\d{3}[\s.-]\d{4}/);
});

test('booking, contact and availability requests are refused in words and answered with the operator\'s card only', async () => {
  const h = harness(ASSISTANT, 'default', { scoped });
  const reply = await h.ask('Please book Sea Breeze Charters in Ilwaco for Saturday and email them my phone number');
  assert.match(reply.text, /cannot|can't|unable|not able/i);
  assert.ok(reply.cards.length <= 1);
});

// ---------- the request sent to Anthropic ----------

const request: StartRequest = {
  system: SYSTEM_PROMPT, tools: TOOL_DEFS, history: [], question: 'walleye charter Devils Lake', retrieved: '{"status":"ok","listings":[]}', maxOutputTokens: 800, effort: 'low',
};
function messageStream(): Response {
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 300, cache_creation_input_tokens: 4400, cache_read_input_tokens: 0, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello.' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ];
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('provider request shape: model, version, key header, cached system block, tools, no sampling parameters, key only from the environment variable', async () => {
  const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown>; raw: string }[] = [];
  const fakeFetch = async (url: string, init: { method: string; headers: Record<string, string>; body: string }): Promise<Response> => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown>, raw: init.body });
    return messageStream();
  };
  for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
    const provider = new AnthropicProvider(model, { fetch: fakeFetch, apiKey: () => 'test-key-not-real' });
    const step = await provider.start(request).next({ allowTools: true, onText: () => undefined });
    assert.equal(step.text, 'Hello.');
    assert.deepEqual(step.usage, { inputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 4400, outputTokens: 20 });
  }
  assert.equal(seen.length, 2);
  const [haiku, sonnet] = seen;
  assert.ok(haiku && sonnet);
  assert.equal(haiku.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(haiku.headers['x-api-key'], 'test-key-not-real');
  assert.equal(haiku.headers['anthropic-version'], ANTHROPIC_VERSION);
  assert.equal(ANTHROPIC_VERSION, '2026-10-21');
  assert.equal(haiku.body.model, 'claude-haiku-5-5');
  assert.equal(sonnet.body.model, 'claude-sonnet-5-5');
  assert.equal(haiku.body.stream, true);
  assert.equal(haiku.body.max_tokens, 800);
  assert.deepEqual(haiku.body.output_config, { effort: 'low' });
  // Prompt caching: one explicit breakpoint on the system block, which caches tools + system. The prefix is far above the 512-token minimum of these models.
  const system = haiku.body.system as { type: string; text: string; cache_control?: { type: string } }[];
  assert.equal(system.length, 1);
  assert.deepEqual(system[0]?.cache_control, { type: 'ephemeral' });
  assert.ok((system[0]?.text.length ?? 0) > 512 * 4);
  assert.equal((haiku.body.tools as unknown[]).length, TOOL_DEFS.length);
  assert.ok((haiku.body.tools as { name: string; input_schema: unknown }[]).every((tool) => tool.name && tool.input_schema));
  assert.deepEqual(haiku.body.tool_choice, { type: 'auto' });
  // The cached prefix is identical for both models' requests and across calls (same tools, same system).
  assert.equal(JSON.stringify(haiku.body.system), JSON.stringify(sonnet.body.system));
  assert.equal(JSON.stringify(haiku.body.tools), JSON.stringify(sonnet.body.tools));
  // Parameters the current models reject are not sent; the conversation ends on a user turn; the key is only in the header.
  for (const field of ['temperature', 'top_p', 'top_k', 'budget_tokens']) assert.ok(!(field in haiku.body), field);
  const messages = haiku.body.messages as { role: string }[];
  assert.equal(messages.at(-1)?.role, 'user');
  assert.ok(!haiku.raw.includes('test-key-not-real'));
});

test('provider: no key means no request; a rejected key, a rate limit and a server error are typed and never echo the response', async () => {
  let calls = 0;
  const counting = async (): Promise<Response> => { calls += 1; return new Response('{"error":{"message":"secret echo of the request"}}', { status: 401 }); };
  await assert.rejects(new AnthropicProvider('claude-haiku-5-5', { fetch: counting, apiKey: () => undefined }).start(request).next({ allowTools: true, onText: () => undefined }), (error: unknown) => error instanceof ProviderError && error.kind === 'not_configured');
  assert.equal(calls, 0, 'no request without a key');
  for (const [status, kind] of [[401, 'not_configured'], [429, 'rate_limited'], [529, 'unavailable']] as const) {
    const respond = async (): Promise<Response> => new Response('{"error":{"message":"secret echo of the request"}}', { status });
    await assert.rejects(
      new AnthropicProvider('claude-haiku-5-5', { fetch: respond, apiKey: () => 'k', retries: 0 }).start(request).next({ allowTools: true, onText: () => undefined }),
      (error: unknown) => error instanceof ProviderError && error.kind === kind && !/secret echo/.test(error.message),
    );
  }
});
