// Patch 16: moves every literal colour in the site's CSS to the custom properties defined in app/theme.css.
//   node scripts/theme-convert.mjs [root]      idempotent: a colour that is already var(--x) is left alone.
// The mapping is by role (the CSS property) and by lightness, so a light card with dark text and a dark card with light text
// both end up as "surface + ink", which each theme then defines once. GuideFinder.module.css has its own scoped palette
// (Guide Finder is off) and is skipped.
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] ?? '.';
const SKIP = [/GuideFinder\.module\.css$/, /theme\.css$/];
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '.next') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.css') && !SKIP.some((re) => re.test(p))) files.push(p);
  }
})(path.join(root, 'app')); 
(function walk(dir) { if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.css') && !SKIP.some((re) => re.test(p))) files.push(p);
  }
})(path.join(root, 'components'));

function parse(color) {
  const c = color.toLowerCase();
  if (c === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (c === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  let h = c.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
}
function hsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let H = 0, S = 0;
  if (d) { S = d / (1 - Math.abs(2 * l - 1)); H = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; H = Math.round(H * 60); if (H < 0) H += 360; }
  return { h: H, s: S, l };
}
const isGold = ({ h, s, l }) => h >= 25 && h <= 62 && s >= 0.35 && l >= 0.5;
const isRed = ({ h, s }) => (h <= 20 || h >= 340) && s >= 0.3;

function mapColor(kind, colorText, ctx) {
  const rgb = parse(colorText); const c = hsl(rgb);
  let v;
  if (kind === 'bg') {
    if (isRed(c)) v = '--danger-bg';
    else if (isGold(c)) v = c.l > 0.78 ? '--s3' : '--accent';
    else if (c.l >= 0.6) v = ctx.field ? '--field' : c.l >= 0.95 ? '--s1' : c.l >= 0.88 ? '--s2' : '--s3';
    else if (c.l > 0.36) v = '--accent';
    else v = ctx.field && c.l > 0.14 ? '--field' : c.l < 0.115 ? '--bg' : c.l < 0.165 ? '--s1' : c.l < 0.215 ? '--s2' : '--s3';
  } else if (kind === 'text') {
    if (ctx.accentBg) v = '--on-accent';
    else if (isRed(c)) v = '--danger';
    else if (isGold(c)) v = '--accent';
    else if (c.l >= 0.88) v = '--ink';
    else if (c.l >= 0.6) v = '--ink-2';
    else v = c.l < 0.24 ? '--ink' : '--ink-2';
  } else if (kind === 'border') {
    if (isRed(c)) v = '--danger';
    else if (isGold(c)) v = '--accent';
    else v = c.l >= 0.86 || c.l < 0.3 ? '--line' : '--line-2';
  } else if (kind === 'focus') v = '--focus';
  else if (kind === 'accent') v = '--accent';
  const ref = `var(${v})`;
  return rgb.a < 1 && kind === 'bg' ? `color-mix(in srgb, ${ref} ${Math.round(rgb.a * 100)}%, transparent)` : ref;
}
const COLOR_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|\bwhite\b/g;

function convertDecls(selector, decls) {
  const field = /\b(input|select|textarea)\b/.test(selector);
  // first pass: does this rule fill with the accent (then its text colour is the on-accent colour)?
  let accentBg = false;
  decls.replace(/(^|;)\s*(background(?:-color)?)\s*:\s*([^;]*)/g, (_, _a, _p, value) => {
    const m = value.match(COLOR_RE); if (m && mapColor('bg', m[0], { field }) === 'var(--accent)') accentBg = true; return '';
  });
  return decls.replace(/(^|;)(\s*)([a-z-]+)(\s*:\s*)([^;]*)/g, (whole, sep, ws, prop, colon, value) => {
    if (prop.startsWith('--') || !COLOR_RE.test(value)) { COLOR_RE.lastIndex = 0; return whole; }
    COLOR_RE.lastIndex = 0;
    if (prop === 'box-shadow') return whole;
    let kind = null;
    if (/^background/.test(prop)) kind = 'bg';
    else if (['color', 'fill', 'stroke', 'caret-color', 'text-decoration-color'].includes(prop)) kind = 'text';
    else if (prop === 'outline' || prop === 'outline-color') kind = 'focus';
    else if (/^border|^column-rule/.test(prop)) kind = 'border';
    else if (prop === 'accent-color') kind = 'accent';
    if (!kind) return whole;
    return sep + ws + prop + colon + value.replace(COLOR_RE, (c) => mapColor(kind, c, { field, accentBg }));
  });
}

let total = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const out = src.replace(/([^{}]+)\{([^{}]*)\}/g, (all, selector, decls) => {
    const next = convertDecls(selector, decls);
    if (next !== decls) total++;
    return `${selector}{${next}}`;
  });
  if (out !== src) fs.writeFileSync(f, out);
}
console.log(`theme-convert: ${total} rules changed in ${files.length} files`);
