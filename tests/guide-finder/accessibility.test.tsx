// Accessibility checks for the homepage concierge and the help panel that run in the ordinary offline suite.
// No screen reader and no browser is involved: the components are rendered to HTML and checked for the semantics a screen reader
// depends on (names, labels, id references, heading order, live regions, focus targets, no-JavaScript form), and the source is checked for
// the focus rules a static render cannot show. Real assistive-technology testing is a separate manual step (see the concierge REPORT.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import AskAnswer from '../../components/AskAnswer';
import GuideFinder from '../../components/GuideFinder';
import GuideFinderSiteFacts from '../../components/GuideFinderSiteFacts';
import { MemoryCounterStore } from '../../lib/guide-finder/rate-limit';
import { searchPage } from '../../lib/guide-finder/service';
import type { FinderResult } from '../../lib/guide-finder/types';

const tree = process.env.GF_TREE ?? '';
const source = (file: string): string => readFileSync(join(tree, file), 'utf8');
const headers = new Headers({ 'x-forwarded-for': '198.51.100.7' });
const ON = { GUIDE_FINDER_ENABLED: 'true' };

interface Tag { name: string; attrs: Record<string, string>; text: string }

/** A small tokenizer for the static HTML React emits: every start tag with its attributes and the text up to its end tag. */
function tags(html: string): Tag[] {
  const found: Tag[] = [];
  for (const match of html.matchAll(/<([a-z][a-z0-9]*)((?:\s+[a-zA-Z:-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    const attrs: Record<string, string> = {};
    for (const attr of (match[2] ?? '').matchAll(/([a-zA-Z:-]+)(?:="([^"]*)")?/g)) attrs[attr[1] as string] = attr[2] ?? '';
    const rest = html.slice((match.index ?? 0) + match[0].length);
    const end = new RegExp(`</${match[1]}>`).exec(rest);
    found.push({ name: match[1] as string, attrs, text: (end ? rest.slice(0, end.index) : '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() });
  }
  return found;
}

function audit(html: string, { under = 0 }: { under?: number } = {}): string[] {
  const problems: string[] = [];
  const all = tags(html);
  const ids = all.map((tag) => tag.attrs.id).filter((id): id is string => Boolean(id));
  for (const id of new Set(ids.filter((id, at) => ids.indexOf(id) !== at))) problems.push(`duplicate id ${id}`);
  const known = new Set(ids);
  for (const tag of all) {
    for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
      for (const ref of (tag.attrs[attr] ?? '').split(/\s+/).filter(Boolean)) if (!known.has(ref)) problems.push(`${tag.name} ${attr} -> missing ${ref}`);
    }
    if (tag.name === 'label' && tag.attrs.for && !known.has(tag.attrs.for)) problems.push(`label for -> missing ${tag.attrs.for}`);
    if (tag.attrs.tabindex !== undefined && Number(tag.attrs.tabindex) > 0) problems.push(`positive tabindex on ${tag.name}`);
    if (tag.name === 'a' && tag.attrs.href === undefined) problems.push('link without href');
    if ((tag.name === 'a' || tag.name === 'button') && !tag.text && !tag.attrs['aria-label']) problems.push(`${tag.name} with no accessible name`);
    if (tag.name === 'img' && tag.attrs.alt === undefined) problems.push('img without alt');
    if (tag.name === 'input' && !['hidden', 'submit'].includes(tag.attrs.type ?? 'text')) {
      const labelled = tag.attrs['aria-label'] || tag.attrs['aria-labelledby'] || all.some((other) => other.name === 'label' && other.attrs.for === tag.attrs.id);
      if (!labelled) problems.push(`input ${tag.attrs.name ?? ''} has no label`);
    }
    if (tag.name === 'button' && 'disabled' in tag.attrs) problems.push('disabled button (focus would be lost when it disables itself)');
  }
  // Headings never skip a level, starting from the level of the heading the page supplies above the component.
  let level = under;
  for (const tag of all.filter((entry) => /^h[1-6]$/.test(entry.name))) {
    const now = Number(tag.name[1]);
    if (now > level + 1) problems.push(`heading ${tag.name} "${tag.text}" follows level ${level}`);
    level = now;
  }
  return problems;
}

async function result(question: string): Promise<FinderResult> {
  const state = await searchPage(question, headers, () => ON, new MemoryCounterStore());
  assert.equal(state.status, 'ok');
  if (state.status !== 'ok') throw new Error('no result');
  return state.result;
}

test('homepage panel (under the page h1): labelled search form, no skipped heading level, one status region, a focus target', async () => {
  const initial = await result('walleye charter Devils Lake');
  assert.ok(initial.cards.length > 0, 'the fixture question returns cards');
  const html = renderToStaticMarkup(<GuideFinder headingLevel="none" initial={{
    ...initial,
    searchLink: { href: '/search?scope=north-dakota&species=walleye', label: 'See all walleye guides in North Dakota' },
    followups: [{ label: 'Northern pike (4)', question: 'northern pike guides in North Dakota', count: 4 }],
  }} />);
  assert.deepEqual(audit(html, { under: 1 }), []);
  assert.match(html, /<h2 class="cardName">/, 'card names are h2 directly under the home page h1');
  assert.doesNotMatch(html, /<h3/);
  assert.equal((html.match(/role="status"/g) ?? []).length, 1);
  assert.match(html, /<form[^>]*role="search"/);
  assert.match(html, /<label for="[^"]+" class="label">Where do you want to fish, and for what\?<\/label>/);
  assert.match(html, /<p id="gf-[^"]+-asked-0" class="asked" tabindex="-1"><span class="askedLabel">You asked<\/span> /, 'label and question are separated for a screen reader');
});

test('/guide-finder panel (own h2): card names are h3 under it', async () => {
  const initial = await result('walleye charter Devils Lake');
  const html = renderToStaticMarkup(<GuideFinder initial={initial} />);
  assert.deepEqual(audit(html, { under: 1 }), []);
  assert.match(html, /<h2 id="[^"]+" class="heading">Guide Finder<\/h2>/);
  assert.match(html, /<h3 class="cardName">/);
});

test('empty and error states are announced and keep a way forward without JavaScript', () => {
  const empty = renderToStaticMarkup(<GuideFinder headingLevel="none" />);
  assert.deepEqual(audit(empty, { under: 1 }), []);
  assert.match(empty, /role="status" aria-live="polite" aria-atomic="true"><\/p>/, 'the live region is in the DOM before the first answer');
  assert.match(empty, /action="\/guide-finder" method="get"/);
  assert.match(empty, /name="q"/);
  const failed = renderToStaticMarkup(<GuideFinder headingLevel="none" initialError="Guide Finder could not answer just now." />);
  assert.match(failed, /role="alert"/);
  assert.match(failed, /<a href="\/states">browse listings by state<\/a>/);
});

test('site-fact answers use the same heading level rule as cards', () => {
  const facts = [{ id: 'f1', title: 'Ratings', lines: ['A line.'], href: '/about', linkLabel: 'About ratings' }];
  const home = renderToStaticMarkup(<GuideFinderSiteFacts facts={facts as never} level="h2" />);
  assert.deepEqual(audit(home, { under: 1 }), []);
  assert.match(renderToStaticMarkup(<GuideFinderSiteFacts facts={facts as never} />), /<h3 /);
});

test('/search answer block: named section, heading, and the question is separated from its label', async () => {
  const initial = await result('walleye charter Devils Lake');
  const html = renderToStaticMarkup(<AskAnswer result={initial} assistant={false} path="/search" />);
  assert.deepEqual(audit(html, { under: 1 }), []);
  assert.match(html, /aria-labelledby="ask-answer-heading"/);
  assert.match(html, /<span class="askedLabel">You asked<\/span> /);
  // The gap is the one real space (so the accessible name reads "You asked ..."); the label adds no margin on top of it.
  const css = source('components/AskAnswer.module.css');
  assert.doesNotMatch(css.match(/\.askedLabel\s*\{[^}]*\}/)?.[0] ?? '', /margin/);
});

test('focus and live-region rules that a static render cannot show are present in the source', () => {
  const panel = source('components/GuideFinderHelpPanel.tsx');
  // Modal dialog: named, described, Escape closes, Tab wraps, focus starts in the field, focus never rests on a removed or disabled control.
  assert.match(panel, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\} aria-describedby=\{introId\}/);
  assert.match(panel, /event\.key === 'Escape'/);
  assert.match(panel, /input\.current\?\.focus\(\)/);
  assert.match(panel, /tabIndex=\{-1\}/);
  assert.match(panel, /dialog\.current\.focus\(\)/, 'focus returns to the dialog when a used suggestion chip is removed');
  assert.doesNotMatch(panel, /<button[^>]*\sdisabled=/);
  const launcher = source('components/GuideFinderLauncher.tsx');
  assert.match(launcher, /aria-haspopup="dialog" aria-expanded=\{open\}/);
  assert.match(launcher, /button\.current\?\.focus\(\)/, 'focus returns to the launcher on close');
  const finder = source('components/GuideFinder.tsx');
  assert.doesNotMatch(finder, /<button[^>]*\sdisabled=/);
  assert.match(finder, /'aria-busy'/);
  assert.match(finder, /\.focus\(\{ preventScroll: false \}\)/);
  // Motion: animation or transition is either wrapped in a no-preference rule or switched off by a reduce rule.
  for (const file of ['components/GuideFinder.module.css', 'components/GuideFinderLauncher.module.css', 'components/GuideFinderHelpPanel.module.css']) {
    const css = source(file);
    assert.match(css, /prefers-reduced-motion/, file);
    const reduce = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((match) => match[1]).join('\n');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '').replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g, '').replace(/@keyframes[\s\S]*?\n\}\n/g, '');
    if (/\banimation:/.test(outside)) assert.match(reduce, /animation: none/, `${file}: animation without a reduced-motion off switch`);
    if (/\btransition:/.test(outside)) assert.match(reduce, /transition: none/, `${file}: transition without a reduced-motion off switch`);
  }
});
