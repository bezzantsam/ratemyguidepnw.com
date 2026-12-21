// Patch 53: the floating help bot, checks that need no TypeScript run. The behavioural tests (availability, excluded paths,
// lazy loading, page context through the API, site answers and their prices, dialog accessibility) are
// tests/guide-finder/help-bot.test.tsx, run with the other Guide Finder tests.
// Run from the application root: node --test tests/help-bot.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {WEBSITE_PLANS} from '../lib/website-plans/plans.mjs';

const read = path => readFileSync(path, 'utf8');
const code = path => read(path).replace(/^\s*\/\/.*$/gm, '');

test('root layout mounts the launcher once, after the page content, through the server-side availability check', () => {
  const layout = read('app/layout.tsx');
  assert.equal(layout.match(/<GuideFinderLauncherMount \/>/g)?.length, 1);
  assert.match(layout, /\{children\}\n\s*<GuideFinderLauncherMount \/>\n\s*<footer>/);
  const mount = code('components/GuideFinderLauncherMount.tsx');
  assert.doesNotMatch(mount, /'use client'/, 'the mount is a server component');
  assert.match(mount, /if \(!helpBotAvailable\(env\)\) return null;/);
  assert.match(code('lib/guide-finder/config.ts'), /export function helpBotAvailable\(env: Env\): boolean \{\s*return guideFinderEnabled\(env\) && readConfig\(env\)\.searchOnly === undefined;/);
});

test('the launcher ships alone: the panel is a dynamic import, and nothing in the launcher reads a key or a public env var', () => {
  const launcher = code('components/GuideFinderLauncher.tsx');
  assert.match(launcher, /^'use client';/);
  assert.match(launcher, /import\('\.\/GuideFinderHelpPanel'\)/);
  assert.doesNotMatch(launcher, /^import [^;]*GuideFinderHelpPanel/m);
  for (const file of ['components/GuideFinderLauncher.tsx', 'components/GuideFinderHelpPanel.tsx', 'lib/guide-finder/page-context.ts']) {
    assert.doesNotMatch(code(file), /process\.env|NEXT_PUBLIC_|localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML|innerHTML/, file);
  }
  assert.ok(Buffer.byteLength(launcher.replace(/\n\s*\n/g, '\n')) <= 3072, 'launcher source at most 3 KB');
});

test('site knowledge takes every price from plans.mjs / founding-offer.mjs, never a typed number', () => {
  const knowledge = code('lib/guide-finder/site-knowledge.ts');
  assert.match(knowledge, /from '\.\.\/website-plans\/plans\.mjs'/);
  assert.match(knowledge, /from '\.\.\/guide-premium\/founding-offer\.mjs'/);
  assert.doesNotMatch(knowledge, /\$\d|19\.99/);
  for (const plan of WEBSITE_PLANS) assert.doesNotMatch(knowledge, new RegExp(`\\b${plan.monthly}\\b`), `${plan.name} price not typed in`);
});

test('the API takes the page as { context: { path } } only, validated, and the route file is unchanged', () => {
  const handler = code('lib/guide-finder/handler.ts');
  assert.match(handler, /cleanPagePath\(\(body\.context as \{ path\?: unknown \} \| undefined\)\?\.path\)/);
  assert.match(handler, /typeof body\.context !== 'object' \|\| body\.context === null \|\| Array\.isArray\(body\.context\)\)\) return json\(400/);
  assert.match(code('lib/guide-finder/page-context.ts'), /export const HELP_HIDDEN_PREFIXES: readonly string\[\] = \['\/admin', '\/api', '\/site-preview', '\/guide-finder'\];/);
  const route = read('app/api/guide-finder/route.ts');
  assert.deepEqual([...route.matchAll(/^export (?:const|function|async function) (\w+)/gm)].map(match => match[1]).sort(), ['POST', 'dynamic', 'maxDuration', 'runtime']);
});
