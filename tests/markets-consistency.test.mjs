// Cross-market consistency. Run from the repository root:
//   node --test tests/markets-consistency.test.mjs
// Fails when two markets carry a card with the same link, unless that exact URL and set of markets
// is in knownCrossMarketOperators below. Same loader as the per-market catalog tests (needs `typescript`).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function run(source, fileName) {
  const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020}, fileName}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, require: key => assert.fail('unexpected dependency: ' + key)});
  return exports;
}
const camel = slug => slug.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());

function marketSlugs() {
  const block = readFileSync('lib/canonical-share.ts', 'utf8').match(/^\/\/ markets:start\n([\s\S]*?)^\/\/ markets:end$/m);
  assert.ok(block, 'markets:start / markets:end block not found in lib/canonical-share.ts');
  return Array.from(run(block[1], 'lib/canonical-share.markets.ts').LIVE_MARKETS, market => market.slug);
}

// The same page reached with or without www., a trailing slash or a fragment is one URL.
const canonical = value => {
  const url = new URL(value);
  return url.host.toLowerCase().replace(/^www\./, '') + url.pathname.replace(/\/+$/, '') + url.search;
};

// An operator may be listed in more than one state only when each state's card rests on its own
// evidence of fishing trips in that state. Each entry names the URL, the exact markets and that
// evidence (from the research notes of each state's release row). Anything else is a duplicate.
const knownCrossMarketOperators = [

];

test('no card link is shared by two markets except the listed cross-state operators', () => {
  const seen = new Map();
  let cards = 0;
  for (const slug of marketSlugs()) {
    const listings = JSON.parse(JSON.stringify(run(readFileSync(`app/${slug}/catalog.ts`, 'utf8'), `app/${slug}/catalog.ts`)[camel(slug) + 'PublicListings']));
    cards += listings.length;
    // A state agency's list is one page for every guide on it, including guides based in a neighbouring state.
    for (const listing of listings) for (const source of listing.sources.filter(entry => entry.kind !== 'state-directory')) {
      const key = canonical(source.url);
      if (!seen.has(key)) seen.set(key, []);
      seen.get(key).push({market: slug, id: listing.id, name: listing.name});
    }
  }
  assert.ok(cards > 0);
  const shared = Array.from(seen).map(([url, uses]) => ({url, uses, markets: Array.from(new Set(uses.map(use => use.market))).sort()}))
    .filter(entry => entry.markets.length > 1);
  const allowed = entry => knownCrossMarketOperators.some(known => known.url === entry.url && known.markets.join() === entry.markets.join());
  const unexpected = shared.filter(entry => !allowed(entry));
  assert.deepEqual(unexpected.map(entry => `${entry.url}: ` + entry.uses.map(use => `${use.market} "${use.name}" (${use.id})`).join(' <-> ')), [],
    'card links shared by two markets; hold one card or add the pair to knownCrossMarketOperators with each state\'s evidence');
  // The allowlist must not outlive its pairs.
  const stale = knownCrossMarketOperators.filter(known => !shared.some(entry => entry.url === known.url && entry.markets.join() === known.markets.join()));
  assert.deepEqual(stale.map(known => known.url), [], 'allowlist entries that no longer match a shared link');
  for (const known of knownCrossMarketOperators) assert.ok(known.reason.length > 40 && known.markets.every(market => known.reason.toLowerCase().includes(market.replace(/-/g, ' '))), known.url + ' needs a reason naming each market');
});
