// Guide Finder v2 (patch 17), checks that need no TypeScript run: the eval script's refusals, where the API key may be named, and the flags.
// The behavioural tests (budget guards, fallback, escalation, deep links, request shape, UI) are tests/guide-finder/*.test.ts (national-overlay-v10/tools/run-gf-17.sh).
// Run from the application root: node --test tests/guide-finder-assistant.test.mjs
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const script = 'scripts/guide-finder-eval-anthropic.mjs';
function runEval(args, env = {}) {
  const clean = {...process.env};
  delete clean.ANTHROPIC_API_KEY;
  return spawnSync(process.execPath, [script, ...args], {env: {...clean, ...env}, encoding: 'utf8', timeout: 20000});
}

test('eval script refuses to run without --spend-cap-usd, with a bad cap, an unknown model, a foreign base url or no key', () => {
  const none = runEval([]);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /refusing to run without --spend-cap-usd/);
  for (const bad of ['0', '-1', 'abc', '501']) assert.equal(runEval(['--spend-cap-usd', bad], {ANTHROPIC_API_KEY: 'x'}).status, 2, bad);
  assert.equal(runEval(['--spend-cap-usd', '2', '--model', 'gpt-6-luna'], {ANTHROPIC_API_KEY: 'x'}).status, 2);
  assert.equal(runEval(['--spend-cap-usd', '2', '--base-url', 'https://example.com'], {ANTHROPIC_API_KEY: 'x'}).status, 2);
  const noKey = runEval(['--spend-cap-usd', '2']);
  assert.equal(noKey.status, 2);
  assert.match(noKey.stderr, /ANTHROPIC_API_KEY is not set/);
  assert.doesNotMatch(none.stdout + noKey.stdout, /plan:/, 'nothing was planned or run');
});

test('eval script: question sets are present (60 and 300), ids unique, and nothing in it reads a key from anywhere but the environment variable', () => {
  for (const [file, count] of [['questions-60.json', 60], ['questions-300.json', 300]]) {
    const questions = JSON.parse(read(`eval/guide-finder/${file}`));
    assert.equal(questions.length, count);
    assert.equal(new Set(questions.map(q => q.id)).size, count);
  }
  const code = read(script).replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /process\.env\[KEY_NAME\]/);
  assert.doesNotMatch(code, /keychain|security find|\.config\/|readFileSync\([^)]*(?:key|secret|\.env)/i);
  assert.match(code, /redact\(/);
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const path = join(dir, name);
    statSync(path).isDirectory() ? walk(path, out) : out.push(path);
  }
  return out;
}

test('the API key is named only in server code and the eval script; never in a client file, a NEXT_PUBLIC name or a key-shaped string', () => {
  const allowed = new Set(['lib/guide-finder/config.ts', 'lib/guide-finder/provider-anthropic.ts', script]);
  for (const file of [...walk('app'), ...walk('components'), ...walk('lib'), ...walk('scripts')].filter(f => /\.(tsx?|mjs|js|json)$/.test(f))) {
    const text = read(file);
    if (/ANTHROPIC_API_KEY/.test(text)) assert.ok(allowed.has(file), `${file} names the key variable`);
    assert.doesNotMatch(text, /NEXT_PUBLIC_[A-Z_]*(ANTHROPIC|OPENAI|GUIDE_FINDER)/, file);
    assert.doesNotMatch(text, /sk-ant-[A-Za-z0-9_-]{8,}/, `${file} holds a key-shaped string`);
  }
  assert.doesNotMatch(read('components/GuideFinder.tsx').replace(/^\s*\/\/.*$/gm, ''), /ANTHROPIC|OPENAI|process\.env/, 'the client component reads no environment');
  assert.doesNotMatch(read('app/page.tsx').replace(/^\s*\/\/.*$/gm, ''), /ANTHROPIC|OPENAI/, 'the home page names no provider');
});

test('flags: GUIDE_FINDER_ENABLED gates the surface, GUIDE_FINDER_ASSISTANT gates model calls, both default off; Anthropic Haiku 5.5 is the default', () => {
  const config = read('lib/guide-finder/config.ts');
  assert.match(config, /export function guideFinderEnabled\(env: Env\): boolean \{\s*return truthy\(env\.GUIDE_FINDER_ENABLED\)/);
  assert.match(config, /const assistantRequested = truthy\(env\.GUIDE_FINDER_ASSISTANT\)/);
  assert.match(config, /anthropic: 'claude-haiku-5-5'/);
  assert.match(config, /GUIDE_FINDER_ESCALATE/);
  assert.match(read('app/page.tsx'), /homeConciergeAvailable\(process\.env\) \? \(/);
  assert.match(config, /env\.RYG_HOME_CHAT === 'true' && helpBotAvailable\(env\)/);
  assert.match(read('components/GuideFinderLauncherMount.tsx'), /hideOnHome=\{homeConciergeAvailable\(env\)\}/);
  assert.match(read('app/guide-finder/page.tsx'), /notFound\(\)/);
});
