// Patch 50: the state hero's card surface as one reusable class. `.surface-glow` (hero and pitch surfaces) and `.surface-glow-subtle`
// (review and result cards) are defined once, in app/theme.css, from CSS variables that hold the state hero's exact original values.
// Run from the application root: node --test tests/surface-glow.test.mjs
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const theme = read('app/theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
function files(dir, ext, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, ext, out); else if (ext.some(e => path.endsWith(e))) out.push(path);
  }
  return out;
}
const rootBlock = theme.slice(theme.indexOf(':root {'), theme.indexOf('}', theme.indexOf(':root {')));
const variable = name => {
  const m = rootBlock.match(new RegExp(`${name}:\\s*([^;]+);`));
  assert.ok(m, `${name} is defined on :root`);
  return m[1].replace(/\s+/g, ' ').trim();
};

// The state hero before patch 50 (patch 18, app/theme.css): border: 1px solid var(--line); border-radius: 14px; no box-shadow;
// background: linear-gradient(135deg, var(--s1) 0%, var(--s2) 100%); and a ::before layer with
// radial-gradient(60% 120% at 100% 0%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 70%).
const ORIGINAL = {
  '--gradient-card': 'radial-gradient(60% 120% at 100% 0%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 70%), linear-gradient(135deg, var(--s1) 0%, var(--s2) 100%)',
  '--surface-glow-border': 'var(--line)',
  '--surface-glow-radius': '14px',
  '--surface-glow-shadow': 'none',
};
const SUBTLE = 'radial-gradient(60% 120% at 100% 0%, color-mix(in srgb, var(--accent) 9%, transparent), transparent 70%), linear-gradient(135deg, var(--s1) 0%, color-mix(in srgb, var(--s2) 50%, var(--s1)) 100%)';

test('surface-glow: the variables hold the state hero\'s exact original values; the subtle gradient halves the same colours', () => {
  for (const [name, value] of Object.entries(ORIGINAL)) assert.equal(variable(name), value, name);
  assert.equal(variable('--gradient-card-subtle'), SUBTLE);
  for (const name of [...Object.keys(ORIGINAL), '--gradient-card-subtle']) {
    assert.doesNotMatch(variable(name), /#|\b(rgba?|hsla?|oklch|lab|lch)\(|\bwhite\b|\bblack\b/i, `${name} uses palette tokens only (no new colour)`);
  }
});

test('surface-glow: each class is defined once, in theme.css only, from the variables, and sets no size', () => {
  const rule = name => {
    const all = [...theme.matchAll(new RegExp(`(^|\\n)([^{}\\n]*\\.${name}(?![\\w-])[^{}]*)\\{([^}]*)\\}`, 'g'))];
    const own = all.filter(m => m[2].trim() === `:root .${name}`);
    assert.equal(own.length, 1, `.${name} is defined exactly once`);
    return own[0][3];
  };
  const main = rule('surface-glow'), subtle = rule('surface-glow-subtle');
  assert.match(main, /background:\s*var\(--gradient-card\)/);
  assert.match(subtle, /background:\s*var\(--gradient-card-subtle\)/);
  for (const body of [main, subtle]) {
    assert.match(body, /border-color:\s*var\(--surface-glow-border\)/);
    assert.match(body, /border-radius:\s*var\(--surface-glow-radius\)/);
    assert.match(body, /box-shadow:\s*var\(--surface-glow-shadow\)/);
    assert.doesNotMatch(body, /\b(padding|margin|width|height|border-width|border:|border-style|display|position)\b/, 'the class never changes box size');
  }
  for (const file of files('app', ['.css']).concat(files('components', ['.css']))) {
    if (file.endsWith('theme.css')) continue;
    assert.doesNotMatch(read(file), /\.surface-glow/, `${file} does not redefine the surface`);
  }
  // The state hero takes its surface from the class: no gradient or glow layer of its own any more.
  const hero = theme.match(/\n\.state-hero \{([^}]*)\}/)[1];
  assert.doesNotMatch(hero, /gradient|border-radius|var\(--line\)/);
  assert.doesNotMatch(theme, /\.state-hero::before/);
  assert.equal((theme.match(/radial-gradient\(60% 120% at 100% 0%/g) || []).length, 2, 'the glow is written only in the two variables');
});

const glowIn = (file, cls) => new RegExp(`className=[^>]*\\b${cls}(?![\\w-])`).test(read(file));
test('surface-glow: applied to the state hero, every profile header, the claim pitch and Guide Finder', () => {
  for (const file of ['components/StateParts.tsx', 'app/guides/[slug]/page.tsx', 'app/washington/[id]/page.tsx', 'lib/national-profiles/render.tsx',
    'components/launch/ClaimProfile.tsx', 'app/for-guides/page.tsx', 'components/GuideFinder.tsx']) {
    assert.ok(glowIn(file, 'surface-glow'), `${file} uses .surface-glow`);
  }
  assert.match(read('components/StateParts.tsx'), /className="state-hero surface-glow"/);
  assert.match(read('app/for-guides/page.tsx'), /className="captain-entry-premium surface-glow"/);
  assert.match(read('components/GuideFinder.tsx'), /className=\{`\$\{styles\.panel\} surface-glow`\}/);
});

test('surface-glow-subtle: applied to review cards and guide result cards', () => {
  for (const file of ['components/launch/PublishedReviews.tsx', 'components/DockReviews.tsx', 'components/ScopedSearchView.tsx', 'components/StatePage.tsx',
    'components/RegistryGuideCard.tsx', 'components/UnifiedSearch.tsx', 'components/WashingtonSearch.tsx']) {
    assert.ok(glowIn(file, 'surface-glow-subtle'), `${file} uses .surface-glow-subtle`);
  }
  assert.equal((read('components/UnifiedSearch.tsx').match(/className="guide-result surface-glow-subtle"/g) || []).length, 2, 'guide and community listing rows');
});

test('surface-glow: never on navigation, inputs, buttons or chips', () => {
  const FLAT_TAGS = /^(nav|input|button|select|textarea|label|summary|form|header|footer)$/;
  const FLAT_CLASSES = /\b(chip|chips|popular|listing-chip|state-tag|button|site-navigation|crumbs|state-search|scoped-form|market-filter)\b/;
  for (const file of files('app', ['.tsx']).concat(files('components', ['.tsx']), files('lib', ['.tsx']))) {
    for (const m of read(file).matchAll(/<([A-Za-z][\w.]*)\b([^<>]*?\bsurface-glow[^<>]*?)>/g)) {
      assert.doesNotMatch(m[1], FLAT_TAGS, `${file}: <${m[1]}> must stay flat`);
      const cls = (m[2].match(/className=(\{`[^`]*`\}|"[^"]*"|\{[^}]*\})/) || [, ''])[1];
      assert.doesNotMatch(cls, FLAT_CLASSES, `${file}: ${cls} must stay flat`);
    }
  }
  for (const m of theme.matchAll(/([^{}\n]*\.surface-glow[^{}]*)\{/g)) {
    assert.doesNotMatch(m[1], /\b(nav|input|button|select|textarea)\b|chip|popular|site-navigation/, `theme selector ${m[1].trim()} stays off flat controls`);
  }
});

// WCAG AA: every text colour used on a glow surface, against the lightest point the gradient reaches (the end of the linear
// gradient with the full glow on top; a bound on the real lightest pixel) and against every other point (linear position x glow alpha).
const hex = name => { const m = rootBlock.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)); assert.ok(m, name); return [1, 3, 5].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255); };
const lum = c => { const [r, g, b] = c.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
export function glowPoints(linear, glow) {
  const [s1, s2, accent] = [hex('--s1'), hex('--s2'), hex('--accent')];
  const end = mix(s1, s2, linear), out = [];
  for (let i = 0; i <= 50; i++) for (let j = 0; j <= 18; j++) out.push(mix(mix(s1, end, i / 50), accent, glow * j / 18));
  return {points: out, lightest: mix(end, accent, glow)};
}
test('surface-glow: text on both gradients meets WCAG AA 4.5:1 at the lightest point and everywhere else', () => {
  const linear = Number(SUBTLE.match(/var\(--s2\) (\d+)%/)[1]) / 100, glowSubtle = Number(SUBTLE.match(/accent\) (\d+)%/)[1]) / 100;
  const glowMain = Number(ORIGINAL['--gradient-card'].match(/accent\) (\d+)%/)[1]) / 100;
  // Text on these surfaces uses --ink, --ink-2 and --accent (--danger is only an admin text colour and a Guide Finder border here).
  // Guide Finder dims some labels with opacity (GuideFinder.module.css); the lowest one used on the panel itself is checked too.
  const texts = [['--ink', 1], ['--ink-2', 1], ['--accent', 1], ['--ink', 0.75]];
  for (const [surface, l, g] of [['surface-glow', 1, glowMain], ['surface-glow-subtle', linear, glowSubtle]]) {
    const {points, lightest} = glowPoints(l, g);
    for (const [token, alpha] of texts) {
      const fg = bg => mix(bg, hex(token), alpha);
      const atLightest = contrast(fg(lightest), lightest);
      assert.ok(atLightest >= 4.5, `${token}${alpha < 1 ? ' at ' + alpha : ''} on ${surface} lightest point: ${atLightest.toFixed(2)}:1`);
      for (const p of points) assert.ok(contrast(fg(p), p) >= 4.5, `${token} on ${surface}`);
    }
  }
  const finder = read('components/GuideFinder.module.css');
  const dimmed = [...finder.matchAll(/^\.(examplesLabel|askedLabel|chipsLabel|footnote|note)\b[^{]*\{([^}]*)\}/gm)]
    .map(m => Number((m[2].match(/opacity:\s*([\d.]+)/) || [, '1'])[1]));
  assert.ok(dimmed.length >= 4 && dimmed.every(o => o >= 0.75), `Guide Finder panel labels stay at 0.75 opacity or more (${dimmed})`);
});
