// Patch 13 (cleanup). Run from the repository root:  node --test tests/public-cleanup.test.mjs
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
const evaluate = source => {
  const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020}}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, require: key => { throw new Error('unexpected dependency: ' + key); }});
  return JSON.parse(JSON.stringify(exports));
};
const slugs = readdirSync('app').filter(slug => existsSync(`app/${slug}/catalog.ts`) && existsSync(`app/${slug}/page.tsx`)).sort();
const walk = dir => readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]);

test('Billing: the Stripe portal login is not in the shared footer or on any public page, and is on /for-guides only', () => {
  const layout = read('app/layout.tsx');
  assert.doesNotMatch(layout, /Billing|portalLoginUrl|billing\.stripe|guide-premium/);
  assert.match(layout, /href="\/privacy"/); assert.match(layout, /href="\/terms"/);              // the rest of the footer is intact
  assert.match(layout, /FOOTER_STATE_LINKS/); assert.match(layout, /aria-label="Browse states"/); // patch 10's footer is intact
  assert.match(layout, /robots: \{ index: false, follow: false \}/);                               // the layout default is untouched
  const using = walk('app').concat(walk('components')).filter(f => /\.(tsx?|mjs)$/.test(f) && /portalLoginUrl/.test(read(f)));
  assert.deepEqual(using, ['app/for-guides/page.tsx']);
  const forGuides = read('app/for-guides/page.tsx');
  assert.match(forGuides, /portalLoginUrl\(process\.env, premiumPilotEnabled\(\)\)/);
  assert.equal(forGuides.match(/Manage your billing/g).length, 1);
  assert.match(forGuides, /\{billingLogin && <p className="captain-billing">/);                  // only when the portal is configured
});

test('Menu: the Oregon/Washington species menu offers Crabbing and hides Dungeness crab while Crabbing is offered; search is unchanged', () => {
  const query = read('lib/directory-query.ts');
  assert.match(query, /const foldedSpeciesChoices = new Map\(\[\['Dungeness crab','Crabbing'\]\]\)/);
  assert.match(query, /!common\.has\(choice\)&&!folded\.includes\(choice\)/);
  assert.match(query, /\['Crabbing',\['Dungeness crab'\]\]/);                                      // Crabbing still matches Dungeness crab
});

test('Share tags: every state page and /states carries og:url (its canonical URL), og:type website and the site image', () => {
  assert.equal(slugs.length, 48);
  for (const slug of [...slugs, 'states']) {
    const source = read(`app/${slug}/page.tsx`);
    const block = /^export const metadata: Metadata = \{\n[\s\S]*?^\};$/m.exec(source);
    assert.ok(block, slug);
    const {metadata} = evaluate(block[0].replace('export const metadata: Metadata =', 'export const metadata ='));
    assert.equal(metadata.alternates.canonical, '/' + slug, slug);
    const og = metadata.openGraph;
    assert.ok(og, slug + ' has no openGraph');
    assert.equal(og.type, 'website', slug);
    assert.equal(og.url, metadata.alternates.canonical, slug);        // relative: resolved against metadataBase (the production origin)
    assert.equal(og.title, metadata.title, slug);
    assert.equal(og.description, metadata.description, slug);
    assert.equal(og.siteName, 'Rate Your Guide', slug);
    assert.deepEqual(og.images, [{url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory'}], slug);
    assert.equal(metadata.robots.index, true, slug);                   // indexing is unchanged
  }
});

test('Home on a phone: the state picker hides while a directory field has focus (<= 680 px) and a focused field keeps a scroll margin', () => {
  const css = read('app/globals.css');
  const block = /\/\* Home on a phone \(patch 13\)[\s\S]*?\n\}\n/.exec(css)?.[0];
  assert.ok(block, 'patch 13 CSS block');
  assert.match(block, /@media \(max-width: 680px\)/);
  assert.match(block, /main:has\(\.directory-panel :is\(input, select, textarea\):focus\) \.state-picker \{ display: none; \}/);
  assert.match(block, /scroll-margin-block: 16px 24px/);
  assert.ok(css.indexOf(block) > css.indexOf('state-picker > ul li:nth-child(n+3)'), 'after the one-row picker rule of patch 12');
  // the markup the rule relies on: the picker is a .state-picker inside main, the search panel carries .directory-panel
  assert.doesNotMatch(read('app/page.tsx'), /state-picker/, 'patch 14 removed the picker from the home page; the rule is kept for other pages');
  assert.match(read('components/UnifiedSearch.tsx'), /'directory-panel '/);
});
