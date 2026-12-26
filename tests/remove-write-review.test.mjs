// Patch 52: the separate "Write a Review" page (/write-review) is gone. Rating starts from the home search (each result has a
// "Rate" link to the profile's rating form) or from a profile. Old links redirect permanently (308) to the home page, query kept.
// Run from the application root: node --test tests/remove-write-review.test.mjs   (needs `typescript`)
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  new Function('exports', 'require', 'process', 'URL', code)(exports, key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; }, {env: {VERCEL_ENV: 'production'}}, URL);
  return exports;
}

test('the header has no "Write a Review" link (desktop and mobile share one navigation) and the footer has none either', () => {
  const layout = read('app/layout.tsx');
  assert.doesNotMatch(layout, /Write a Review|write-review/i);
  assert.equal((layout.match(/<nav /g) ?? []).length, 3, 'main navigation, footer states, footer links: no separate mobile menu to clean');
  assert.match(layout, /<Link href="\/states">Browse by state<\/Link>/);
  assert.match(layout, /<Link href="\/about">About<\/Link>/);
});

test('the /write-review page and everything under it is gone', () => {
  assert.equal(existsSync('app/write-review'), false);
});

test('/write-review (and any path under it) redirects 308 directly to the final home or directory URL; nothing else moves', () => {
  const retired = load('lib/retired-pages.ts');
  assert.equal(retired.RETIRED_PAGE_STATUS, 308);
  assert.equal(retired.retiredPageTarget('/write-review', ''), '/');
  assert.equal(retired.retiredPageTarget('/write-review', '?q=Rod+Shulley&state=Oregon'), '/?q=Rod+Shulley&state=Oregon');
  assert.equal(retired.retiredPageTarget('/write-review/', ''), '/');
  assert.equal(retired.retiredPageTarget('/write-review/anything/else', '?utm_source=x'), '/?utm_source=x');
  for (const path of ['/', '/write-reviews', '/write-reviewer', '/guides', '/guides/og-0002254', '/reviews', '/search'])
    assert.equal(retired.retiredPageTarget(path, '?q=x'), undefined, path);

  const calls = [];
  const response = extra => ({headers: {set() {}}, ...extra});
  const next = {NextResponse: {next: () => response({kind: 'next'}), redirect: (to, status) => { calls.push([String(to), status]); return response({kind: 'redirect', status, url: String(to)}); }}};
  const mw = load('middleware.ts', {
    'next/server': next, './lib/canonical-share': load('lib/canonical-share.ts'),
    './lib/national-profiles/redirects': {PROFILE_REDIRECT_STATUS: 301, profileRedirectTarget: () => null},
    './lib/home-redirect': load('lib/home-redirect.ts'), './lib/legacy-host-redirect': {LEGACY_HOST_REDIRECT_STATUS: 308, legacyHostRedirectUrl: () => undefined}, './lib/retired-pages': retired,
  });
  const request = (pathname, search = '') => ({nextUrl: {pathname, search}, url: `https://rateyourguide.com${pathname}${search}`, headers: {get: () => 'rateyourguide.com'}});
  for (const [path, search, to] of [
    ['/write-review', '', 'https://rateyourguide.com/'],
    ['/write-review', '?q=Wolfe', 'https://rateyourguide.com/guides?q=Wolfe'],
    ['/write-review/x', '?utm_source=email&state=Oregon', 'https://rateyourguide.com/guides?state=Oregon'],
    ['/write-review/x', '?utm_source=email', 'https://rateyourguide.com/?utm_source=email'],
  ]) {
    const moved = mw.middleware(request(path, search));
    assert.equal(moved.kind, 'redirect', path + search);
    assert.equal(moved.status, 308, path + search);
    assert.equal(moved.url, to, path + search);
  }
  for (const path of ['/', '/guides', '/search', '/guides/og-0002254']) assert.equal(mw.middleware(request(path)).kind, 'next', path);
  assert.equal(calls.length, 4);
});

function sourceFiles(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(?:tsx?|mjs|js|json|css)$/.test(name) ? [path] : [];
  });
}

test('no internal link, route or return target names /write-review any more (only the redirect itself)', () => {
  const files = [...['app', 'components', 'lib', 'scripts'].flatMap(sourceFiles), 'middleware.ts', 'next.config.ts'];
  assert.ok(files.length > 200);
  const offenders = files.filter(path => path !== join('lib', 'retired-pages.ts') && /(?<![#\w-])\/write-review\b/.test(read(path)));
  assert.deepEqual(offenders, []);
  assert.doesNotMatch(read('app/sitemap.ts') + read('lib/canonical-share.ts'), /\/write-review/, 'not in the sitemap or the public page list');
  // A stale ?returnTo=/write-review... is no longer accepted as a search to go back to.
  assert.doesNotMatch(read('lib/directory-url.ts'), /write-review/);
});

test('rating still works from profiles: the rating form anchor, the review intent, and the search "Rate" links that lead there', () => {
  const engagement = read('components/launch/GuideEngagement.tsx');
  assert.match(engagement, /<section className="section launch-controls" id="write-review">/, 'the profile rating form (Oregon, Washington and national profiles)');
  assert.match(engagement, /<ReturnToResults fallback="\/"\/>/);
  assert.match(read('components/launch/WashingtonReviewStatus.tsx'), /id="write-review"[\s\S]*<ReturnToResults fallback="\/"\/>/);
  assert.match(read('lib/national-profiles/render.tsx'), /<GuideEngagement /);
  assert.match(read('app/guides/[slug]/page.tsx'), /<GuideEngagement /);
  assert.match(read('app/washington/[id]/page.tsx'), /<GuideEngagement /);
  // The home search results' "Rate" link opens that guide's profile at its rating form.
  assert.match(read('components/ScopedSearchView.tsx'), /export const rateHref = \(href: string\): string => `\$\{href\}\?intent=review#write-review`;/);
  assert.match(read('components/AuthPanel.tsx'), /search==='\?intent=review'/);
  // The community listing page's generic CTA now starts from the home search.
  assert.match(read('app/listings/[id]/page.tsx'), /<Link href="\/">Find a guide to review<\/Link>/);
});

test('"Back to rating search" points at the home search for a rating visit, and plain search otherwise', () => {
  const source = read('components/ReturnToResults.tsx');
  assert.match(source, /fallback\?:'\/guides'\|'\/'/);
  assert.match(source, /const reviewSearch=reviewIntent&&\(href==='\/'\|\|href\.startsWith\('\/\?'\)\);/);
});
