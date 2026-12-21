// Link destinations. Run from the repository root:
//   node --test tests/markets-link-destinations.test.mjs
// Scans every link of every card in every market catalog and fails when one points at a booking,
// reservation, checkout, cart, payment, inquiry or contact page, or at a booking-engine host.
// Same loader as the per-market catalog tests (needs `typescript`).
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

// Link-destination rule. A faithful port of TXN_PATH, TXN_HOST, TXN_PROFILE_OK and txn_kind() in
// markets-generated/assemble.py (sixth pass): no card link may point at a booking, reservation, checkout,
// cart, payment, inquiry or contact page. The path pattern runs on path plus "?query", the host pattern on
// the host without a port, and a URL that matches the profile pattern as a whole is exempt.
const TXN_PATH = /(?:^|[^a-z0-9])(?:book(?:now|online|ings?)?|reserv(?:e|ations?)|checkout|cart|pay(?:ments?)?|deposits?|inquir(?:y|e|ies)|enquir(?:y|e|ies)|contact(?:us)?|schedul(?:e|ing)|availability|calendar)(?:$|[^a-z0-9])|(?:^|[\/?&=])(?:requests?|quotes?)(?:[-_.][a-z0-9_.-]*)?(?:$|[\/?&=#])/i;
const TXN_HOST = /(?:^|\.)(?:fareharbor\.com|peek\.com|checkfront\.com|rezdy\.com|xola\.com|bookeo\.com|calendly\.com|acuityscheduling\.com|as\.me|vagaro\.com|squareup\.com|starboardsuite\.com|trekksoft\.com|simplybook\.(?:me|it)|setmore\.com|resova\.(?:com|us)|flybook\.com|theflybook\.com|bookingmood\.com|regiondo\.com|bookafy\.com|appointy\.com|rezgo\.com|zaui\.(?:com|net)|singenuity\.com|eventbrite\.com|paypal\.(?:com|me)|venmo\.com|stripe\.com|checkout\.[a-z0-9.-]+|book(?:ings?)?\.[a-z0-9.-]+|reservations?\.[a-z0-9.-]+)$/i;
const TXN_PROFILE_OK = /^https:\/\/(?:www\.)?(?:fishingbooker\.com\/charters\/view\/\d+|captainexperiences\.com\/guides\/[^\/?#]+|guidesly\.com\/book-a-guide\/guide-details\/[^\/?#]+)\/?$/i;
// Splits like Python's urlsplit: no normalisation, so the patterns see the URL exactly as written.
const URL_PARTS = /^(?:[a-z][a-z0-9+.-]*:)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?/i;
function transactionLinkKind(url) {
  if (!url || TXN_PROFILE_OK.test(url)) return '';
  const [, netloc = '', path = '', query = ''] = URL_PARTS.exec(url);
  if (TXN_HOST.test(netloc.split(':')[0])) return 'booking-engine host';
  const match = TXN_PATH.exec(path + (query ? '?' + query : ''));
  if (!match) return '';
  const word = match[0].toLowerCase().replace(/[^a-z]/g, ' ').trim().split(/\s+/)[0];
  for (const [kind, pattern] of [['contact', /^(?:contact|inquir|enquir)/], ['booking', /^(?:book|reserv|schedul|availab|calendar)/],
    ['payment', /^(?:checkout|cart|pay|deposit)/], ['request', /^(?:request|quote)/]]) if (pattern.test(word)) return kind + ' path';
  return 'transaction path';
}

test('the rule: booking, payment, contact and booking-engine destinations are caught; plain pages and marketplace profiles are not', () => {
  const caught = {
    'https://montanaangling.example/book-now/': 'booking path',
    'https://operator.example/contact': 'contact path',
    'https://operator.example/contact-us/': 'contact path',
    'https://operator.example/trips?book=1': 'booking path',
    'https://operator.example/reservations': 'booking path',
    'https://operator.example/checkout/': 'payment path',
    'https://operator.example/request-a-quote': 'request path',
    'https://fareharbor.com/embeds/book/operator/': 'booking-engine host',
    'https://operator.fareharbor.com/': 'booking-engine host',
    'https://book.operator.example/': 'booking-engine host',
    'https://fishingbooker.com/charters/view/123/book': 'booking path',
    'https://guidesly.com/book-a-guide': 'booking path',
  };
  for (const [url, kind] of Object.entries(caught)) assert.equal(transactionLinkKind(url), kind, url);
  for (const url of ['https://operator.example/', 'https://operator.example', 'https://www.operator.example/charters/redfish',
    'https://operator.example/about', 'https://facebook.example/operator', 'https://operator.example/notebook', 'https://operator.example/contacts-lens',
    'https://fishingbooker.com/charters/view/32078', 'https://www.fishingbooker.com/charters/view/32078/',
    'https://captainexperiences.com/guides/monsters-on-the-maumee',
    'https://guidesly.com/book-a-guide/guide-details/some-guide', 'https://www.guidesly.com/book-a-guide/guide-details/some-guide/']) {
    assert.equal(transactionLinkKind(url), '', url);
  }
});

test('no card link in any market points at a booking, payment or contact destination', () => {
  const slugs = marketSlugs();
  const bad = [];
  let links = 0;
  for (const slug of slugs) {
    const listings = JSON.parse(JSON.stringify(run(readFileSync(`app/${slug}/catalog.ts`, 'utf8'), `app/${slug}/catalog.ts`)[camel(slug) + 'PublicListings']));
    assert.ok(listings.length > 0, slug);
    for (const listing of listings) {
      assert.ok(listing.sources.length > 0, slug + ' ' + listing.id);
      for (const source of listing.sources) {
        links += 1;
        const kind = transactionLinkKind(source.url);
        if (kind) bad.push(`${slug} ${listing.id}: ${source.url} (${kind})`);
      }
    }
  }
  assert.ok(links > 0);
  assert.deepEqual(bad, [], 'card links must go to an operator site, a marketplace profile or a directory listing, never to a booking, payment or contact page');
  console.log(`link-destination guard: ${bad.length} matches across ${links} links in ${slugs.length} markets`);
});
