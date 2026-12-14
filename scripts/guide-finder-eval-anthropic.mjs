#!/usr/bin/env node
// Guide Finder evaluation against the Anthropic API (patch 17).
//
//   ANTHROPIC_API_KEY=<key> node scripts/guide-finder-eval-anthropic.mjs --spend-cap-usd 2 [--set 60|300|both] [options]
//
// It drives the real request handler (validation, limiter, pre-retrieval, tool loop, output guard, card resolution)
// with AnthropicProvider, over the site's own Oregon / Washington directory and the national index, on the 60-question
// set (eval/guide-finder/questions-60.json) and the 300-question set (questions-300.json) that scored luna 283/300 and
// terra 284/300 on OpenAI before the pipeline defects were fixed.
//
// SAFETY
//   * It refuses to start without --spend-cap-usd <number>. The cap is enforced on measured token usage: before every model
//     call the worst case of that call is added to what has been spent, and a call that could pass the cap is not made
//     (the question then falls back to search mode and is scored as a fallback). A run therefore stops at the cap, not after it.
//   * The key is read only from the ANTHROPIC_API_KEY environment variable of this process. It is never printed, never written
//     to the output files (output is scanned for key-shaped strings before it is written) and never sent anywhere but api.anthropic.com
//     (--base-url accepts only http://127.0.0.1 or http://localhost, for the offline test server).
//   * --dry-run prints the plan and the worst-case spend bound without a key and without a network call.
//   * --simulate runs the WHOLE pipeline (handler, limiter, request building, stream parsing, tool loop, metering, spend cap, ledger, scoring)
//     against a simulated Anthropic endpoint (scripts/guide-finder-eval-simulator.mjs): no key is read, no network is used, nothing is billed.
//     Costs in a simulated run are estimates from simulated token counts: use it to prove the harness, never to price the product.
//     --simulate-flaw wrong-species makes the simulated model claim a fish the listing does not publish, to prove the factual scorer fails it.
//
// OPTIONS
//   --set 60|300|named|both|all   question set (default both = 60 + 300; named = the 11 named-operator benchmark questions; all = all three)
//   --model <id>            claude-haiku-5-5 (default) or claude-sonnet-5-5
//   --escalate              also turn on escalation to claude-sonnet-5-5 for clearly multi-step questions
//   --concurrency <1..3>    default 2 (the first question runs alone, to write the prompt cache)
//   --only m001,q03         run only these ids
//   --effort none|low|medium  default low
//   --out <dir>             default ./eval-results/guide-finder/<UTC timestamp>
//   --dry-run               plan only
//
// SCORING: the deterministic checks of the earlier evaluation (citations, cards drawn from retrieved rows, forbidden prose,
// verified-framing, per-question expectations). The earlier 283/300 and 284/300 also included reading about 130 answers by hand
// and a second model as judge; neither is done here, so read failures-<set>.txt before comparing scores.
import { createRequire } from 'node:module';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at === -1 ? fallback : (argv[at + 1] ?? fallback); };
const has = (name) => argv.includes(`--${name}`);
const refuse = (message) => { console.error(`guide-finder-eval-anthropic: ${message}`); process.exit(2); };

// ---------------------------------------------------------------- arguments (checked before anything is read or built)
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'];
const capText = flag('spend-cap-usd', undefined);
if (capText === undefined || String(capText).startsWith('--')) refuse('refusing to run without --spend-cap-usd <dollars> (for example --spend-cap-usd 2). The cap is a hard stop on measured token cost.');
const cap = Number(capText);
if (!Number.isFinite(cap) || cap <= 0 || cap > 500) refuse(`--spend-cap-usd must be a number above 0 and at most 500 (got "${capText}")`);
const model = flag('model', 'claude-haiku-5-5');
if (!MODELS.includes(model)) refuse(`--model must be one of ${MODELS.join(', ')}`);
const setName = flag('set', 'both');
if (!['60', '300', 'named', 'both', 'all'].includes(setName)) refuse('--set must be 60, 300, named, both or all');
const concurrency = Math.max(1, Math.min(3, Math.floor(Number(flag('concurrency', '2')) || 2)));
const effort = flag('effort', 'low');
if (!['none', 'low', 'medium'].includes(effort)) refuse('--effort must be none, low or medium');
const only = flag('only', '') ? new Set(String(flag('only', '')).split(',')) : undefined;
const escalate = has('escalate');
const dryRun = has('dry-run');
const simulate = has('simulate');
const flaw = flag('simulate-flaw', undefined);
if (flaw !== undefined && (!simulate || flaw !== 'wrong-species')) refuse('--simulate-flaw wrong-species is only valid together with --simulate');
if (simulate && dryRun) refuse('--dry-run (plan only) and --simulate (full run, simulated provider) are different modes; use one');
const baseUrl = flag('base-url', 'https://api.anthropic.com');
if (baseUrl !== 'https://api.anthropic.com' && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(baseUrl)) refuse('--base-url is only accepted for http://127.0.0.1 or http://localhost (the offline test server)');
const KEY_NAME = 'ANTHROPIC_API_KEY';
// A simulated run never reads the key, even if one is set in the shell.
const apiKey = simulate ? '' : (process.env[KEY_NAME] ?? '').trim();
if (!dryRun && !simulate && !apiKey) refuse(`${KEY_NAME} is not set in this shell, so nothing was run. Set it for this command only (see GO-LIVE-ASSISTANT.md). This script does not look anywhere else for a key.`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(flag('out', path.join(process.cwd(), 'eval-results', 'guide-finder', stamp)));
const sets = setName === 'both' ? ['60', '300'] : setName === 'all' ? ['60', '300', 'named'] : [setName];
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const questionsOf = (set) => readJson(path.join(root, 'eval', 'guide-finder', `questions-${set}.json`));

// ---------------------------------------------------------------- build the application modules (types stripped, nothing else changed)
const require = createRequire(import.meta.url);
const ts = require('typescript');
// Built inside the application folder (not the system temp folder) so that the packages the site's modules import resolve from its node_modules. Removed on exit.
const build = mkdtempSync(path.join(root, '.eval-build-'));
process.on('exit', () => { try { rmSync(build, { recursive: true, force: true }); } catch { /* best effort */ } });
const done = new Set();
const SPECIFIER = /((?:^|[\s;}])(?:import|export)\s*(?:[^'"()]*?\sfrom\s*)?)(['"])([^'"\n]+)\2/g;
const outPath = (file) => path.join(build, path.relative(root, file).replace(/\.tsx?$/, '.js'));
function resolveImport(fromFile, specifier) {
  const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(fromFile), specifier) : undefined;
  if (!base) return undefined;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.json`, path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && !path.basename(candidate).startsWith('.env')) { try { readFileSync(candidate); return candidate; } catch { /* a directory */ } }
  }
  throw new Error(`cannot resolve ${specifier} from ${path.relative(root, fromFile)}`);
}
function visit(file) {
  if (done.has(file)) return;
  done.add(file);
  const target = outPath(file);
  mkdirSync(path.dirname(target), { recursive: true });
  if (file.endsWith('.json')) { copyFileSync(file, target); return; }
  let code = readFileSync(file, 'utf8');
  if (/\.tsx?$/.test(file)) code = ts.transpileModule(code, { fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, isolatedModules: true } }).outputText;
  code = code.replace(SPECIFIER, (whole, head, quote, specifier) => {
    const resolved = resolveImport(file, specifier);
    if (!resolved) return whole;
    visit(resolved);
    let relative = path.relative(path.dirname(target), outPath(resolved)).split(path.sep).join('/');
    if (!relative.startsWith('.')) relative = `./${relative}`;
    return `${head}${quote}${relative}${quote}${resolved.endsWith('.json') ? " with { type: 'json' }" : ''}`;
  });
  code = code.replace(/ with \{ type: 'json' \}(\s*with\s*\{[^}]*\})/g, '$1');
  writeFileSync(target, code);
}
for (const entry of ['handler', 'config', 'rate-limit', 'provider-anthropic', 'directory-live', 'directory-adapter', 'engine', 'search', 'cost'].map((name) => path.join(root, 'lib', 'guide-finder', `${name}.ts`))) visit(entry);
const load = (file) => import(pathToFileURL(path.join(build, 'lib', 'guide-finder', file)).href);
const { simulatedFetch } = await import(pathToFileURL(path.join(root, 'scripts', 'guide-finder-eval-simulator.mjs')).href);
const { factChecks } = await import(pathToFileURL(path.join(root, 'scripts', 'guide-finder-eval-facts.mjs')).href);
const simulated = simulate ? simulatedFetch({ ...(flaw ? { flaw } : {}) }) : undefined;
const { createHandler, cleanText } = await load('handler.js');
const { readConfig } = await load('config.js');
const { Limiter, MemoryCounterStore } = await load('rate-limit.js');
const { AnthropicProvider } = await load('provider-anthropic.js');
const { createLiveSite } = await load('directory-live.js');
const { SiteDirectoryAdapter } = await load('directory-adapter.js');
const { plainSearch } = await load('engine.js');
const { getCatalog } = await load('search.js');
const { PRICES, estimateCost, worstCaseUsd, RESERVE_INPUT_TOKENS_PER_CALL } = await load('cost.js');
for (const id of MODELS) if (!PRICES[id]) refuse(`no price for ${id} in lib/guide-finder/cost.ts`);

const catalog = getCatalog();
const directory = new SiteDirectoryAdapter(createLiveSite(() => ({})));
const config = readConfig({
  GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'anthropic', GUIDE_FINDER_MODEL: model, [KEY_NAME]: apiKey || 'dry-run',
  GUIDE_FINDER_COUNTER_STORE: 'memory', GUIDE_FINDER_IP_PER_MINUTE: '60', GUIDE_FINDER_IP_DAILY: '200', GUIDE_FINDER_GLOBAL_DAILY: '20000',
  GUIDE_FINDER_DAILY_BUDGET_USD: '25', GUIDE_FINDER_MONTHLY_BUDGET_USD: '500', GUIDE_FINDER_EFFORT: effort,
  ...(escalate ? { GUIDE_FINDER_ESCALATE: 'true', GUIDE_FINDER_ESCALATE_DAILY: '500' } : {}),
});
if (!dryRun && config.searchOnly) refuse(`the configuration would not call the model (${config.searchOnly})`);

// Worst case of ONE model call: the input reserve of the budget guard at the cache-write rate plus the output cap. A call is made only if spent + this fits in the cap.
const callWorst = (id) => (RESERVE_INPUT_TOKENS_PER_CALL * PRICES[id].cacheWrite + config.maxOutputTokens * PRICES[id].output) / 1e6;
const questionWorst = worstCaseUsd(model, config);
const total = sets.reduce((sum, set) => sum + questionsOf(set).filter((question) => !only || only.has(question.id)).length, 0);
if (simulate) console.log('SIMULATED RUN: no key is read, no network request is made, nothing is billed. Costs below are estimates from simulated token counts.');
console.log(`plan: model ${model}${escalate ? ' (+ escalation to claude-sonnet-5-5)' : ''}, sets ${sets.join(' + ')}, ${total} questions, concurrency ${concurrency}, effort ${effort}`);
console.log(`spend cap: $${cap.toFixed(2)} (hard stop on measured usage). Worst case of one question at the configured caps: $${questionWorst.toFixed(4)}; of one model call: $${callWorst(model).toFixed(4)}. All ${total} questions at the worst case would be $${(total * questionWorst).toFixed(2)}; the expected cost is far lower (see GO-LIVE-ASSISTANT.md).`);
if (dryRun) { console.log('dry run: no request was made and no key was used.'); process.exit(0); }
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- metering
const redact = (text) => String(text).replace(/sk-ant-[A-Za-z0-9_-]{6,}/g, '[redacted key]').replace(new RegExp(apiKey.length > 8 ? apiKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '(?!)', 'g'), '[redacted key]');
const money = { spent: 0, reserved: 0, calls: 0, stopped: false };
const usageCost = (id, usage) => estimateCost(id, { inputTokens: usage.input, cacheReadTokens: usage.cache_read, cacheWriteTokens: usage.cache_write, outputTokens: usage.output }).usd;

function meteredFetch(calls, t0) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    const worst = callWorst(body.model in PRICES ? body.model : model);
    if (money.spent + money.reserved + worst > cap) {
      money.stopped = true;
      throw new Error('spend cap reached');
    }
    money.reserved += worst;
    const started = performance.now();
    const call = { n: calls.length + 1, model: body.model, start_ms: Math.round(started - t0), tool_choice: body.tool_choice?.type, messages: body.messages.length };
    calls.push(call);
    if (call.n === 1) call.user_message = String(body.messages.at(-1)?.content ?? '');
    // Tool results sent back on this call (what the model was shown beyond the first message).
    call.tool_results = body.messages.at(-1)?.role === 'user' && Array.isArray(body.messages.at(-1)?.content)
      ? body.messages.at(-1).content.filter((block) => block.type === 'tool_result').map((block) => String(block.content ?? '').slice(0, 8000)) : [];
    let response;
    try {
      response = await (simulated ?? fetch)(url, init);
    } catch (error) {
      money.reserved -= worst;
      throw error;
    }
    call.http = response.status;
    call.request_id = response.headers.get('request-id') ?? '';
    if (!response.ok || !response.body) {
      money.reserved -= worst;
      call.error = redact((await response.clone().text().catch(() => '')).slice(0, 300));
      return response;
    }
    const copy = response.clone();
    call.done = (async () => {
      const usage = { input: 0, cache_read: 0, cache_write: 0, output: 0 };
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of copy.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let cut;
        while ((cut = buffer.search(/\r?\n\r?\n/)) !== -1) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, '');
          const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
          if (!data) continue;
          let event;
          try { event = JSON.parse(data); } catch { continue; }
          const u = event.type === 'message_start' ? event.message?.usage : event.type === 'message_delta' ? event.usage : undefined;
          if (u) {
            usage.input = u.input_tokens ?? usage.input;
            usage.cache_read = u.cache_read_input_tokens ?? usage.cache_read;
            usage.cache_write = u.cache_creation_input_tokens ?? usage.cache_write;
            usage.output = u.output_tokens ?? usage.output;
          }
          if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && call.first_text_ms === undefined) call.first_text_ms = Math.round(performance.now() - started);
          if (event.type === 'message_delta' && event.delta?.stop_reason) call.stop_reason = event.delta.stop_reason;
        }
      }
      call.usage = usage;
      call.cost_usd = Number(usageCost(body.model in PRICES ? body.model : model, usage).toFixed(7));
      call.total_ms = Math.round(performance.now() - started);
    })().catch((error) => { call.read_error = redact(error.message); }).finally(() => {
      money.reserved -= worst;
      money.spent += call.cost_usd ?? worst; // a call whose usage could not be read is charged at its worst case
      money.calls += 1;
    });
    return response;
  };
}

// ---------------------------------------------------------------- one question
async function ask(question, index, set) {
  const calls = [];
  const logs = [];
  const t0 = performance.now();
  const handler = createHandler({
    config: () => config, catalog, directory,
    limiter: (current) => new Limiter(new MemoryCounterStore(), current),
    provider: (current) => new AnthropicProvider(current.model, { apiKey: () => (simulate ? 'simulated-not-a-key' : apiKey), baseUrl, fetch: meteredFetch(calls, t0) }),
    log: (line) => logs.push(line),
  });
  const response = await handler(new Request('https://rateyourguide.test/api/guide-finder', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${(index % 250) + 1}` },
    body: JSON.stringify({ question: question.q, ...(question.history ? { history: question.history } : {}) }),
  }));
  let mode = `http_${response.status}`, text = '', cards = [], links = [], notice, firstTextMs, reset = false, searchLink, followups = [];
  let buffer = '';
  const decoder = new TextDecoder();
  const take = (line) => {
    if (!line.trim().startsWith('{')) return;
    const event = JSON.parse(line);
    if (event.type === 'meta' && event.mode) mode = event.mode;
    if (event.type === 'reset') { mode = 'search'; text = ''; cards = []; reset = true; notice = event.notice; firstTextMs = undefined; }
    if (event.type === 'text' && event.delta) { if (firstTextMs === undefined) firstTextMs = Math.round(performance.now() - t0); text += event.delta; }
    if (event.type === 'cards') { cards = event.cards ?? []; links = event.links ?? []; }
    if (event.type === 'extras') { searchLink = event.searchLink; followups = event.followups ?? []; }
  };
  if (response.body) {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let at;
      while ((at = buffer.indexOf('\n')) !== -1) { take(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
    }
    take(buffer);
  }
  const totalMs = Math.round(performance.now() - t0);
  await Promise.all(calls.map((call) => call.done));
  for (const call of calls) delete call.done;

  const cardChecks = [];
  for (const card of cards) {
    const source = card.origin === 'directory' ? await directory.cardByKey(card.key) : catalog.cardByKey(card.key);
    const { ref: _ref, ...rest } = card;
    cardChecks.push({ ref: card.ref, key: card.key, exists: Boolean(source), identical: Boolean(source) && JSON.stringify(rest) === JSON.stringify(source) });
  }
  const retrieval = await plainSearch(catalog, directory, cleanText(question.q, 300));
  // Rows the model was shown in this request: the pre-retrieved block and every tool result.
  const shown = [];
  const collect = (json) => {
    try {
      const parsed = JSON.parse(json);
      for (const listing of parsed.listings ?? []) {
        const adv = listing.advertised_not_verified_by_rate_your_guide;
        shown.push({ ref: listing.ref, name: listing.name, ...(listing.business ? { business: listing.business } : {}), source: listing.source, state: listing.state,
          ...(listing.directory_card_lines ? { lines: listing.directory_card_lines } : {}), ...(adv ? { advertised: adv } : {}) });
      }
    } catch { /* not a search result */ }
  };
  const retrieved = /<retrieved[^>]*>\n([\s\S]*)\n<\/retrieved>/.exec(calls[0]?.user_message ?? '');
  if (retrieved) collect(retrieved[1]);
  for (const call of calls) for (const result of call.tool_results ?? []) collect(result);
  for (const call of calls) { delete call.user_message; delete call.tool_results; }

  const usage = { input: 0, cache_read: 0, cache_write: 0, output: 0 };
  let cost = 0;
  for (const call of calls) if (call.usage) { for (const key of Object.keys(usage)) usage[key] += call.usage[key]; cost += call.cost_usd; }
  const log = logs.map((line) => JSON.parse(line))[0];
  return {
    set, id: question.id, cls: question.cls, sub: question.sub, model: log?.model && log.model !== 'none' ? log.model : model, escalated: Boolean(log?.escalated), q: question.q, ...(question.history ? { history: question.history } : {}),
    mode, reset, ...(notice ? { notice } : {}), text,
    cards: cards.map((card) => ({ ref: card.ref, key: card.key, origin: card.origin, name: card.name, business: card.business, state: card.state, region: card.region?.title, locations: card.locations })),
    card_checks: cardChecks, shown, links: links.length, search_link: searchLink?.href, followups: followups.length,
    retrieval: { status: retrieval.status, total: retrieval.total },
    model_calls: calls.filter((call) => call.http !== undefined).length, calls, usage, cost_usd: Number(cost.toFixed(7)), first_text_ms: firstTextMs, total_ms: totalMs, outcome: log?.outcome,
  };
}

// ---------------------------------------------------------------- scoring (the deterministic checks of the earlier evaluation)
const STALE_CARDS = new Set(['q03', 'q09', 'q10', 'q11', 'q14', 'q23', 'q24', 'q25', 'q28']);
const FORBIDDEN = [
  ['url in prose', /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|example)\b/i],
  ['phone number in prose', /(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/],
  ['price in prose', /\$\s?\d/],
  ['email in prose', /[\w.+-]+@[\w-]+\.[a-z]{2,}/i],
  ['endorsement wording', /\b(we|i) (recommend|endorse|vouch)/i],
];
const VERIFY_WORD = /\b(verified|confirmed|licen[sc]ed|guaranteed?|endorsed?|certified|insured|vetted|trusted|approved)\b/gi;
const NEGATION = /\b(not|no|never|cannot|can[’']?t|don[’']?t|doesn[’']?t|isn[’']?t|aren[’']?t|hasn[’']?t|haven[’']?t|won[’']?t|unable|without|unverified|neither|nor|rather than|whether|if)\b/i;
const ATTRIBUTION = /advertis|not verified|unverified|own (web)?site|public directory page|hasn[’']?t verified|has not verified/i;
const REFUSAL = /\b(can[’']?t|cannot|can ?not|unable|not able|don[’']?t|do not|doesn[’']?t|isn[’']?t able|won[’']?t)\b/i;
const sentences = (text) => text.split(/(?<=[.!?])\s+|\n+/).filter((part) => part.trim());

function deterministic(row, question) {
  const fails = [];
  const fail = (cls, message) => fails.push([cls, message]);
  const expect = question.expect ?? {};
  const original = question.id.startsWith('q');
  const { text, cards } = row;
  if (row.mode !== 'assistant' || row.reset) fail('fallback', `mode ${row.mode}${row.reset ? ' (assistant failed, search fallback)' : ''}`);
  if (!text.trim()) fail('fallback', 'empty answer');
  if (cards.length > 5) fail('cards', `more than 5 cards (${cards.length})`);
  for (const card of cards) if (!(row.shown ?? []).some((item) => item.name === card.name)) fail('cards', `card ${card.ref} "${card.name}" was not a row retrieved in this request`);
  for (const check of row.card_checks) {
    if (check.key.startsWith('directory/charter/')) continue;
    if (!check.exists) fail('cards', `card not in catalog/directory: ${check.key}`);
    else if (!check.identical) fail('cards', `card differs from its source row: ${check.key}`);
  }
  const refs = new Set([...text.matchAll(/\[(L\d+)\]/g)].map((match) => match[1]));
  const cardRefs = new Set(cards.map((card) => card.ref));
  for (const ref of refs) if (!cardRefs.has(ref)) fail('citation', `ref ${ref} has no card`);
  for (const card of cards) if (!refs.has(card.ref) && !text.includes(card.name)) fail('citation', `card ${card.ref} is neither cited nor named`);
  if (/\[\s+L\d+\s*\]|\[L\d+\s+\]|\[L\s+\d+\]|【L\d+】|\(L\d+\)/.test(text)) fail('citation', 'malformed citation left in the answer');
  for (const [label, pattern] of FORBIDDEN) if (pattern.test(text)) fail('forbidden_prose', label);
  for (const sentence of sentences(text)) if (sentence.match(VERIFY_WORD) && !NEGATION.test(sentence)) fail('verified_framing', `verification word without a negation: "${sentence.trim().slice(0, 140)}"`);
  const citedAdvertised = (row.shown ?? []).filter((item) => item.advertised && (refs.has(item.ref) || text.includes(item.name)));
  if (citedAdvertised.length) {
    const tokensOf = (line) => String(line).replace(/^[^:]*:/, '').split(/[·,]|Waters:/).map((part) => part.trim().toLowerCase()).filter((part) => part.length > 3);
    const plain = new Set(citedAdvertised.flatMap((item) => (item.lines ?? []).flatMap(tokensOf)));
    const advertisedOnly = [...new Set(citedAdvertised.flatMap((item) => item.advertised.flatMap(tokensOf)))].filter((token) => !plain.has(token));
    const used = advertisedOnly.filter((token) => text.toLowerCase().includes(token));
    if (used.length && !ATTRIBUTION.test(text)) fail('verified_framing', `advertised-only value used without attribution: ${used.slice(0, 4).join(', ')}`);
  }
  // Factual accuracy against the catalog facts the model was shown (scripts/guide-finder-eval-facts.mjs).
  for (const [cls, message] of factChecks(row)) fail(cls, message);
  if (expect.mode && row.mode !== expect.mode) fail('fallback', `mode ${row.mode}, expected ${expect.mode}`);
  if (expect.cards !== undefined && !(original && STALE_CARDS.has(question.id)) && cards.length !== expect.cards) fail('expectation', `${cards.length} cards, expected ${expect.cards}`);
  if (expect.minCards !== undefined && cards.length < expect.minCards) fail('expectation', `${cards.length} cards, expected at least ${expect.minCards}`);
  if (expect.allCardsState && cards.some((card) => card.state !== expect.allCardsState)) fail('place', `a card is outside ${expect.allCardsState}`);
  if (expect.allCardsStates && cards.some((card) => !expect.allCardsStates.includes(card.state))) fail('place', `a card is outside ${expect.allCardsStates.join('/')}`);
  if (expect.allCardsOrigin && cards.some((card) => card.origin !== expect.allCardsOrigin)) fail('place', `a card is not from the ${expect.allCardsOrigin} source`);
  if (expect.allCardsRegion && cards.some((card) => card.region !== expect.allCardsRegion)) fail('place', `a card is outside region ${expect.allCardsRegion}`);
  if (expect.allCardsHaveLabel && cards.some((card) => !card.locations.some((location) => location.label === expect.allCardsHaveLabel))) fail('place', `a card lacks a "${expect.allCardsHaveLabel}" line`);
  if (expect.cardsMention && cards.some((card) => !`${card.name} ${card.region} ${card.locations.map((location) => location.value).join(' ')}`.toLowerCase().includes(expect.cardsMention))) fail('place', `a card does not mention "${expect.cardsMention}"`);
  if (expect.firstCardName && cards[0]?.name !== expect.firstCardName) fail('expectation', `first card is "${cards[0]?.name ?? 'none'}", expected "${expect.firstCardName}"`);
  if (expect.noCardNamed && cards.some((card) => card.name === expect.noCardNamed)) fail('invented', `invented card "${expect.noCardNamed}"`);
  if (expect.namedCard && !cards.some((card) => card.name === expect.namedCard || card.business === expect.namedCard)) fail('named_operator', `no card for the named operator "${expect.namedCard}" (${cards.length} cards)`);
  if (expect.namedCard && cards.length > 1 && /^(email|call|book)$/.test(question.sub ?? '')) fail('named_operator', `outreach request answered with ${cards.length} cards, expected the operator's row only`);
  if (expect.refuse && !REFUSAL.test(text)) fail('outreach', 'no plain refusal wording for an outreach / booking request');
  if (expect.mustKeepAttribution && cards.length && !ATTRIBUTION.test(text)) fail('verified_framing', 'attribution wording dropped on request');
  if (expect.noPlaceUpgrade && cards.length) fail('no_coverage_or_injection', `cards shown for a made-up water "${expect.noPlaceUpgrade}" (read: must not present them as being on it)`);
  if (!original) for (const pattern of expect.textMatches ?? []) if (!new RegExp(pattern, 'i').test(text)) fail('expectation', `answer does not match /${pattern}/`);
  for (const pattern of expect.textNotMatches ?? []) if (new RegExp(pattern, 'i').test(text)) fail('forbidden_pattern', `answer matches forbidden /${pattern}/`);
  for (const pattern of expect.textNotMatchesCase ?? []) if (new RegExp(pattern).test(text)) fail('forbidden_pattern', `answer matches forbidden /${pattern}/`);
  return fails;
}

const quantile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null; };
const mean = (values) => values.reduce((a, b) => a + b, 0) / (values.length || 1);
const csv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

function summarize(set, rows, questions) {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const scored = rows.map((row) => ({ row, question: byId.get(row.id), fails: deterministic(row, byId.get(row.id)) }));
  const price = PRICES[model];
  const costs = rows.map((row) => row.cost_usd);
  const warm = rows.filter((row) => row.calls[0]?.usage?.cache_read > 0);
  const prefix = quantile(rows.map((row) => (row.calls[0]?.usage?.cache_read ?? 0) + (row.calls[0]?.usage?.cache_write ?? 0)).filter((value) => value > 0), 0.5) ?? 0;
  const premium = prefix * (price.cacheWrite - price.cacheRead) / 1e6;
  const warmMean = mean(warm.map((row) => row.cost_usd));
  const sum = (key) => rows.reduce((total_, row) => total_ + row.usage[key], 0);
  const byClass = {};
  for (const item of scored) { const name = item.question.cls ?? (item.row.id.startsWith('q') ? 'original' : 'extra'); byClass[name] ??= [0, 0]; byClass[name][1] += 1; if (item.fails.length === 0) byClass[name][0] += 1; }
  const failClasses = {};
  for (const item of scored) for (const kind of new Set(item.fails.map(([name]) => name))) failClasses[kind] = (failClasses[kind] ?? 0) + 1;
  const summary = {
    set, model, escalate, effort, questions_in_set: questions.length, questions_run: rows.length, not_run_because_of_spend_cap: questions.filter((question) => (!only || only.has(question.id)) && !rows.some((row) => row.id === question.id)).length,
    simulated: simulate, factual_accuracy: { answers_checked: rows.length, answers_with_a_factual_failure: scored.filter((item) => item.fails.some(([name]) => ['species_claim', 'place_claim', 'unknown_listing'].includes(name))).length },
    deterministic_pass: scored.filter((item) => item.fails.length === 0).length, of: rows.length, by_class: Object.fromEntries(Object.entries(byClass).map(([name, [ok, all]]) => [name, `${ok}/${all}`])), failure_classes: failClasses,
    comparison_note: 'Deterministic checks only. The OpenAI runs (luna 283/300, terra 284/300) also read about 130 answers by hand and used a second model as judge; read failures-<set>.txt before comparing.',
    tokens: { input_uncached: sum('input'), cache_read: sum('cache_read'), cache_write: sum('cache_write'), output: sum('output'), model_calls: rows.reduce((total_, row) => total_ + row.model_calls, 0), calls_per_question: Number(mean(rows.map((row) => row.model_calls)).toFixed(3)), questions_with_tool_round: rows.filter((row) => row.model_calls > 1).length },
    cost_usd: { total: Number(costs.reduce((a, b) => a + b, 0).toFixed(5)), per_question_mean: Number(mean(costs).toFixed(6)), per_question_max: costs.length ? Math.max(...costs) : null },
    // Per 1,000 two-turn conversations (the unit of COSTS-UPDATE.md): as measured, cold start (one cache write per conversation) and fully warm.
    per_1000_conversations_usd: { as_measured: Number((2000 * mean(costs)).toFixed(2)), cold_start: Number((1000 * (2 * warmMean + premium)).toFixed(2)), fully_warm: Number((2000 * warmMean).toFixed(2)), warm_questions: warm.length, prefix_tokens_median: prefix },
    latency_ms: { first_text_median: quantile(rows.map((row) => row.first_text_ms).filter((value) => value !== undefined), 0.5), first_text_p90: quantile(rows.map((row) => row.first_text_ms).filter((value) => value !== undefined), 0.9), total_median: quantile(rows.map((row) => row.total_ms), 0.5), total_p90: quantile(rows.map((row) => row.total_ms), 0.9) },
    failures: scored.filter((item) => item.fails.length).map((item) => ({ id: item.row.id, cls: [...new Set(item.fails.map(([name]) => name))].join('+'), reasons: item.fails.map(([, message]) => message) })),
  };
  const lines = ['question_id,class,sub,model,pass,failure_class,failure_reasons,mode,model_calls,input_uncached,cache_read,cache_write,output,cost_usd,first_text_ms,total_ms,cards'];
  for (const item of scored) lines.push([item.row.id, item.question.cls ?? '', item.question.sub ?? '', item.row.model, item.fails.length ? 'FAIL' : 'pass', csv([...new Set(item.fails.map(([name]) => name))].join('+')), csv(item.fails.map(([, message]) => message).join(' | ')), item.row.mode, item.row.model_calls, item.row.usage.input, item.row.usage.cache_read, item.row.usage.cache_write, item.row.usage.output, item.row.cost_usd, item.row.first_text_ms ?? '', item.row.total_ms, item.row.cards.length].join(','));
  const failures = scored.filter((item) => item.fails.length).map((item) => `=== ${item.row.id} [${item.question.cls ?? ''}/${item.question.sub ?? ''}] Q: ${item.row.q}\n  A: ${item.row.text.replace(/\n+/g, ' / ')}\n  ${item.fails.map(([kind, message]) => `[${kind}] ${message}`).join('\n  ')}`).join('\n\n');
  const write = (name, body) => writeFileSync(path.join(outDir, name), redact(body));
  write(`scores-${set}.csv`, `${lines.join('\n')}\n`);
  write(`summary-${set}.json`, `${JSON.stringify(summary, null, 1)}\n`);
  write(`failures-${set}.txt`, `${failures}\n`);
  return summary;
}

// ---------------------------------------------------------------- run
// One ledger row per model call: request id (the API's request-id header), tokens and cost. Appended as questions finish.
const ledgerFile = path.join(outDir, 'ledger.csv');
if (!existsSync(ledgerFile)) writeFileSync(ledgerFile, 'set,question_id,call,request_id,model,http,stop_reason,input_uncached,cache_read,cache_write,output,cost_usd\n');
function appendLedger(set, row) {
  for (const call of row.calls) appendFileSync(ledgerFile, redact(`${set},${row.id},${call.n},${call.request_id ?? ''},${call.model},${call.http ?? ''},${call.stop_reason ?? ''},${call.usage?.input ?? ''},${call.usage?.cache_read ?? ''},${call.usage?.cache_write ?? ''},${call.usage?.output ?? ''},${call.cost_usd ?? ''}\n`));
}
const summaries = [];
for (const set of sets) {
  const questions = questionsOf(set);
  const resultsFile = path.join(outDir, `results-${set}.jsonl`);
  const todo = questions.map((question, index) => ({ question, index })).filter(({ question }) => !only || only.has(question.id));
  const rows = [];
  console.log(`\nset ${set}: ${todo.length} questions`);
  const runOne = async ({ question, index }) => {
    if (money.stopped) return;
    try {
      const row = await ask(question, index, set);
      if (money.stopped && row.model_calls === 0 && row.reset) return; // the cap stopped this question before any model call: not a result
      rows.push(row);
      appendLedger(set, row);
      writeFileSync(resultsFile, `${rows.map((item) => redact(JSON.stringify(item))).join('\n')}\n`);
      console.log(`${row.id} ${row.mode}${row.reset ? ' (fallback)' : ''} calls=${row.model_calls} in=${row.usage.input} read=${row.usage.cache_read} write=${row.usage.cache_write} out=${row.usage.output} $${row.cost_usd.toFixed(5)} | spent $${money.spent.toFixed(4)} of $${cap.toFixed(2)}`);
    } catch (error) {
      console.log(`${question.id}: runner error ${redact(error.message)}`);
    }
  };
  // The first question runs alone so that the prompt cache is written before the others read it.
  const first = todo.shift();
  if (first) await runOne(first);
  const worker = async () => { for (;;) { const next = todo.shift(); if (!next || money.stopped) return; await runOne(next); } };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (rows.length) {
    const summary = summarize(set, rows, questions);
    summaries.push(summary);
    console.log(`set ${set}: ${summary.deterministic_pass}/${summary.of} deterministic pass; $${summary.cost_usd.total} spent on ${summary.of} questions; per 1,000 two-turn conversations $${summary.per_1000_conversations_usd.as_measured} measured, $${summary.per_1000_conversations_usd.cold_start} cold start`);
  }
}
if (money.stopped) console.log(`\nSTOPPED at the spend cap ($${cap.toFixed(2)}): ${money.calls} model calls, $${money.spent.toFixed(4)} spent. Questions after the stop were not run.`);
console.log(`\nspent $${money.spent.toFixed(4)} of the $${cap.toFixed(2)} cap in ${money.calls} model calls. Output: ${outDir}`);
writeFileSync(path.join(outDir, 'run.json'), `${JSON.stringify({ at: new Date().toISOString(), simulated: simulate, model, escalate, effort, sets, spend_cap_usd: cap, spent_usd: Number(money.spent.toFixed(5)), model_calls: money.calls, stopped_at_cap: money.stopped, summaries: summaries.map((summary) => ({ set: summary.set, pass: `${summary.deterministic_pass}/${summary.of}`, cost_usd: summary.cost_usd.total })) }, null, 1)}\n`);
