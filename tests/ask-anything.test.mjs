// Patch 54: ask-anything, checks that need no TypeScript run. The behavioural tests (review terms, exact quotes, page scope,
// no unpublished text, search_reviews, assistant grounding, question detection vs plain searches, "What anglers say") are
// tests/guide-finder/ask-anything.test.tsx, run with the other Guide Finder tests. The database side (only published,
// unreported, relationship-free reviews of published profiles) is asserted by the migration's dry run.
// Run from the application root: node --test tests/ask-anything.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const code = path => read(path).replace(/^\s*\/\/.*$/gm, '');

test('/search: a question goes to ask-anything only with q (and a state page scope), read as a question and NOT read cleanly, or about conditions', () => {
  const page = code('app/search/page.tsx');
  const ask = page.indexOf('(asksConditions(asked) || (await operatorFacts()).operatorPlan(asked).specialty || (isQuestionLike(asked)');
  const plain = page.indexOf('if (query.q && dropped.length === 0 && Object.keys(raw).every((key) => key === \'q\'))');
  assert.ok(ask > 0 && plain > ask, 'the ask branch runs first and the original phrase branch is still there, unchanged');
  // Patch 56: or a question about conditions at a covered water ("Kenai flows"), which a plain place alone never is.
  assert.match(page, /Object\.keys\(raw\)\.every\(\(key\) => key === 'q' \|\| key === 'scope'\)\s*&& \(asksConditions\(asked\) \|\| \(await operatorFacts\(\)\)\.operatorPlan\(asked\)\.specialty \|\| \(isQuestionLike\(asked\) && !interpretPhrase\(query\.q, scopedRecords\(\), scopeGeo, captain\)\.clean\)\)\)/);
  assert.match(page, /if \(ask\.status === 'ok'\) \{/, 'flag off or rate limited: the ordinary search answers');
  // The original redirect for a clean phrase and the canonical redirect are untouched.
  assert.match(page, /if \(read\.clean\) \{\s*const target = scopedUrl\(read\.query\);\s*if \(target !== scopedUrl\(query\)\) redirect\(target\);/);
  assert.match(page, /const clean = note \? undefined : canonicalRedirect\(raw, query, dropped\);/);
});

test('/search loads the Guide Finder indexes only for a search with words, never to browse', () => {
  const page = code('app/search/page.tsx');
  assert.doesNotMatch(page, /^import .*guide-finder\/(?:service|operator-facts)/m);
  assert.match(page, /const guideFinder = \(\) => import\('@\/lib\/guide-finder\/service'\);/);
  assert.match(page, /const operatorFacts = \(\) => import\('@\/lib\/guide-finder\/operator-facts'\);/);
});

test('the home and state search boxes are unchanged GET forms to /search (no script added to them)', () => {
  const home = code('app/page.tsx');
  assert.match(home, /<form className=\{styles\.search\} method="get" action="\/search" role="search"/);
  assert.match(code('components/StateParts.tsx'), /<form className="state-search" method="get" action="\/search" role="search"[^>]*>\s*<input type="hidden" name="scope" value=\{scope\} \/>/);
});

test('the answer is server-rendered with no model call; the assistant runs only in the browser and only when available', () => {
  const service = code('lib/guide-finder/service.ts');
  const ask = service.slice(service.indexOf('export async function askSearch'));
  assert.ok(ask.length > 0);
  assert.doesNotMatch(ask, /runAssistant|providerFor|\.start\(/, 'the GET never calls a model');
  assert.match(ask, /assistant: config\.searchOnly === undefined/);
  const answer = code('components/AskAnswer.tsx');
  assert.doesNotMatch(answer, /'use client'/);
  assert.match(answer, /assistant\s*\? <AskAssistant/);
  const client = code('components/AskAssistant.tsx');
  assert.match(client, /^'use client';/);
  assert.match(client, /fetch\('\/api\/guide-finder'/);
  assert.doesNotMatch(client, /process\.env|NEXT_PUBLIC_|dangerouslySetInnerHTML|innerHTML/);
});

test('profile "What anglers say" is chosen in the browser from the reviews already loaded, with no model and no extra request', () => {
  const reviews = code('components/launch/PublishedReviews.tsx');
  assert.match(reviews, /\{page && <AnglersSay page=\{page\} profilePath=\{profilePath\} guideName=\{guideName\}\/>\}/);
  const section = reviews.slice(reviews.indexOf('export function AnglersSay'));
  assert.match(section, /representativeQuotes\(/);
  assert.doesNotMatch(section, /fetch\(|guide-finder\/(?:engine|service|provider)|anthropic/i);
  const quotes = code('lib/review-search/quotes.ts');
  assert.doesNotMatch(quotes, /^import /m, 'quotes.ts is pure: no import at all');
  assert.match(quotes, /export const MIN_REVIEWS_FOR_QUOTES = 3;/);
});

test('review rows reach the site only through rmg_review_search_v1, and each is mapped to a published profile before use', () => {
  const live = code('lib/review-search/live.ts');
  assert.match(live, /^import 'server-only';/m);
  assert.match(live, /client\.rpc\('rmg_review_search_v1'/);
  assert.doesNotMatch(live, /\.from\('reviews'\)|public_angler_reviews|service_role|SERVICE_ROLE/);
  assert.match(live, /const profile = profiles\.get\(row\.source\);\s*if \(!profile\) continue;/);
  assert.match(live, /publicReviewText\(profile\.sourceId, row\.id, row\.body\)/);
});

test('the launcher stays hidden without the assistant, and /write-review is still gone', () => {
  assert.match(code('components/GuideFinderLauncherMount.tsx'), /if \(!helpBotAvailable\(env\)\) return null;/);
  assert.doesNotMatch(read('app/layout.tsx'), /write-review/i);
});

test('patch 56: the GET answer fetches conditions only through lib/conditions (cached agency clients), and the model never gets a URL', () => {
  const service = code('lib/guide-finder/service.ts');
  assert.match(service, /const conditions: ConditionsLookup = async \(placeKey\) => \(await import\('\.\.\/conditions'\)\)\.getConditionsForPlace\(placeKey\);/);
  const tool = code('lib/guide-finder/conditions.ts');
  const render = tool.slice(tool.indexOf('export function renderConditionsForModel'), tool.indexOf('export type ConditionsToolResult'));
  assert.doesNotMatch(render, /\.url\b|https?:/, 'no URL in what the model reads');
  assert.doesNotMatch(code('lib/conditions/ask.ts'), /fetch\(|getJson|import\('/, 'the wording module never fetches');
  const answer = code('components/AskAnswer.tsx');
  assert.match(answer, /\{result\.browse && <p className=\{styles\.browse\}><a href=\{result\.browse\.href\}>/);
  assert.match(answer, /conditionsSources\(result\.conditions\)/);
});
