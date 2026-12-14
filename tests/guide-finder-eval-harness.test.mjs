// The capped provider evaluation harness (scripts/guide-finder-eval-anthropic.mjs): proven here without a key, a network or a dollar.
// Real runs need the owner's authorized key and dollar cap; everything below uses the simulated provider (--simulate) or the plan-only dry run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { factChecks } from '../scripts/guide-finder-eval-facts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'guide-finder-eval-anthropic.mjs');
const SENTINEL = 'sk-ant-test-sentinel-not-a-real-key-0000';
const run = (args, extraEnv = {}) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', timeout: 180_000, env: { ...process.env, ANTHROPIC_API_KEY: SENTINEL, ...extraEnv } });
const out = () => mkdtempSync(path.join(tmpdir(), 'gf-eval-'));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const every = (dir) => ['ledger.csv', 'run.json', 'results-named.jsonl', 'summary-named.json'].map((name) => readFileSync(path.join(dir, name), 'utf8')).join('\n');

test('it refuses to start without a spend cap, with a bad cap, or with an unknown set or model', () => {
  for (const args of [['--set', 'named', '--dry-run'], ['--spend-cap-usd', '0', '--dry-run'], ['--spend-cap-usd', 'lots', '--dry-run'], ['--spend-cap-usd', '9999', '--dry-run'],
    ['--spend-cap-usd', '2', '--set', 'huge', '--dry-run'], ['--spend-cap-usd', '2', '--model', 'gpt-x', '--dry-run'], ['--spend-cap-usd', '2', '--simulate', '--dry-run']]) {
    const result = run(args);
    assert.equal(result.status, 2, args.join(' '));
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(SENTINEL), 'the key is never echoed');
  }
});

test('a real run needs a key in the environment; the dry run needs none and makes no request', () => {
  const missing = run(['--spend-cap-usd', '2', '--set', 'named'], { ANTHROPIC_API_KEY: '' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /ANTHROPIC_API_KEY is not set/);
  const dry = run(['--spend-cap-usd', '2', '--set', 'all', '--dry-run'], { ANTHROPIC_API_KEY: '' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /371 questions/);
  assert.match(dry.stdout, /spend cap: \$2\.00/);
  assert.match(dry.stdout, /no request was made and no key was used/);
});

test('simulated run: the whole pipeline runs, the cap is respected, tokens, cost and latency are logged, and the key is never read', () => {
  const dir = out();
  try {
    const result = run(['--spend-cap-usd', '1', '--set', 'named', '--simulate', '--out', dir]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /SIMULATED RUN: no key is read, no network request is made, nothing is billed/);
    const meta = readJson(path.join(dir, 'run.json'));
    assert.equal(meta.simulated, true);
    assert.equal(meta.stopped_at_cap, false);
    assert.ok(meta.spent_usd > 0 && meta.spent_usd <= meta.spend_cap_usd);
    assert.equal(meta.model_calls, 11);
    const summary = readJson(path.join(dir, 'summary-named.json'));
    assert.equal(summary.simulated, true);
    assert.equal(summary.questions_run, 11);
    for (const field of ['tokens', 'cost_usd', 'latency_ms', 'per_1000_conversations_usd', 'factual_accuracy', 'failure_classes']) assert.ok(summary[field] !== undefined, field);
    assert.ok(summary.tokens.cache_write > 0 && summary.tokens.cache_read > 0, 'the simulated stream reports prompt-cache writes then reads');
    assert.equal(summary.factual_accuracy.answers_with_a_factual_failure, 0, 'the honest simulated model makes no factual error');
    const ledger = readFileSync(path.join(dir, 'ledger.csv'), 'utf8').trim().split('\n');
    assert.equal(ledger.length, 12, 'one ledger row per model call, plus the header');
    assert.match(ledger[1], /req_sim_/);
    assert.ok(!every(dir).includes(SENTINEL), 'the key in the environment never reaches an output file');
    assert.ok(!existsSync(path.join(root, '.eval-build')), 'no build folder is left in the application');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the factual scorer fails an answer that claims a fish or a state the listing does not publish', () => {
  const shown = [{ ref: 'L1', name: 'Dana Rivers', state: 'Oregon', lines: ['Species: Steelhead, Chinook Salmon'], advertised: [] }];
  assert.deepEqual(factChecks({ text: 'Dana Rivers [L1] fishes for steelhead in Oregon.', shown }), []);
  assert.deepEqual(factChecks({ text: 'Dana Rivers [L1] does not list halibut.', shown }), [], 'a denial is not a claim');
  assert.equal(factChecks({ text: 'Dana Rivers [L1] fishes for halibut.', shown })[0]?.[0], 'species_claim');
  assert.equal(factChecks({ text: 'Dana Rivers [L1] is a guide in Alaska.', shown })[0]?.[0], 'place_claim');
  assert.equal(factChecks({ text: 'See [L9] for more.', shown })[0]?.[0], 'unknown_listing');
  const advertised = [{ ref: 'L1', name: 'Dana Rivers', state: 'Oregon', lines: [], advertised: ['Species (not verified by Rate Your Guide): Halibut'] }];
  assert.deepEqual(factChecks({ text: 'Dana Rivers [L1] advertises halibut.', shown: advertised }), [], 'an advertised species its own page lists is supported');
});

test('the simulated flaw is caught by the scorer, and a spend cap that cannot cover a call stops the run before any call', () => {
  const dir = out();
  const capped = out();
  try {
    const flawed = run(['--spend-cap-usd', '1', '--set', '60', '--only', 'q01,q02', '--simulate', '--simulate-flaw', 'wrong-species', '--out', dir]);
    assert.equal(flawed.status, 0, flawed.stderr);
    const summary = readJson(path.join(dir, 'summary-60.json'));
    assert.equal(summary.factual_accuracy.answers_with_a_factual_failure, 2);
    assert.equal(summary.deterministic_pass, 0);
    const stopped = run(['--spend-cap-usd', '0.002', '--set', 'named', '--simulate', '--out', capped]);
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.match(stopped.stdout, /STOPPED at the spend cap/);
    const meta = readJson(path.join(capped, 'run.json'));
    assert.equal(meta.stopped_at_cap, true);
    assert.equal(meta.model_calls, 0);
    assert.equal(meta.spent_usd, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(capped, { recursive: true, force: true }); }
});
