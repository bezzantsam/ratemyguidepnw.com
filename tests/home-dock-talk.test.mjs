// Patch 48 (owner decision 2026-12-09): Dock Talk is no longer on the home page. The home page is the hero (headline, search box, trust line)
// and, directly below it, Browse by place. Dock Talk itself stays on /reviews, with the patch 45 feed fix in lib/dock-talk.ts (the sources
// travel in parts below the RPC's 131072-byte limit, so /reviews keeps showing every published review; tested in dock-talk-feed.test.mjs).
// This file keeps the patch 45 desktop layout checks for the home page.
// Run from the application root: node --test tests/home-dock-talk.test.mjs   (needs `typescript`, `react`, `react-dom`; no network)
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(`${process.cwd()}/`);
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}, env = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  new Function('exports', 'require', 'process', code)(exports, key => { assert.ok(Object.hasOwn(imports, key), `${path}: unexpected dependency ${key}`); return imports[key]; }, {env});
  return exports;
}
const Link = ({href, children, prefetch: _prefetch, ...rest}) => React.createElement('a', {href, ...rest}, children);
const linkStub = {__esModule: true, default: Link};
const cssStub = {__esModule: true, default: new Proxy({}, {get: (_, key) => String(key)})};

// ---- the home page has no Dock Talk -------------------------------------------------------------------------------------------

function home(places = () => React.createElement('section', {id: 'browse-by-place'}, 'Browse by place'), concierge = false) {
  // Only these imports are allowed: a Dock Talk component or the review feed would fail the load as an unexpected dependency.
  const page = load('app/page.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/headers': {headers: async () => new Headers()}, './home.module.css': cssStub,
    '@/lib/canonical-share': {isProductionApex: () => false, publicPageMetadata: () => ({})},
    '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({searchEnabled: false})},
    '@/components/HomeWaters': {__esModule: true, default: places},
    '@/components/WebsiteOfferBand': {__esModule: true, default: () => null},
    '@/components/GuideFinder': {__esModule: true, default: () => React.createElement('section', {'aria-label': 'Guide Finder'})},
    '@/lib/guide-finder/config': {homeConciergeAvailable: () => concierge},
  });
  return {page, html: renderToStaticMarkup(React.createElement(page.default))};
}

test('home (patch 48): no Dock Talk heading, cards or "See all Dock Talk" link; Browse by place comes directly after the trust line', () => {
  const {html} = home();
  assert.doesNotMatch(html, /Dock Talk|dock-talk|href="\/reviews"|Read review|Latest reviews|★/);
  assert.match(html, /<button type="submit">Search<\/button>/);
  const trust = html.indexOf('Listings come from public sources');
  const places = html.indexOf('<section id="browse-by-place">Browse by place</section>');
  assert.ok(trust > 0 && places > trust, 'Browse by place sits below the trust line');
  // Nothing renders between the end of the hero and Browse by place.
  assert.match(html, /<\/p><\/div><section id="browse-by-place">Browse by place<\/section><\/main>$/);
  // With no place tiles the page is the hero alone (no empty Dock Talk placeholder either).
  assert.match(home(() => null).html, /<\/p><\/div><\/main>$/);
});

test('the enabled homepage renders one Guide Finder with search and state navigation', () => {
  const {html} = home(undefined, true);
  assert.equal((html.match(/aria-label="Guide Finder"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<form[^>]+action="\/search"/);
  assert.match(html, /href="\/search"/);
  assert.match(html, /href="\/states"/);
  assert.match(html, /Browse by place/);
});

test('home (patch 48): the page and its styles carry no Dock Talk code; the home-only Dock Talk files are gone', () => {
  const source = read('app/page.tsx');
  assert.doesNotMatch(source.replace(/\{\/\*[\s\S]*?\*\/\}/g, ''), /DockTalk|dock-talk|home-dock|getPublishedDockReviews|DockReviews/);
  assert.doesNotMatch(source, /export const revalidate/, 'the five-minute refresh was only for the Dock Talk cards');
  assert.equal((source.match(/<HomeWaters \/>/g) ?? []).length, 1);
  for (const path of ['components/HomeDockTalk.tsx', 'components/HomeDockTalk.module.css', 'lib/home-dock-talk.ts', 'lib/home-dock-cards.ts']) {
    assert.equal(existsSync(path), false, `${path} is removed`);
  }
  const sources = dir => readdirSync(dir, {recursive: true}).filter(name => /\.(tsx?|m?js|css)$/.test(name)).map(name => `${dir}/${name}`);
  for (const path of ['app', 'components', 'lib'].flatMap(sources)) {
    assert.doesNotMatch(read(path), /HomeDockTalk|home-dock-talk|home-dock-cards|getHomeDockCards/, `${path} refers to the removed home Dock Talk`);
  }
});

// ---- /reviews keeps Dock Talk -------------------------------------------------------------------------------------------------

test('/reviews (patch 48 keeps it): Dock Talk with the published total and the review list from the moderated feed', async () => {
  const calls = [];
  const reviews = [{id: '00000000-0000-4000-8000-000000000001', guideName: 'Test Guide 1'}];
  const page = load('app/reviews/page.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/link': linkStub, '@/components/DockReviews.module.css': cssStub,
    '@/lib/canonical-share': {publicPageMetadata: () => ({})},
    '@/components/DockReviews': {__esModule: true, default: ({reviews: list}) => React.createElement('ol', {id: 'dock'}, list.map(r => React.createElement('li', {key: r.id}, r.guideName)))},
    '@/lib/dock-talk': {getPublishedDockReviews: async (...args) => { calls.push(args); return {status: 'ready', reviews, nextCursor: null, total: 42}; }},
  }, {RMG_LAUNCH_ENABLED: 'true'});
  const html = renderToStaticMarkup(await page.default({searchParams: Promise.resolve({})}));
  assert.deepEqual(calls, [[20, undefined, true]]);
  assert.match(html, />Dock Talk<\/p>/);
  assert.match(html, /42 published angler reviews/);
  assert.match(html, /<ol id="dock"><li>Test Guide 1<\/li><\/ol>/);
});

test('/reviews feed: lib/dock-talk.ts keeps the patch 45 source parts (every published review, not an empty feed)', () => {
  const lib = read('lib/dock-talk.ts');
  assert.match(lib, /export const DOCK_SOURCE_PART_BYTES = 120_000;/);
  assert.match(lib, /export function partitionSources\(/);
  assert.match(lib, /sourceParts: partitionSources\(profiles\.keys\(\)\)/);
  assert.match(lib, /sourceParts\.map\(sources => client\.rpc\('rmg_dock_talk_reviews_v1'/);
  // The parts themselves: every key once, each part's jsonb text under the limit.
  const code = ts.transpileModule(lib, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}, fileName: 'lib/dock-talk.ts'}).outputText;
  const exported = {};
  new Function('exports', 'require', 'process', code)(exported, () => ({}), {env: {}});
  const {partitionSources} = exported;
  const keys = Array.from({length: 9000}, (_, i) => `US.state-${i}.some-long-guide-name-${i}`);
  const parts = partitionSources(keys);
  assert.ok(parts.length > 1);
  assert.deepEqual(parts.flatMap(part => Object.keys(part)), keys);
  for (const part of parts) {
    const text = '{' + Object.keys(part).map(key => JSON.stringify(key) + ': true').join(', ') + '}';
    assert.ok(Buffer.byteLength(text) <= 120_000, String(Buffer.byteLength(text)));
  }
});

// ---- layout (patch 45, unchanged by 48) ---------------------------------------------------------------------------------------

test('mobile home: the phone and tablet rules are the release 36 rules plus only the patch 46 trust line (the two links under the box are gone)', () => {
  const css = read('app/home.module.css').split('/* Homepage concierge */', 1)[0];
  const marker = '\n\n/* Patch 45: desktop only (>= 1024 px).';
  assert.ok(css.includes(marker));
  const before = css.slice(0, css.indexOf(marker) + 1);
  assert.equal(createHash('sha256').update(before).digest('hex'), 'e9f56ba95e892f2016d9643c055395e664b6feedea5a5c815e895aac7f4ec54d');
  // Patch 46 changed exactly these lines; putting the release 36 lines back gives the release 36 bytes.
  const trust = '/* Patch 46: the trust line under the box (it replaces the two small links; the footer no longer carries "Independent by design"). */\n' +
    '.trust { max-width: 720px; margin: 12px 0 0; font-size: .82rem; line-height: 1.45; color: var(--ink-2); }\n';
  assert.ok(before.includes(trust));
  const release36 = before.replace(trust, '.links { display: flex; flex-wrap: wrap; gap: 0 22px; margin: 10px 0 0; font-size: .9rem; }\n' +
    '.links a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 600; color: var(--accent); }\n')
    .replace('.search button:focus-visible { outline', '.search button:focus-visible, .links a:focus-visible { outline');
  assert.equal(createHash('sha256').update(release36).digest('hex'), '7b9297be8b068985d9df651aee7fc1f53244b0ece30e1fa690dac47789aeed25');
  // Everything after the marker is inside one min-width: 1024px block.
  const after = css.slice(css.indexOf(marker) + marker.length);
  const body = after.slice(after.indexOf('*/') + 2).trim();
  assert.match(body, /^@media \(min-width: 1024px\) \{[\s\S]*\}$/);
  assert.equal((body.match(/@media/g) ?? []).length, 1);
  // The hero in theme.css and the hero markup are not changed.
  assert.match(read('app/theme.css'), /\.hero \{ position: relative; isolation: isolate; overflow: hidden; border-radius: 14px; margin: 8px 0 0;/);
});

test('desktop layout rules: aligned with the header, no empty band, a sized hero, larger headline and search', () => {
  const css = read('app/home.module.css');
  const desktop = css.slice(css.indexOf('@media (min-width: 1024px)'));
  assert.match(desktop, /\.main \{ max-width: 1128px; min-height: 0;/, '1080 px of content like the header, and no 72vh floor');
  assert.match(desktop, /\.hero \{ display: flex; flex-direction: column; justify-content: center; min-height: clamp\(400px, 46vh, 460px\);/);
  assert.match(desktop, /\.main h1 \{ font-size: clamp\(3\.65rem, 4\.4vw, 4\.5rem\);/);
  assert.match(desktop, /\.search \{ max-width: 680px;/);
  assert.match(desktop, /\.search input \{ min-height: 60px; \}/);
  assert.doesNotMatch(css, /background-attachment|position: fixed|parallax|@import|url\(|\.dock/, 'no parallax, fixed backgrounds, new fonts or Dock Talk rules');
});
