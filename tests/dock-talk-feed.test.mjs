import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as publicText from '../lib/public-review-text.mjs';
import * as waSource from '../lib/backend-launch/wa-review-source.mjs';

const require = createRequire(import.meta.url);
const env = {
  RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true',
  RMG_WA_CATALOG_REVIEWS_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anonymous-key',
};

// Run the typed server reader with its real directory, canonical links and
// supabase-js transport. Intercept fetch before it can leave this process.
function serverReader(settings, respond) {
  const modules = new Map();
  function load(path) {
    if (path.endsWith('.json')) return JSON.parse(readFileSync(path, 'utf8'));
    if (modules.has(path)) return modules.get(path);
    const exports = {};
    modules.set(path, exports);
    const code = ts.transpileModule(readFileSync(path,'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    vm.runInNewContext(code, {
      exports, Buffer, process: { env: settings }, URL, fetch: respond,
      require(name) {
        if (name === 'server-only') return {};
        if (name.endsWith('/wa-review-source.mjs')) return waSource;
        if (name==='./public-review-text.mjs') return publicText;
        if (!name.startsWith('.')) return require(name);
        // Patch 45: plain .mjs/.js helpers (lib/national-profiles/search.mjs since patch 23b) load as they are.
        return load(resolve(dirname(path), name + (/\.(json|m?js)$/.test(name) ? '' : '.ts')));
      },
    });
    return exports;
  }
  return load(resolve('lib/dock-talk.ts')).getPublishedDockReviews;
}

const uuid = n => 'd1000000-0000-0000-0000-' + String(n).padStart(12, '0');
const publication = '2026-01-01T00:00:00.123456+00:00';
const or = 'OG.0001225.F&F';
const row = (i, src) => ({ id: uuid(i), review_source: src, quality: 4, body: null,
  relationship_disclosure: null, published_at: publication });

// Patch 45: the RPC matches nothing when p_sources is over 131072 bytes of JSON text, and the directory (Oregon, Washington and every
// national card) is larger than that, so one page is one anonymous request per part of the sources. The mock answers like the RPC:
// only rows whose source is in that request's part.
const RPC_SOURCE_LIMIT = 131072;
const jsonbText = sources => '{' + Object.keys(sources).map(key => JSON.stringify(key) + ': true').join(', ') + '}';

test('one anonymous request per source part per page supplies active exact route versions, links, ordering and microsecond cursor', async () => {
  const requests = [];
  let wa;
  const read = serverReader(env, (input, init) => {
    assert.equal(new URL(input).pathname, '/rest/v1/rpc/rmg_dock_talk_reviews_v1');
    assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-anonymous-key');
    const args = JSON.parse(init.body);
    assert.ok(Buffer.byteLength(jsonbText(args.p_sources)) <= RPC_SOURCE_LIMIT, 'every part is within the RPC limit');
    wa ??= Object.keys(args.p_sources).find(source => source.startsWith('wa-021@catalog:'));
    requests.push(args);
    const all = args.p_before_id ? [row(1, or)] : [
      row(3, or), { ...row(2, wa), body: 'Actual review.', relationship_disclosure: 'financial' }, row(1, or)];
    const inPart = item => Boolean(item.review_source && args.p_sources[item.review_source]);
    const rows = all.filter(inPart);
    // The total counts every eligible review of the part, whatever the cursor (three in all).
    const total = [row(3, or), row(2, wa), row(1, or)].filter(inPart).length;
    return new Response(JSON.stringify({items:rows,total:args.p_include_total?total:null}), { headers: { 'Content-Type': 'application/json' } });
  });
  // The real directory needs more than one part, and each source is in exactly one.
  await read(1);
  const parts = requests.splice(0).map(args => Object.keys(args.p_sources));
  assert.ok(parts.length > 1, `${parts.length} parts`);
  const keys = parts.flat();
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes(or));
  assert.match(wa, /^wa-021@catalog:[a-f0-9]{64}$/);
  const first = await read(2);
  assert.equal(first.status, 'ready');
  assert.equal(first.reviews[0].reviewPath, '/guides/og-0001225-f-f#review-' + uuid(3));
  assert.equal(first.reviews[0].body, null);
  assert.equal(Object.hasOwn(first.reviews[0], 'relationshipDisclosure'), false);
  assert.equal(first.reviews[1].reviewPath, '/washington/wa-021#review-' + uuid(2));
  assert.equal(first.reviews[1].sourceId, 'wa-021');
  assert.equal(first.reviews[1].guideName, 'Charles Stahley');
  assert.equal(Object.hasOwn(first.reviews[1], 'relationshipDisclosure'), false);
  assert.equal(first.reviews[1].body, 'Actual review.');
  const next = await read(2, first.nextCursor, true);
  assert.equal(first.total,null);
  assert.equal(next.total,3);
  assert.equal(next.reviews[0].id, uuid(1));
  assert.equal(next.nextCursor, null);
  assert.equal(requests.length, 2 * parts.length);
  assert.ok(requests.slice(0, parts.length).every(args => args.p_limit === 3 && args.p_before_id === null));
  assert.ok(requests.slice(parts.length).every(args => args.p_before_at === publication && args.p_before_id === uuid(2)));
  assert.equal((await read(2, 'bad cursor')).reviews.length, 0);
  assert.equal(requests.length, 2 * parts.length);
});

test('paused gates, stale source, errors and truly empty responses are distinguished', async () => {
  let calls = 0;
  let response = [];
  const req = async (_input, init) => {
    const args = JSON.parse(init.body);
    assert(!Object.keys(args.p_sources).some(key => key.startsWith('wa-')));
    // Count pages, not parts: the first part holds the Oregon sources.
    if (args.p_sources[or]) calls++;
    const items = args.p_sources[or] ? response : [];
    return new Response(JSON.stringify({items,total:args.p_include_total?items.length:null}), { headers: { 'Content-Type': 'application/json' } });
  };
  const read = serverReader({ ...env, RMG_WA_CATALOG_REVIEWS_ENABLED: 'false' }, req);
  assert.equal((await read(20,undefined,true)).total, 0);
  response = [row(3, 'wa-021@catalog:' + '0'.repeat(64))];
  assert.equal((await read()).status, 'unavailable');
  response = [{ ...row(3, or), quality: 6 }];
  assert.equal((await read()).status, 'unavailable');
  assert.equal((await serverReader({ ...env, RMG_LAUNCH_ENABLED: 'false' }, req)()).status, 'unavailable');
  assert.equal(calls, 3);
  const outage = serverReader(env, async () => new Response('Unavailable', { status: 503 }));
  assert.equal((await outage()).status, 'unavailable');
});

test('parts from several requests merge in the RPC order, microseconds and ids included, and totals add up', async () => {
  const at = micro => '2026-01-01T00:00:00.' + micro + '+00:00';
  let part = 0, other;
  const read = serverReader(env, async (_input, init) => {
    const args = JSON.parse(init.body);
    const mine = part++ === 0
      ? [{ ...row(5, or), published_at: at('000002') }, { ...row(2, or), published_at: at('0000') }]
      : [];
    if (!args.p_sources[or]) {
      // Patch 47: the sources may travel in more than two parts; like the RPC, only the part that holds the other source answers with its rows.
      other ??= Object.keys(args.p_sources)[0];
      if (!args.p_sources[other]) return new Response(JSON.stringify({items:[],total:args.p_include_total?0:null}), { headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({items:[{ ...row(4, other), published_at: at('000003') }, { ...row(3, other), published_at: at('000002') }],total:args.p_include_total?2:null}), { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({items:mine,total:args.p_include_total?mine.length:null}), { headers: { 'Content-Type': 'application/json' } });
  });
  const page = await read(3, undefined, true);
  assert.equal(page.status, 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(page.reviews.map(review => review.id))), [uuid(4), uuid(5), uuid(3)], 'newest first; equal microseconds by id descending');
  assert.ok(page.total >= 4);
  assert.ok(page.nextCursor, 'a fourth row exists, so there is a next page');
});
