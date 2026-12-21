// The Next-facing files: the mount, the /guide-finder page
// (the no-JavaScript path) and the route. Rendered to HTML with react-dom/server.
//
// The page is run with stand-ins for next/headers, next/navigation
// and next/link (check/preload.cjs); a real `next build` is still needed to
// prove them inside Next. See NOTES.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import GuideFinderPage from '../../app/guide-finder/page';
import { POST } from '../../app/api/guide-finder/route';
import GuideFinder, { resultSummary } from '../../components/GuideFinder';
import GuideFinderMount from '../../components/GuideFinderMount';
import { MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import { routePost, searchPage } from '../../lib/guide-finder/service';
import { readReply } from './helpers';

const ON = { GUIDE_FINDER_ENABLED: 'true' };
const tree = process.env.GF_TREE ?? '';
const source = (file: string): string => readFileSync(join(tree, file), 'utf8');
const headers = new Headers({ 'x-forwarded-for': '198.51.100.7' });

function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const set = (entries: Record<string, string | undefined>): void => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set(values);
  const restore = (): void => set(before);
  try {
    const result = run();
    if (result instanceof Promise) return result.finally(restore) as T;
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

const post = (question: string): Request => new Request('https://rateyourguide.test/api/guide-finder', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7' }, body: JSON.stringify({ question }),
});

// ---------- flag off ----------

test('flag OFF: the mount renders nothing', () => {
  for (const env of [{}, { GUIDE_FINDER_ENABLED: 'false' }, { GUIDE_FINDER_ENABLED: '0' }, { GUIDE_FINDER_ASSISTANT: 'true' }]) {
    assert.equal(renderToStaticMarkup(<GuideFinderMount env={env} />), '');
  }
  withEnv({ GUIDE_FINDER_ENABLED: undefined }, () => {
    assert.equal(renderToStaticMarkup(<GuideFinderMount />), '', 'default environment');
  });
});

test('flag OFF: the route and the results page are 404', async () => {
  assert.equal((await routePost(post('tarpon near Islamorada'), () => ({}))).status, 404);
  assert.equal((await routePost(post('tarpon near Islamorada'), () => ({ GUIDE_FINDER_ENABLED: 'off', GUIDE_FINDER_ASSISTANT: 'true' }))).status, 404);
  assert.deepEqual(await searchPage('tarpon near Islamorada', headers, () => ({})), { status: 'off' });
  await withEnv({ GUIDE_FINDER_ENABLED: undefined }, async () => {
    const response = await POST(post('tarpon near Islamorada'));
    assert.equal(response.status, 404);
    assert.equal(await response.text(), '');
    await assert.rejects(GuideFinderPage({ searchParams: Promise.resolve({ q: 'tarpon near Islamorada' }) }), /NEXT_HTTP_ERROR_FALLBACK;404/);
  });
});

// ---------- flag on ----------

test('flag ON: the route file answers in search mode with no key and no provider configured', async () => {
  await withEnv({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: undefined, GUIDE_FINDER_KILL: undefined, ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined }, async () => {
    const logged: unknown[] = [];
    const original = console.log;
    console.log = (line: unknown) => { logged.push(line); };
    try {
      const reply = await readReply(await POST(post('tarpon near Islamorada')));
      assert.equal(reply.status, 200);
      assert.equal(reply.mode, 'search');
      assert.equal(reply.cards.length, 8);
      assert.ok(reply.cards.every((card) => card.species?.includes('Tarpon')));
      // Assistant requested but no key: still search mode, no outbound call is attempted.
      const noKey = await withEnv({ GUIDE_FINDER_ASSISTANT: 'true' }, async () => readReply(await POST(post('tarpon near Islamorada'))));
      assert.equal(noKey.mode, 'search');
      assert.equal(noKey.notice, undefined);
    } finally {
      console.log = original;
    }
    assert.equal(logged.length, 2);
    assert.match(String(logged[1]), /"outcome":"search_no_key"/);
  });
});

test('flag ON: the mount renders the panel as a plain GET form that works before or without JavaScript', () => {
  const html = renderToStaticMarkup(<GuideFinderMount env={ON} />);
  assert.match(html, /<section[^>]*aria-labelledby="[^"]+"/);
  assert.match(html, /<h2[^>]*>Guide Finder<\/h2>/);
  assert.match(html, /<form[^>]*role="search"[^>]*action="\/guide-finder"[^>]*method="get"/);
  assert.match(html, /<label[^>]*for="([^"]+)"[^>]*>Where do you want to fish, and for what\?<\/label>/);
  const inputId = /<label[^>]*for="([^"]+)"/.exec(html)?.[1];
  assert.match(html, new RegExp(`<input[^>]*id="${inputId}"[^>]*type="search"[^>]*name="q"`));
  assert.match(html, /<input[^>]*required=""[^>]*maxLength="300"/i);
  assert.match(html, /<button[^>]*type="submit"[^>]*>Find guides<\/button>/);
  assert.doesNotMatch(html, /<button[^>]*disabled/);
  // Example questions are real links to the server-rendered results page.
  assert.match(html, /<a[^>]*href="\/guide-finder\?q=Tarpon%20near%20Islamorada"[^>]*>Tarpon near Islamorada<\/a>/);
  // Live regions exist before any result, so later updates are announced.
  assert.match(html, /<p[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*><\/p>/);
  assert.match(html, /Confirm current prices, availability and licensing requirements with the operator/);
  withEnv({ GUIDE_FINDER_ENABLED: 'true' }, () => {
    assert.match(renderToStaticMarkup(<GuideFinderMount />), /^<section/, 'default environment, flag on');
  });
});

test('no JavaScript: /guide-finder?q= renders the ranked cards on the server', async () => {
  await withEnv({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock' }, async () => {
    const html = renderToStaticMarkup(await GuideFinderPage({ searchParams: Promise.resolve({ q: 'tarpon near Islamorada' }) }) as ReactElement);
    assert.match(html, /<main[^>]*><p class="eyebrow">GUIDE FINDER<\/p><h1>Find a fishing guide or charter<\/h1>/);
    assert.doesNotMatch(html, /<h2/, 'the page supplies the heading; the panel does not repeat it');
    assert.match(html, /<input[^>]*name="q"[^>]*value="tarpon near Islamorada"/);
    // Result count for screen readers and the answer sentence for everyone.
    const total = Number(/role="status"[^>]*>8 of (\d+) matching listings shown for tarpon near Islamorada\.<\/p>/.exec(html)?.[1]);
    assert.ok(total > 8, 'result count is announced');
    assert.match(html, new RegExp(`\\d+ of these ${total} list tarpon on their linked page and are shown first\\. Species are not verified by Rate Your Guide\\.`));
    assert.match(html, /aria-live="polite" aria-busy="false"/);
    const cards = html.match(/<li id="[^"]+" class="card">.*?<\/ul><\/li>/g) ?? [];
    assert.equal(cards.length, 8);
    for (const card of cards) {
      assert.match(card, /<h3 class="cardName"><a href="\/florida\/areas\/[a-z0-9-]+(?:\/\d+)?#[a-z0-9-]+-heading">[^<]+<\/a><\/h3>/, 'name links to the card on the state page');
      assert.match(card, /<dt>(Trip departure|Operator base|Service area|Listed locality \(not a confirmed departure\))<\/dt><dd>[^<]+<\/dd>/, 'location label');
      assert.match(card, /<dt>Species listed on the linked page<\/dt><dd>[^<]*Tarpon[^<]*<\/dd>/, 'species line, tarpon listings first');
      assert.match(card, /<a href="\/florida\/areas\/[a-z0-9-]+(?:\/\d+)?#[a-z0-9-]+-heading">See it on the Florida page<\/a>/, 'state page anchor link');
      assert.match(card, /<a href="https:\/\/[^"]+" rel="noreferrer">(Official website|Marketplace listing|Tourism directory listing|State directory listing|Listed in [^<]+)<span class="srOnly">: [^<]+<\/span><\/a>/, 'labelled listing link');
    }
    assert.match(html, /Species and water types come from each listing’s linked page and are not verified by Rate Your Guide\./);
    assert.match(html, /<a href="\/florida">All Florida listings<\/a>/);
    assert.match(html, /<a class="clear" href="\/guide-finder">Clear results<\/a>/);
    // A GET never calls a model, even with the assistant switched on: this is the deterministic search answer.
    const state = await searchPage('tarpon near Islamorada', headers);
    assert.equal(state.status === 'ok' && state.result.mode, 'search');
  });
});

test('no JavaScript: empty query, nothing matched, array query and burst limit', async () => {
  await withEnv({ GUIDE_FINDER_ENABLED: 'true' }, async () => {
    const empty = renderToStaticMarkup(await GuideFinderPage({ searchParams: Promise.resolve({}) }) as ReactElement);
    assert.match(empty, /<form[^>]*action="\/guide-finder"/);
    assert.doesNotMatch(empty, /class="card"|class="exchange"/);
    const none = renderToStaticMarkup(await GuideFinderPage({ searchParams: Promise.resolve({ q: ['guide near Atlantis Trench', 'ignored'] }) }) as ReactElement);
    assert.match(none, /No published listing matched/);
    assert.match(none, /role="status"[^>]*>No listings shown for guide near Atlantis Trench\.<\/p>/);
    assert.match(none, /<a href="\/states">Browse all states<\/a>/);
    assert.doesNotMatch(none, /class="card"/);
    // Markup in the query is shown as text, never as HTML.
    const hostile = renderToStaticMarkup(await GuideFinderPage({ searchParams: Promise.resolve({ q: '<script>alert(1)</script> "onmouseover=x' }) }) as ReactElement);
    assert.doesNotMatch(hostile, /<script|"onmouseover/);
  });
  const env = () => ({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_IP_PER_MINUTE: '2' });
  const store = new MemoryCounterStore();
  assert.equal((await searchPage('charters in Key West', headers, env, store)).status, 'ok');
  assert.equal((await searchPage('charters in Key West', headers, env, store)).status, 'ok');
  assert.deepEqual(await searchPage('charters in Key West', headers, env, store), { status: 'limited' });
  assert.deepEqual(await searchPage(' ', headers, env, store), { status: 'empty' });
  assert.match(renderToStaticMarkup(<GuideFinder headingLevel="none" initialError="Too many searches in a short time. Give it a minute and try again." />), /<p class="error" role="alert">Too many searches/);
});

test('panel markup: assistant answers link refs to their cards, unknown refs are dropped, text is never HTML', async () => {
  const state = await searchPage('walleye charter Devils Lake', headers, () => ON, new MemoryCounterStore());
  assert.equal(state.status, 'ok');
  if (state.status !== 'ok') return;
  const html = renderToStaticMarkup(<GuideFinder initial={{ ...state.result, mode: 'assistant', text: 'Try [L1] or [L77]. <img src=x onerror=alert(1)>', notice: 'A notice.' }} />);
  const firstCardId = /<li id="([^"]+)" class="card">/.exec(html)?.[1];
  assert.ok(firstCardId);
  assert.match(html, new RegExp(`<a href="#${firstCardId}" class="ref" aria-label="Listing 1 below">1</a>`));
  assert.doesNotMatch(html, /L77|<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<p class="notice">A notice\.<\/p>/);
  assert.equal(resultSummary({ cards: [], total: 0, question: 'x', pending: true }), 'Searching for x');
  assert.equal(resultSummary({ cards: state.result.cards.slice(0, 1), total: 1, question: 'x', pending: false }), '1 listing shown for x.');
});

// ---------- what ships to the browser, and the stylesheet ----------

test('the client component imports nothing that could carry the index or a key into the browser bundle', () => {
  const client = source('components/GuideFinder.tsx');
  assert.match(client, /^'use client';/);
  const imports = [...client.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]);
  // Patch 53: plus the site-facts list, which itself imports only the types and its stylesheet.
  // Patch 54: plus the review-quotes list, which likewise imports only the types and its stylesheet.
  assert.deepEqual(imports.sort(), ['../lib/guide-finder/types', '../lib/guide-finder/types', './GuideFinder.module.css', './GuideFinderSiteFacts', './ReviewQuotes', './TripRequestForm', 'react', 'react']);
  // Trip requests: the form imports the types, its stylesheet and the shared checks, which import nothing at all.
  assert.deepEqual([...source('components/TripRequestForm.tsx').matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]).sort(), ['../lib/guide-finder/types', '../lib/trip-requests/core.mjs', './TripRequestForm.module.css', 'react', 'react']);
  assert.doesNotMatch(source('lib/trip-requests/core.mjs'), /^import /m, 'core.mjs imports nothing');
  assert.doesNotMatch(source('components/TripRequestForm.tsx').replace(/^\s*\/\/.*$/gm, ''), /process\.env|localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML|innerHTML|NEXT_PUBLIC_/);
  assert.deepEqual([...source('components/GuideFinderSiteFacts.tsx').matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]).sort(), ['../lib/guide-finder/types', './GuideFinderSiteFacts.module.css']);
  assert.deepEqual([...source('components/ReviewQuotes.tsx').matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]).sort(), ['../lib/guide-finder/types', './ReviewQuotes.module.css']);
  assert.doesNotMatch(source('lib/guide-finder/types.ts'), /^import /m, 'types.ts imports nothing');
  assert.doesNotMatch(client.replace(/^\s*\/\/.*$/gm, ''), /process\.env|localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML|innerHTML/);
  // No NEXT_PUBLIC_ variable is introduced anywhere (an existing public Supabase URL name is only read, on the server).
  for (const file of ['components/GuideFinder.tsx', 'components/GuideFinderMount.tsx', 'app/guide-finder/page.tsx', 'app/api/guide-finder/route.ts']) {
    assert.doesNotMatch(source(file).replace(/^\s*\/\/.*$/gm, ''), /NEXT_PUBLIC_/, file);
  }
  // A route file may only export handlers and route config.
  const route = source('app/api/guide-finder/route.ts');
  assert.deepEqual([...route.matchAll(/^export (?:const|function|async function) (\w+)/gm)].map((match) => match[1]).sort(), ['POST', 'dynamic', 'maxDuration', 'runtime']);
});

test('stylesheet: every class the components use exists; focus, reduced motion and narrow screens are covered', () => {
  const css = source('components/GuideFinder.module.css');
  const used = new Set([...`${source('components/GuideFinder.tsx')}${source('components/GuideFinderMount.tsx')}`.matchAll(/styles\.([A-Za-z]+)/g)].map((match) => match[1] ?? ''));
  assert.ok(used.size > 20);
  for (const name of used) assert.match(css, new RegExp(`\\.${name}\\b`), `.${name} is defined`);
  const defined = new Set([...css.matchAll(/\.([a-z][A-Za-z]+)(?=[\s,:{.>)])/g)].map((match) => match[1] ?? ''));
  for (const name of defined) assert.ok(used.has(name), `.${name} is used`);
  assert.match(css, /\.input:focus-visible,\s*\.submit:focus-visible,\s*\.clear:focus-visible,\s*\.panel a:focus-visible\s*\{\s*outline: 3px solid/);
  assert.doesNotMatch(css, /outline:\s*(none|0)\b/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*animation: none/);
  assert.match(css, /@media \(max-width: 30rem\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  // Nothing that forces a width wider than a 320px screen.
  for (const match of css.matchAll(/(?:min-inline-size|min-width|(?<![-\w])width|inline-size):\s*(\d+)(px|rem)/g)) {
    const pixels = Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
    assert.ok(pixels <= 280, `${match[0]} fits a 320px viewport`);
  }
  assert.doesNotMatch(css, /:global|!important|@import|url\(/);
});

// ---------- patch 17: the conversation view ----------

test('conversation view: the /search link and the follow-up chips render as links that work without JavaScript', async () => {
  const state = await searchPage('walleye charter Devils Lake', headers, () => ON, new MemoryCounterStore());
  assert.equal(state.status, 'ok');
  if (state.status !== 'ok') return;
  assert.equal(state.assistant, false, 'assistant flag off: the page reports that no model will answer');
  const html = renderToStaticMarkup(<GuideFinder headingLevel="none" initial={{
    ...state.result,
    searchLink: { href: '/search?scope=north-dakota&species=walleye', label: 'See all 12 walleye guides in North Dakota' },
    followups: [{ label: 'Northern pike (4)', question: 'northern pike guides in North Dakota', count: 4 }],
  }} />);
  assert.match(html, /<p class="searchLink"><a href="\/search\?scope=north-dakota&amp;species=walleye">See all 12 walleye guides in North Dakota<\/a><\/p>/);
  assert.match(html, /<div class="chips" role="group" aria-label="Ask next"><span class="chipsLabel">Ask next<\/span><a class="chip" href="\/guide-finder\?q=northern%20pike%20guides%20in%20North%20Dakota" rel="nofollow">Northern pike \(4\)<\/a><\/div>/);
  // Focus target for the newest question and the live regions.
  assert.match(html, /<p id="gf-[^"]+-asked-0" class="asked" tabindex="-1">/);
  assert.match(html, /role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(html, /<p class="answer" aria-live="polite" aria-busy="false">/);
  // The form is a plain GET to /guide-finder.
  assert.match(html, /<form[^>]*action="\/guide-finder"[^>]*method="get"|<form[^>]*method="get"[^>]*action="\/guide-finder"/);
});

test('conversation view: the page asks the assistant only when it is available, and a GET itself never does', async () => {
  const live = { GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', ANTHROPIC_API_KEY: 'test-key-not-real', GUIDE_FINDER_COUNTER_STORE: 'memory' };
  const state = await searchPage('walleye charter Devils Lake', headers, () => live, new MemoryCounterStore());
  assert.equal(state.status === 'ok' && state.assistant, true);
  const killed = await searchPage('walleye charter Devils Lake', headers, () => ({ ...live, GUIDE_FINDER_KILL: 'true' }), new MemoryCounterStore());
  assert.equal(killed.status === 'ok' && killed.assistant, false);
  const noKey = await searchPage('walleye charter Devils Lake', headers, () => ({ GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_COUNTER_STORE: 'memory' }), new MemoryCounterStore());
  assert.equal(noKey.status === 'ok' && noKey.assistant, false);
  const page = source('app/guide-finder/page.tsx');
  assert.match(page, /autoRun: state\.assistant/);
  const client = source('components/GuideFinder.tsx');
  assert.match(client, /if \(!autoRun \|\| autoStarted\.current/, 'asked once');
  assert.match(client, /inputRef\.current\?\.focus\(\)/, 'focus returns to the field when results are cleared');
});

test('conversation view stylesheet: theme tokens, 44px targets on a phone, search link and chips', () => {
  const css = source('components/GuideFinder.module.css');
  for (const token of ['--accent', '--on-accent', '--s1', '--s2', '--line-2', '--field', '--ink', '--focus', '--danger']) assert.match(css, new RegExp(`var\\(${token}`), token);
  for (const line of css.split('\n').filter((text) => /\b(?:Field|FieldText|GrayText)\b/.test(text) && !text.trim().startsWith('*'))) assert.match(line, /var\(--/, `system colour only as a fallback: ${line.trim()}`);
  const phone = /@media \(max-width: 30rem\)\s*\{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? '';
  assert.match(phone, /\.example,\s*\.clear\s*\{\s*min-block-size: 44px/);
  assert.match(css, /\.chip\s*\{[^}]*min-block-size: 44px/);
  assert.match(css, /\.searchLink a\s*\{[^}]*min-block-size: 44px/);
});
