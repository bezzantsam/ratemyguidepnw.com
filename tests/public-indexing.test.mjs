import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {loadGraph} from './helpers/ts-load.mjs';

const read = path => readFileSync(path, 'utf8');
function load(path, imports, env = {VERCEL_ENV: 'production'}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  }, fileName:path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, process: {env}, require: key => {
    assert.ok(Object.hasOwn(imports, key), 'unexpected indexing dependency: ' + key);
    return imports[key];
  }});
  return exports;
}

const apex = 'rateyourguide.com';
function requestPolicy(host = apex, env = {VERCEL_ENV:'production'}) {
  const share = load('lib/canonical-share.ts', {}, env);
  const dependencies = {
    '@/lib/canonical-share': share,
    '@/lib/robots-policy': load('lib/robots-policy.ts', {'./canonical-share': share}),
    'next/headers': {headers: async () => new Headers({host})},
    'next/navigation': {notFound: () => {throw Error('404');}},
  };
  const robots = load('app/robots.ts', dependencies).default;
  const {middleware} = load('middleware.ts', {
    './lib/canonical-share': share, 'next/server': {NextResponse: {next: () => new Response()}},
    './lib/national-profiles/redirects': {PROFILE_REDIRECT_STATUS: 301, profileRedirectTarget: () => null}, './lib/home-redirect': {LEGACY_HOME_STATUS: 301, legacyHomeTarget: () => undefined}, './lib/legacy-host-redirect': {LEGACY_HOST_REDIRECT_STATUS: 308, legacyHostRedirectUrl: () => undefined}, './lib/retired-pages': {RETIRED_PAGE_STATUS: 308, retiredPageTarget: () => undefined}, // the redirects themselves are tested in tests/national-profiles.test.mjs
  });
  function header(path) {
    const nextUrl = new URL(path, 'https://' + host);
    return middleware({nextUrl, headers: new Headers({host})}).headers.get('x-robots-tag');
  }
  return {dependencies, header, robots};
}

test('clean public pages and the sitemap are crawlable only on the production apex', async () => {
  const {header, robots} = requestPolicy();
  for (const path of ['/', '/guides', '/california', '/states',
    ...['alabama','alaska','arizona','arkansas','colorado','connecticut','delaware','florida','georgia','hawaii','idaho','illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota','mississippi','missouri','montana','nebraska','nevada','new-hampshire','new-jersey','new-mexico','new-york','north-carolina','north-dakota','ohio','oklahoma','pennsylvania','rhode-island','south-carolina','south-dakota','tennessee','texas','utah','vermont','virginia','west-virginia','wisconsin','wyoming'].map(slug => '/' + slug),
    '/explore', '/reviews', '/for-guides', '/guide-websites', '/washington', '/oregon', '/guides/verification',
    '/privacy', '/terms', '/about', '/explore/oregon-steelhead-guides', '/guides/og-0001225-f-f', '/washington/wa-144', '/kansas/ks-flint-oak', '/robots.txt', '/sitemap.xml']) {
    assert.equal(header(path), null, path);
  }
  const policy = await robots();
  const rules = Array.isArray(policy.rules) ? policy.rules : [policy.rules];
  const fallback = rules.find(rule => rule.userAgent === '*');
  assert.equal(fallback.allow, '/');
  assert.equal(fallback.disallow, '/api/');
  assert.equal(policy.sitemap, 'https://rateyourguide.com/sitemap.xml');
  for (const agent of ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot', 'Bytespider', 'AhrefsBot']) {
    assert.equal(rules.find(rule => rule.userAgent === agent)?.disallow, '/', agent);
  }
  for (const agent of ['Googlebot', 'Bingbot', 'facebookexternalhit', 'Twitterbot', 'OAI-SearchBot']) {
    assert.equal(rules.some(rule => rule.userAgent === agent), false, agent);
  }
  for (const path of ['/admin', '/saved', '/claim/wa-144', '/suggest-guide', '/auth/callback',
    '/api/launch', '/explore/unknown-guides', '/explore/washington-walleye-guides?state=WA', '/claim/wa-144/checkout-return', '/intel/methodology', '/listings/anything', '/waterways',
    '/guides?state=Oregon', '/for-guides?q=example', '/california?utm_source=facebook', '/states?utm_source=facebook', '/oregon?utm_source=facebook',
    ...['alabama','alaska','arizona','arkansas','colorado','connecticut','delaware','florida','georgia','hawaii','idaho','illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota','mississippi','missouri','montana','nebraska','nevada','new-hampshire','new-jersey','new-mexico','new-york','north-carolina','north-dakota','ohio','oklahoma','pennsylvania','rhode-island','south-carolina','south-dakota','tennessee','texas','utah','vermont','virginia','west-virginia','wisconsin','wyoming'].map(slug => '/' + slug + '?utm_source=facebook'),
    '/?utm_source=facebook', '/kansas/ks-flint-oak?utm_source=facebook', '/washington/wa-144?intent=claim',
    '/guides/og-0001225-f-f?intent=edit', '/guides/og-0001225-f-f?code=example', '/reviews?after=cursor']) {
    assert.equal(header(path), 'noindex, nofollow', path);
  }
  for (const [host, env] of [['www.rateyourguide.com',{VERCEL_ENV:'production'}],
    ['ratemyguidepnw.vercel.app',{VERCEL_ENV:'production'}], [apex,{VERCEL_ENV:'preview'}], [apex,{}]]) {
    const excluded = requestPolicy(host, env);
    assert.equal(excluded.header('/washington/wa-144'), 'noindex, nofollow');
    for (const path of ['/states', ...['alabama','alaska','arizona','arkansas','california','colorado','connecticut','delaware','florida','georgia','hawaii','idaho','illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota','mississippi','missouri','montana','nebraska','nevada','new-hampshire','new-jersey','new-mexico','new-york','north-carolina','north-dakota','ohio','oklahoma','pennsylvania','rhode-island','south-carolina','south-dakota','tennessee','texas','utah','vermont','virginia','west-virginia','wisconsin','wyoming'].map(slug => '/' + slug)]) {
      assert.equal(excluded.header(path), 'noindex, nofollow', path);
    }
    assert.equal((await excluded.robots()).rules.disallow, '/');
    assert.equal((await excluded.robots()).sitemap, undefined);
  }
});

test('the sitemap contains exactly the eligible registry profiles and public landing pages', async () => {
  const registry = load('lib/registry.ts', {'./oregon-guides.json': JSON.parse(read('lib/oregon-guides.json'))});
  const washington = load('lib/washington.ts', {
    './washington-raw.json': JSON.parse(read('lib/washington-raw.json')),
    './washington-stable-ids.json': JSON.parse(read('lib/washington-stable-ids.json')),
    './washington-reconciled': load('lib/washington-reconciled.ts', {}),
  });
  const directory = [
    ...registry.oregonGuides.map(guide => ({...guide, id:guide.registration, href:'/guides/'+registry.guideSlug(guide)})),
    ...washington.washingtonGuides.map(guide => ({...guide, href:'/washington/'+guide.id})),
  ];
  const {approvedAttributes} = load('lib/guide-attributes.ts', {'./guide-evidence-holds.json':JSON.parse(read('lib/guide-evidence-holds.json'))});
  const attributes = approvedAttributes(JSON.parse(read('lib/approved-guide-attributes.json')), new Set(directory.map(guide => guide.id)));
  const catalog = load('lib/fishing-trip-topics.ts', {
    './canonical-share': load('lib/canonical-share.ts', {}), './directory':{directoryEntries:directory},
    './guide-attributes-server':{attributesFor:id=>attributes.filter(row=>row.guide_id===id)},
  });
  const markets = load('lib/markets.ts', {'./canonical-share': load('lib/canonical-share.ts', {})});
  const areaData = loadGraph('lib/state-areas-data.ts');
  const imports = {'@/lib/national-profiles/sitemap-paths.json': JSON.parse(read('lib/national-profiles/sitemap-paths.json')), '@/lib/registry': registry, '@/lib/washington': washington, '@/lib/fishing-trip-topics':catalog, '@/lib/markets': markets, '@/lib/state-areas': loadGraph('lib/state-areas.ts'), '@/lib/state-areas-data': areaData};
  const sitemap = host => load('app/sitemap.ts', {...imports, ...requestPolicy(host).dependencies}).default();
  const rows = await sitemap(apex);
  const paths = new Set(rows.map(row => {
    // No per-page timestamps exist. Never substitute a shared market date or the build time.
    const url = new URL(row.url);
    assert.deepEqual(Object.keys(row), ['url']);
    assert.equal(url.origin, 'https://rateyourguide.com');
    assert.equal(url.href, url.origin + url.pathname);
    return url.pathname;
  }));
  const expected = ['/', '/guides', '/washington', '/explore', '/reviews', '/for-guides', '/guide-websites', '/about', '/guides/verification', '/privacy', '/terms', '/states', '/oregon',
    ...['alabama','alaska','arizona','arkansas','california','colorado','connecticut','delaware','florida','georgia','hawaii','idaho','illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota','mississippi','missouri','montana','nebraska','nevada','new-hampshire','new-jersey','new-mexico','new-york','north-carolina','north-dakota','ohio','oklahoma','pennsylvania','rhode-island','south-carolina','south-dakota','tennessee','texas','utah','vermont','virginia','west-virginia','wisconsin','wyoming'].map(slug => '/' + slug),
    ...['buoy-10-salmon-guides','umpqua-river-fishing-guides','oregon-steelhead-guides','washington-salmon-guides',
      'washington-walleye-guides','banks-lake-potholes-reservoir-guides'].map(slug => '/explore/' + slug),
    ...areaData.allAreaPages().map(({slug, region, page}) => `/${slug}/areas/${region}${page > 1 ? '/' + page : ''}`),
    ...registry.oregonGuides.map(guide => '/guides/' + registry.guideSlug(guide)),
    ...washington.washingtonGuides.map(guide => '/washington/' + guide.id),
    ...JSON.parse(read('lib/national-profiles/sitemap-paths.json'))];
  assert.equal(registry.oregonGuides.length, 1027);
  assert.equal(washington.washingtonGuides.length, 158);
  assert.equal(paths.size, rows.length);
  assert.deepEqual(paths, new Set(expected));
  await assert.rejects(sitemap('branch.vercel.app'), /404/);
  const lakes = catalog.fishingTripTopics.find(trip=>trip.slug==='banks-lake-potholes-reservoir-guides');
  const pairs = lakes.guides.flatMap(guide=>guide.facts.map(fact=>[guide.href, fact.water, fact.species, fact.business].join('|')));
  assert.deepEqual(new Set(pairs), new Set([
    ...['Banks Lake','Potholes Reservoir'].map(water=>'/washington/wa-007|'+water+'|Walleye|false'),
    ...['Banks Lake','Potholes Reservoir'].flatMap(water=>['Largemouth bass','Smallmouth bass'].map(species=>'/washington/wa-152|'+water+'|'+species+'|true')),
  ]));
  const walleye = catalog.fishingTripTopics.find(trip=>trip.slug==='washington-walleye-guides');
  assert.ok(walleye.guides.some(guide=>guide.href==='/guides/og-0002988' && guide.facts.some(fact=>fact.water==='Columbia River')));
  const steelhead = catalog.fishingTripTopics.find(trip=>trip.slug==='oregon-steelhead-guides');
  assert.ok(steelhead.guides.some(guide=>guide.href==='/guides/og-0003452'));
  assert.ok(!JSON.stringify(catalog.fishingTripTopics).match(/source_type|locator|reviewed_on|https?:|trip_note|fixture\.invalid/));

});

test('unrelated, cross-border, fixture and single-operator records cannot establish a trip page', () => {
  const {buildFishingTripTopics} = load('lib/fishing-trip-topics.ts', {
    './canonical-share':load('lib/canonical-share.ts',{}), './directory':{directoryEntries:[]},
    './guide-attributes-server':{attributesFor:()=>[]},
  });
  const listing = (id, business, extra = {}) => ({id, href:'/guides/'+id, name:id, business, ...extra});
  const guides = [listing('one','First'), listing('two','First'), listing('three','Third'), listing('fixture','Other',{testFixture:true}),
    listing('community','Other',{communityListing:true}), listing('angler','Other'), listing('wrong-state','Other'), listing('unknown-state','Other')];
  const row = id => ({guide_id:id, kind:'species', value:'Walleye', fishery_jurisdiction:'WA', evidence_scope:'operator_advertises'});
  const lookup = id => {
    if (id==='three') return [{...row(id),guide_id:'one'}];
    if (id==='angler') return [{...row(id),evidence_scope:'participant_reports'}];
    if (id==='wrong-state') return [{...row(id),fishery_jurisdiction:'OR'}];
    if (id==='unknown-state') return [{...row(id),fishery_jurisdiction:undefined}];
    return [row(id)];
  };
  assert.equal(buildFishingTripTopics(guides,lookup).length,0);
  const topics = buildFishingTripTopics(guides,id=>id==='three'?[row(id)]:lookup(id));
  assert.equal(topics.length,1);
  assert.equal(topics[0].slug,'washington-walleye-guides');
  assert.deepEqual([...topics[0].guides].map(guide=>guide.name),['one','three','two']);
});

test('Search Console ownership metadata is decided at build time, for a production build only, so the home page stays static', () => {
  const token = 'synthetic-verification';
  function homeMetadata(environment, value) {
    const env = {VERCEL_ENV:environment, RMG_GOOGLE_SITE_VERIFICATION:value};
    // No next/headers here: load() fails on an unlisted import, so a home page that reads the request again fails this test.
    const deps = Object.fromEntries(['react/jsx-runtime','next/link','./home.module.css','@/lib/guide-finder/config','@/lib/guide-premium/profile-controls','@/lib/review-availability','@/components/HomeWaters','@/components/WebsiteOfferBand','@/components/GuideFinder'].map(key=>[key,{}]));
    return load('app/page.tsx', {...deps, '@/lib/canonical-share':load('lib/canonical-share.ts',{},env)}, env).generateMetadata();
  }
  const canonical = homeMetadata('production',token);
  assert.equal(canonical.verification.google,token);
  assert.equal(canonical.alternates.canonical,'https://rateyourguide.com/');
  for (const [environment, value] of [['production',undefined],['production',' '],['preview',token],['development',token],[undefined,token]]) {
    const metadata = homeMetadata(environment,value);
    assert.equal(metadata.verification,undefined);
    assert.equal(metadata.openGraph.url,canonical.openGraph.url);
    assert.equal(metadata.description,canonical.description);
  }
  // The cached page is the same on every host; the middleware still decides indexing on each request.
  assert.equal(requestPolicy().header('/'), null);
  assert.equal(requestPolicy().header('/?utm_source=x'), 'noindex, nofollow');
  assert.equal(requestPolicy('fallback.vercel.app').header('/'), 'noindex, nofollow');
  assert.equal(requestPolicy(apex, {VERCEL_ENV:'preview'}).header('/'), 'noindex, nofollow');
});
