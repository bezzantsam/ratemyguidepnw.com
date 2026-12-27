// Legacy public hostnames move permanently to https://rateyourguide.com.
// Run from the repository root: node --test tests/legacy-host-redirect.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  }, fileName: path}).outputText;
  const exports = {};
  new Function('exports', 'require', 'process', 'URL', 'URLSearchParams', code)(
    exports,
    key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; },
    {env: {VERCEL_ENV: 'production'}},
    URL,
    URLSearchParams,
  );
  return exports;
}

const redirect = load('lib/legacy-host-redirect.ts');

test('legacy hosts redirect permanently and keep path and query', () => {
  assert.equal(redirect.LEGACY_HOST_REDIRECT_STATUS, 308);
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/for-guides', '?q=Wolfe'), 'https://rateyourguide.com/for-guides?q=Wolfe');
  assert.equal(redirect.legacyHostRedirectUrl('WWW.RateMyGuidePNW.com:443', '/guides', ''), 'https://rateyourguide.com/guides');
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com.', '/', '?utm_source=email'), 'https://rateyourguide.com/?utm_source=email');
});

test('localhost, preview hosts, the canonical host, webhooks, and auth callbacks stay put', () => {
  for (const host of ['localhost', 'localhost:3000', '127.0.0.1', 'rateyourguide.com', 'www.rateyourguide.com', 'ratemyguidepnw.vercel.app', 'preview-ratemyguidepnw.vercel.app']) {
    assert.equal(redirect.legacyHostRedirectUrl(host, '/for-guides', '?q=x'), undefined, host);
  }
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/api/guide-premium/webhook', ''), undefined);
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/api/website-checkout/webhook', ''), undefined);
  assert.equal(redirect.legacyHostRedirectUrl('www.ratemyguidepnw.com', '/auth/callback', '?code=abc'), undefined);
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/guides/og-0002254', '?code=pkce&intent=claim'), undefined);
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/api/guide-premium/webhook', '', 'POST'), undefined);
  assert.equal(redirect.legacyHostRedirectUrl('ratemyguidepnw.com', '/for-guides', '', 'POST'), undefined);
});

test('middleware issues the legacy-host redirect before other page redirects', () => {
  const calls = [];
  const response = extra => ({headers: {set() {}}, ...extra});
  const next = {NextResponse: {next: () => response({kind: 'next'}), redirect: (to, status) => {
    calls.push([String(to), status]);
    return response({kind: 'redirect', status, url: String(to)});
  }}};
  const mw = load('middleware.ts', {
    'next/server': next,
    './lib/canonical-share': load('lib/canonical-share.ts'),
    './lib/national-profiles/redirects': {PROFILE_REDIRECT_STATUS: 301, profileRedirectTarget: () => null},
    './lib/home-redirect': load('lib/home-redirect.ts'),
    './lib/legacy-host-redirect': redirect,
    './lib/retired-pages': load('lib/retired-pages.ts'),
  });
  const request = (host, pathname, search = '', method = 'GET') => ({
    method, nextUrl: {pathname, search}, url: `https://${host}${pathname}${search}`, headers: {get: () => host},
  });
  const moved = mw.middleware(request('ratemyguidepnw.com', '/washington/wa-144', '?intent=claim'));
  assert.equal(moved.kind, 'redirect');
  assert.equal(moved.status, 308);
  assert.equal(moved.url, 'https://rateyourguide.com/washington/wa-144?intent=claim');
  assert.equal(mw.middleware(request('www.ratemyguidepnw.com', '/')).url, 'https://rateyourguide.com/');
  assert.equal(mw.middleware(request('rateyourguide.com', '/for-guides')).kind, 'next');
  assert.equal(mw.middleware(request('localhost:3000', '/')).kind, 'next');
  assert.equal(mw.middleware(request('ratemyguidepnw-git-branch.vercel.app', '/')).kind, 'next');
  assert.equal(mw.middleware(request('ratemyguidepnw.com', '/api/guide-premium/webhook', '', 'POST')).kind, 'next');
  assert.equal(mw.middleware(request('ratemyguidepnw.com', '/auth/callback', '?code=abc')).kind, 'next');
  assert.equal(calls.length, 2);
});
