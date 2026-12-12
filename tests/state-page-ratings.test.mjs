// Patch 25b: star ratings on the cards of the 48 national state pages. The page adds one client component (StateCardRatings) when reviews
// are on; it reads each card's published summary through the search cards' own batch (fetchPublicGuideRatings, at most 30 cards a request).
// Run from the application root: node --test tests/state-page-ratings.test.mjs   (needs `typescript`, `react`, `react-dom`)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {collect, expandingRuntime, loadGraph} from './helpers/ts-load.mjs';

const read = path => readFileSync(path, 'utf8');
const require = createRequire(`${process.cwd()}/`);
const ratings = loadGraph('lib/state-page-ratings.ts');
const share = loadGraph('lib/canonical-share.ts');
const markets = JSON.parse(JSON.stringify(share.LIVE_MARKETS));
const ratingsStub = {__esModule: true, default: props => ({type: 'StateCardRatings', props})};
const tree = (slug, env = {}) => collect(loadGraph(`app/${slug}/page.tsx`, {externals: {'react/jsx-runtime': expandingRuntime, '@/components/StateCardRatings': ratingsStub}, env}).default());
const ticks = () => new Promise(resolve => setTimeout(resolve, 5));

test('a card\'s rating id is its national card id, read from its own profile link; a held card (no link) has none', () => {
  assert.equal(ratings.cardRatingId('texas', '/texas/tx-reel-time-charters'), 'tx-reel-time-charters');
  assert.equal(ratings.cardRatingId('new-york', '/new-york/ny-blue-fin'), 'ny-blue-fin');
  for (const href of [null, undefined, '', '/texas', '/texas/', '/alaska/ak-one', '/texas/tx-a/b', '/texas/TX-A', '/texas/tx-a?x=1', 'https://example.com/texas/tx-a', '/texas/' + 'a'.repeat(101)]) {
    assert.equal(ratings.cardRatingId('texas', href), null, String(href));
  }
});

test('ids asked for in the same moment share requests of at most 30; an id is read once; a failed read reports no summary', async () => {
  const calls = [], results = new Map();
  const summary = {count: 3, averageQuality: 4.7};
  const batcher = ratings.createRatingBatcher(async ids => {
    calls.push(ids);
    if (ids.includes('fail-0')) throw new Error('Ratings unavailable');
    return new Map(ids.filter(id => id.startsWith('rated')).map(id => [id, summary]));
  }, (id, value) => results.set(id, value));
  const ids = Array.from({length: 65}, (_, at) => (at % 2 ? 'rated-' : 'zero-') + at);
  for (const id of ids) batcher.request([id]);
  batcher.request(ids.slice(0, 10));
  assert.equal(calls.length, 0, 'nothing is read until the moment ends');
  await ticks();
  assert.deepEqual(calls.map(chunk => chunk.length), [30, 30, 5]);
  assert.deepEqual(calls.flat(), ids, 'every id once, in order');
  assert.equal(results.size, 65);
  assert.deepEqual(results.get('rated-1'), summary);
  assert.equal(results.get('zero-0'), undefined);

  batcher.request(['rated-1', 'zero-2']);
  await ticks();
  assert.equal(calls.length, 3, 'an id already read is not read again');

  batcher.request(['fail-0', 'rated-x']);
  await ticks();
  assert.deepEqual(calls[3], ['fail-0', 'rated-x']);
  assert.ok(results.has('fail-0') && results.get('fail-0') === undefined && results.get('rated-x') === undefined, 'a failed read ends loading with no summary');

  batcher.refresh(['rated-1', 'never-asked', 'rated-1']);
  await ticks();
  assert.deepEqual(calls[4], ['rated-1'], 'a moderation change reads the cards already shown again, and only those');
});

test('the batch is the search cards\' own request: US identities, the public_review_summaries operation, at most 30 guides', async () => {
  const client = loadGraph('lib/public-guide-ratings.ts');
  const bodies = [];
  const request = async (_url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    return new Response(JSON.stringify({items: body.guides.map((guide, at) => at === 0 ? {...guide, count: 2, averageQuality: 4.5} : {...guide, count: 0, averageQuality: null})}), {status: 200});
  };
  const batcher = ratings.createRatingBatcher(async ids => {
    const summaries = await client.fetchPublicGuideRatings(ids.map(sourceId => ({jurisdiction: 'US', sourceId})), new AbortController().signal, request);
    return new Map(ids.flatMap(id => { const value = summaries.get(client.guideRatingKey({jurisdiction: 'US', sourceId: id})); return value ? [[id, value]] : []; }));
  }, (id, value) => seen.set(id, value));
  const seen = new Map();
  batcher.request(Array.from({length: 31}, (_, at) => `tx-card-${at}`));
  await ticks();
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every(body => body.operation === 'public_review_summaries' && body.guides.length <= 30 && body.guides.every(guide => guide.jurisdiction === 'US')));
  assert.deepEqual(seen.get('tx-card-0'), {count: 2, averageQuality: 4.5});
  assert.deepEqual(seen.get('tx-card-1'), {count: 0, averageQuality: null}, 'zero reviews is a summary: the tile says "No reviews yet"');
  // The component wires exactly this: same client, US identities, the shared tile, the broadcast of moderation changes.
  const component = read('components/StateCardRatings.tsx');
  assert.match(component, /^'use client';/);
  assert.match(component, /fetchPublicGuideRatings\(ids\.map\(sourceId => \(\{jurisdiction: 'US' as const, sourceId\}\)\), controller\.signal\)/);
  assert.match(component, /<GuideSearchRating summary=\{tile\.summary\} loading=\{tile\.loading\} \/>/);
  assert.match(component, /subscribeToGuideRatingChanges/);
  assert.match(component, /new IntersectionObserver/);
});

test('reviews off: no rating component; reviews on: one per page (not one per card), for the page\'s own slug, and the cards are unchanged', () => {
  for (const {slug} of markets) {
    const off = tree(slug);
    assert.equal(off.filter(node => node.type === 'StateCardRatings').length, 0, slug);
    const on = tree(slug, {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true'});
    const mounted = on.filter(node => node.type === 'StateCardRatings');
    assert.equal(mounted.length, 1, slug);
    assert.deepEqual(mounted[0].props, {slug}, slug);
    assert.equal(on.filter(node => node.type === 'article').length, off.filter(node => node.type === 'article').length, slug);
    assert.equal(on.length, off.length + 1, `${slug}: nothing else is added`);
  }
  assert.equal(tree('texas', {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'false'}).filter(node => node.type === 'StateCardRatings').length, 0);
});

test('the component writes no markup on the server (the tiles are added in the browser), and only cards with a profile link get one', () => {
  const React = require('react'); const server = require('react-dom/server');
  const mod = loadGraph('components/StateCardRatings.tsx', {externals: {react: React, 'react-dom': require('react-dom'), 'react/jsx-runtime': require('react/jsx-runtime')}});
  assert.equal(server.renderToStaticMarkup(React.createElement(mod.default, {slug: 'texas'})), '');
  // The cards are found by the profile link StatePage writes in each card heading; a held card's heading is plain text.
  assert.ok(read('components/StatePage.tsx').includes('<h3 id={`${listing.id}-heading`}>{held.has(listing.id) ? listing.name : <a href={`/${slug}/${listing.id}`}>{listing.name}</a>}</h3>'));
  assert.match(read('components/StateCardRatings.tsx'), /'main article\.directory-panel > h3 > a\[href\]'/);
  assert.match(read('app/theme.css'), /article\.directory-panel \.state-card-rating \{ float: right;/);
});
