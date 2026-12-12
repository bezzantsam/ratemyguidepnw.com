import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function component(path, dependencies, env = {}) {
  const source = ts.transpileModule(readFileSync(path, 'utf8'), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  }}).outputText;
  const exports = {};
  vm.runInNewContext(source, {exports, process: {env}, require: key => dependencies[key] ?? require(key)});
  return exports.default;
}

const styles = {default: {}};
const link = {default: ({href, children}) =>
  React.createElement('a', {href: typeof href === 'string' ? href : href.pathname + '?' + new URLSearchParams(href.query)}, children)};
const DockReviews = component('components/DockReviews.tsx', {'next/link': link, './DockReviews.module.css': styles});
const reviews = [
  {id:'x',reviewPath:'/guides/og-123#review-x',guideName:'First Guide',score:3,body:null,jurisdiction:'OR',
    publishedAt:'2026-05-02T02:00:00Z',relationshipDisclosure:null,reviewer:'Private reviewer'},
  {id:'y',reviewPath:'/washington/wa-123#review-y',guideName:'Second Guide',score:5,body:'We saw <whales>.',
    jurisdiction:'WA',publishedAt:'2026-05-02T01:00:00Z',relationshipDisclosure:'financial',premium:true},
];
const render = (list, preview) => renderToStaticMarkup(React.createElement(DockReviews, {reviews:list, preview}));

test('the preview keeps order, stars-only ratings, precise links and one visible review link per entry', () => {
  const html = render(reviews, true);
  assert.ok(html.indexOf('First Guide') < html.indexOf('Second Guide'));
  for (const row of reviews) {
    assert.ok(html.includes('href="' + row.reviewPath + '"'));
    assert.ok(html.includes('aria-label="' + row.score + ' out of 5 stars"'));
  }
  assert.match(html, /We saw &lt;whales&gt;\./);
  assert.equal((html.match(/View review/g) ?? []).length, reviews.length);
  assert.equal((html.match(/<q[ >]/g) ?? []).length, 1);
  assert.match(html, /<q>We saw &lt;whales&gt;\.<\/q>/);
  assert.doesNotMatch(html, /private reviewer|premium|no comment|no write-up|<time|relationship|financial/i);
  const full = render(reviews, false);
  assert.doesNotMatch(full, /relationship|financial/i);
  assert.match(full, /Oregon · <time/);
  assert.match(full, /Washington · <time/);
  assert.match(full, /May 1, 2026/);
});

async function directory(result, after) {
  const calls = [];
  const page = component('app/reviews/page.tsx', {
    '@/lib/canonical-share':{publicPageMetadata:(path,title,description)=>{
      assert.equal(path,'/reviews');
      assert.equal(title,'Oregon and Washington fishing guide reviews | Rate Your Guide');
      assert.match(description,/angler ratings and trip reviews.*Oregon and Washington/);
      assert.match(description,/Dock Talk/);
      return {};
    }},
    'next/link': link, '@/components/DockReviews': {default: DockReviews}, '@/components/DockReviews.module.css': styles,
    '@/lib/dock-talk': {getPublishedDockReviews: (...args) => {calls.push(args); return result;}},
  }, {RMG_LAUNCH_ENABLED:'true'});
  const html = renderToStaticMarkup(await page({searchParams: Promise.resolve({after})}));
  assert.deepEqual(calls, [[20, after, true]]);
  return html;
}

test('browsing older reviews keeps pagination explicit and empty and unavailable states distinct', async () => {
  const first = await directory({reviews, nextCursor:'next-page', status:'ready', total:15});
  assert.match(first,/<h1>Oregon and Washington fishing guide reviews<\/h1>/);
  assert.match(first,/>Dock Talk<\/p>/);
  assert.match(first,/15 published angler reviews/);
  assert.match(first, /href="\/reviews\?after=next-page">Older reviews/);
  const last = await directory({reviews, nextCursor:null, status:'ready', total:15}, 'next-page');
  assert.match(last, /href="\/reviews">Latest reviews/);
  assert.doesNotMatch(last, /Older reviews/);
  const empty = await directory({reviews:[], nextCursor:null, status:'ready', total:0});
  assert.match(empty,/0 published angler reviews/);
  assert.match(empty, /No recent reviews to show/);
  assert.match(empty, /Browse guide listings/);
  const unavailable = await directory({reviews:[], nextCursor:null, status:'unavailable', total:null});
  assert.match(unavailable, /temporarily unavailable/);
  assert.doesNotMatch(unavailable,/0 published angler reviews/);
  assert.doesNotMatch(unavailable, /No recent reviews to show/);
});
