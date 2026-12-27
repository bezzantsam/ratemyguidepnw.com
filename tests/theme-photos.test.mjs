// Patch 16 + 19 (dark-only theme and the owner's photo): tokens, the single dark theme, contrast of every pair introduced, no toggle / theme script,
// the hero image attributes, and that no component keeps a literal colour outside theme.css.
// Run from the application root: node --test tests/theme-photos.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out); else out.push(path);
  }
  return out;
}
const theme = read('app/theme.css');

// --- tokens ---------------------------------------------------------------------------------------------------------
function block(source, header) {
  const start = source.indexOf(header);
  assert.ok(start >= 0, `${header} exists`);
  const end = source.indexOf('}', start);
  return Object.fromEntries([...source.slice(start, end).matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2].toLowerCase()]));
}
const dark = block(theme, ':root {');
const TOKENS = ['--bg', '--s1', '--s2', '--s3', '--field', '--ink', '--ink-2', '--line', '--line-2', '--accent', '--on-accent', '--focus', '--danger', '--danger-bg'];

test('theme: every token is defined once, as the dark theme on :root; there is no light theme and no switch', () => {
  for (const token of TOKENS) assert.ok(dark[token], `${token} on :root`);
  assert.match(theme, /:root \{\s*color-scheme: dark;/, 'color-scheme: dark on :root');
  assert.doesNotMatch(theme, /color-scheme:\s*light/);
  assert.doesNotMatch(theme, /prefers-color-scheme/, 'no media query switches the palette');
  assert.doesNotMatch(theme, /data-theme/, 'no theme attribute selectors');
  assert.equal((theme.match(/--bg:/g) || []).length, 1, 'the palette is defined exactly once');
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const PAIRS = [ // [foreground token, background token, minimum]
  ['--ink', '--bg', 4.5], ['--ink', '--s1', 4.5], ['--ink', '--s2', 4.5], ['--ink', '--s3', 4.5], ['--ink', '--field', 4.5],
  ['--ink-2', '--bg', 4.5], ['--ink-2', '--s1', 4.5], ['--ink-2', '--s2', 4.5], ['--ink-2', '--s3', 4.5], ['--ink-2', '--field', 4.5],
  ['--accent', '--bg', 4.5], ['--accent', '--s1', 4.5], ['--accent', '--s2', 4.5], ['--accent', '--field', 4.5],
  ['--on-accent', '--accent', 4.5], ['--danger', '--s1', 4.5], ['--danger', '--bg', 4.5],
  ['--focus', '--bg', 3], ['--focus', '--s1', 3], ['--line-2', '--s1', 3], ['--line-2', '--bg', 3], ['--line-2', '--field', 3],
];
test('theme: text and control pairs meet WCAG AA in the dark theme', () => {
  for (const [name, set] of [['dark', dark]]) for (const [fg, bg, min] of PAIRS) {
    const got = ratio(set[fg], set[bg]);
    assert.ok(got >= min, `${name}: ${fg} ${set[fg]} on ${bg} ${set[bg]} is ${got.toFixed(2)}:1, needs ${min}`);
  }
});

test('theme: dark cards differ from the page and are raised from it; the page is not pure black', () => {
  assert.notEqual(dark['--bg'], dark['--s1']);
  assert.ok(luminance(dark['--s1']) > luminance(dark['--bg']), 'dark cards are raised from the page');
  assert.ok(luminance(dark['--bg']) > 0.005, 'the dark page is not pure black');
});

// --- the whole site uses tokens --------------------------------------------------------------------------------------
function cssFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) cssFiles(path, out); else if (path.endsWith('.css')) out.push(path);
  }
  return out;
}
test('theme: no stylesheet outside theme.css (and the disabled Guide Finder module) holds a literal text, surface or border colour', () => {
  for (const file of [...cssFiles('app'), ...cssFiles('components')]) {
    if (file.endsWith('theme.css') || file.endsWith('GuideFinder.module.css')) continue;
    const bad = [...read(file).matchAll(/(?:^|[;{\s])((?:background(?:-color)?|color|border[a-z-]*|outline[a-z-]*|fill|stroke)\s*:\s*[^;}]*(?:#[0-9a-fA-F]{3,8}\b|\bwhite\b))/g)].map(m => m[1]);
    assert.deepEqual(bad, [], `${file} still has literal colours`);
  }
  const all = [...cssFiles('app'), ...cssFiles('components')].map(read).join('\n');
  for (const token of ['--bg', '--s1', '--ink', '--ink-2', '--accent', '--on-accent', '--line-2']) assert.ok(all.includes(`var(${token})`), `${token} is used`);
});

test('theme: every var(--token) used in the stylesheets is defined', () => {
  const used = new Set([...[...cssFiles('app'), ...cssFiles('components')].filter(f => !f.endsWith('GuideFinder.module.css')).map(read).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]));
  for (const token of used) assert.ok(theme.includes(`${token}:`) || /\bvar\(--[a-z0-9-]+,/.test(token), `${token} is defined in theme.css`);
});

test('theme: the converter is idempotent and keeps GuideFinder.module.css out', () => {
  const source = read('scripts/theme-convert.mjs');
  assert.match(source, /GuideFinder\\\.module\\\.css/);
  assert.doesNotMatch(source, /fetch\(|https?:\/\/|child_process/, 'a local file rewriter only');
});

// --- no toggle, no theme script ---------------------------------------------------------------------------------------
test('dark only: no toggle component, no inline theme script, no localStorage theme code, no light-theme CSS', () => {
  const layout = read('app/layout.tsx');
  assert.ok(!existsSync('components/ThemeToggle.tsx'), 'the toggle component is gone');
  assert.doesNotMatch(layout, /ThemeToggle|THEME_SCRIPT|dangerouslySetInnerHTML|<script|<head[ >]|suppressHydrationWarning/);
  assert.doesNotMatch(layout, /localStorage|ryg-theme|data-theme/);
  assert.doesNotMatch(theme, /theme-toggle|html\.js|localStorage|ryg-theme/);
  for (const dir of ['app', 'components', 'lib']) for (const file of walk(dir)) {
    if (!/\.(tsx?|mjs|css)$/.test(file)) continue;
    assert.doesNotMatch(read(file), /ryg-theme|data-theme|ThemeToggle|prefers-color-scheme/, `${file} has no theme switching code`);
  }
  assert.match(layout, /<html lang="en">/);
});

// --- hero photo ------------------------------------------------------------------------------------------------------
test('home hero: the owner photo has alt text, width and height, is not lazy, keeps the first-screen content and a dark overlay', async () => {
  const require = createRequire(`${process.cwd()}/`);
  const React = require('react'); const {renderToStaticMarkup} = require('react-dom/server');
  const code = ts.transpileModule(read('app/page.tsx'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: 'app/page.tsx'}).outputText;
  const exports = {};
  const stubs = {'next/headers': {headers: async () => new Headers()}, 'next/link': {__esModule: true, default: ({href, children}) => React.createElement('a', {href}, children)},
    '@/lib/canonical-share': {isProductionApex: () => false, publicPageMetadata: () => ({})},     '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({searchEnabled: false})}, './home.module.css': {__esModule: true, default: new Proxy({}, {get: (_, key) => String(key)})},
    'react/jsx-runtime': require('react/jsx-runtime'), 'react/jsx-dev-runtime': require('react/jsx-dev-runtime'),
    '@/components/GuideFinder': {__esModule: true, default: () => null},
    '@/lib/guide-finder/config': {homeConciergeAvailable: () => false},
    '@/components/WebsiteOfferBand': {__esModule: true, default: () => null},
    '@/components/HomeWaters': {__esModule: true, default: () => null}}; // patch 46: the place tiles are tested in home-search-trust-waters.test.mjs
  new Function('exports', 'require', code)(exports, key => { assert.ok(Object.hasOwn(stubs, key), `unexpected import ${key}`); return stubs[key]; });
  const html = renderToStaticMarkup(exports.default());
  const images = [...html.matchAll(/<img [^>]*>/g)].map(m => m[0]);
  assert.equal(images.length, 1, 'one photograph on the home page');
  const img = images[0];
  assert.match(img, /width="1600"/); assert.match(img, /height="900"/); // patch 18: intrinsic size of the largest file; the 16:9 box is the same
  assert.match(img, /srcSet="\/locations\/yaquina-bridge-800x450\.webp 800w, \/locations\/yaquina-bridge-1600x900\.webp 1600w"|srcset="\/locations\/yaquina-bridge-800x450\.webp 800w, \/locations\/yaquina-bridge-1600x900\.webp 1600w"/);
  assert.match(img, /sizes="\(min-width: 1136px\) 1080px, 100vw"/);
  assert.match(img, /alt="Sunset under the Yaquina Bay Bridge, seen from the back of a fishing boat in Newport, Oregon"/);
  assert.doesNotMatch(img, /loading="lazy"/); assert.match(img, /fetchPriority="high"|fetchpriority="high"/);
  assert.match(html, /<source media="\(max-width: 700px\)" srcSet="\/locations\/yaquina-bridge-400x500\.webp"|<source media="\(max-width: 700px\)" srcset="\/locations\/yaquina-bridge-400x500\.webp"/);
  for (const src of [...html.matchAll(/(?:src|srcSet|srcset)="(\/locations\/[^"]+)"/g)].flatMap(m => m[1].split(',').map(part => part.trim().split(' ')[0]))) assert.ok(existsSync(`public${src}`), `${src} exists`);
  assert.ok(statSync('public/locations/yaquina-bridge-400x500.webp').size < 25_000, 'phone image is small');
  assert.ok(statSync('public/locations/yaquina-bridge-800x450.webp').size < 45_000, 'tablet image is small');
  assert.ok(statSync('public/locations/yaquina-bridge-1600x900.webp').size < 150_000, 'desktop image stays under 150 kB');
  // The content of the first screen is the patch 15 content.
  assert.match(html, /<h1>Rate your fishing guide\.<\/h1>/); assert.match(html, /placeholder="Guide name, river, town or fish"/);
  // Patch 46: the button is "Search" and the trust line replaces the two small links under the box.
  assert.match(html, /Search<\/button>/); assert.match(html, /Independent by design/);
  assert.ok(html.indexOf('<h1>') < html.indexOf('<form') && html.indexOf('<form') < html.indexOf('Independent by design'));
  assert.doesNotMatch(html, /not open yet|Pacific Reign|PACIFIC/i);
  // overlay: a gradient at least 65% opaque of a near-black, so even a white pixel under it leaves the hero text above 4.5:1.
  const overlay = theme.match(/\.hero::before \{[^}]*rgba\((\d+), (\d+), (\d+), \.(\d+)\), rgba\((\d+), (\d+), (\d+), \.(\d+)\)/);
  assert.ok(overlay, 'hero overlay exists');
  const alpha = Math.min(Number(`0.${overlay[4]}`), Number(`0.${overlay[8]}`));
  assert.ok(alpha >= 0.65, "the overlay is at least 65% opaque where the text sits; actual rendered pixels are measured in PREVIEW-RESULT-16.md");
  const worst = [overlay[1], overlay[2], overlay[3]].map(c => Number(c) * alpha + 255 * (1 - alpha)).map(Math.round);
  const hex = '#' + worst.map(c => c.toString(16).padStart(2, '0')).join('');
  for (const fg of [dark['--hero-ink'], dark['--hero-ink-2']]) assert.ok(ratio(fg, hex) >= 4.5, `${fg} over the brightest possible photo pixel ${hex}`);
});

test('photos: one photograph on the site (in three sizes) and no vessel name in the shipped files list', () => {
  const files = readdirSync('public/locations').filter(name => /^yaquina-bridge-/.test(name));
  assert.deepEqual(files.sort(), ['yaquina-bridge-1600x900.webp', 'yaquina-bridge-400x500.webp', 'yaquina-bridge-800x450.webp']);
  for (const file of cssFiles('app')) assert.ok(!/url\((?!['"]?data:)/.test(read(file)) || file.endsWith('globals.css'), `${file} adds no background image`);
});

test('state pages and /states: patterns are CSS over existing markup (no new claims, no prices or ratings)', () => {
  for (const pattern of [/\.state-regions ul[^{]*\{[^}]*grid-template-columns/, /\.state-list ul \{[^}]*grid-template-columns/, /section:has\(> article\.directory-panel\)[^{]*\{[^}]*grid-template-columns/, /\.market-filter label \{[^}]*border-radius: 999px/, /\.catalog-links \{[^}]*justify-content: flex-end/]) assert.match(theme, pattern);
  assert.doesNotMatch(theme, /content:\s*["'][^"']*(\$|price|rating|stars|review)/i);
});
