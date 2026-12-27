// Patch 43: guide website preview (/site-preview/<or|wa|us>/<id>). Renders from fixtures for Oregon, Washington and a
// national card; empty sections are left out; noindex and never in the sitemap; no invented contact data or prices;
// look (theme) selection; and the entry points (claim form "Not yet", owner area, admin claim cards and website requests).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as model from '../lib/site-preview/model.mjs';
import * as paths from '../lib/site-preview/paths.mjs';
import * as evidence from '../lib/claim-evidence.mjs';
import * as ad from '../lib/website-plans/ad.mjs';
import * as plans from '../lib/website-plans/plans.mjs';

const requireNode = createRequire(import.meta.url);
const read = path => readFileSync(path, 'utf8');
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, Promise, process: {env: {}}, ...globals,
    require: name => Object.hasOwn(imports, name) ? imports[name] : requireNode(name)});
  return exports;
}
const styles = new Proxy({}, {get: (_, key) => typeof key === 'string' ? key : undefined});
const SitePreview = load('components/SitePreview.tsx', {'@/app/site-preview/site-preview.module.css': {__esModule: true, default: styles}, '@/lib/site-preview/model.mjs': model}).default;
const loadPage = (listings, getRecords, env = {}) => load('app/site-preview/[jurisdiction]/[id]/page.tsx', {
  'next/navigation': {notFound: () => { throw new Error('404'); }}, '@/components/SitePreview': {__esModule: true, default: SitePreview},
  '@/components/launch/website-request-client': {websiteRequestState: source => source.jurisdiction},
  '@/lib/site-preview/model.mjs': model, '@/lib/site-preview/paths.mjs': paths,
  '@/lib/canonical-share': load('lib/canonical-share.ts', {}, {process: {env: {VERCEL_ENV: 'production'}}}),
  '@/lib/site-preview/load': {previewListing: async (j, id) => listings[`${j}:${id}`] ?? null, previewRecords: async () => getRecords(), photoAddress: () => ''},
}, {process: {env}});
const html = (preview, props = {}) => renderToStaticMarkup(React.createElement(SitePreview,
  {model: preview, websiteHref: paths.websiteRequestHref(preview.title, 'OR'), ...props}));

// ---------- fixtures ----------
const oregon = {
  listing: {jurisdiction: 'OR', sourceId: 'OG.0000410', profilePath: '/guides/og-0000410', person: 'Pat Guide',
    business: 'Reel Deal Guide Service', state: 'Oregon', areas: ['North Coast', 'Willamette'], activity: 'Fishing'},
  amenities: {waters: ['or-clackamas-river', 'or-sandy-river'], species: ['Chinook Salmon', 'Steelhead'], boatType: 'Drift boat',
    homePort: 'Milwaukie, OR', maxParty: 3, tripStyles: ['drift-boat'], boatLengthFt: 18, yearsGuiding: 24, months: ['jan', 'feb', 'dec'],
    lifeJackets: true, firstAidKit: true, note: 'Twenty-four winters on the Clackamas and still love every one.'},
  trips: {vessels: [{id: 'v1', label: 'Willie drift boat', type: 'drift', covered: false, heated: true, maxAnglers: 3, fishCare: []}],
    offerings: [{id: 'p1', title: 'Winter steelhead drift', jurisdiction: 'OR', waterway: 'Clackamas River', launchArea: 'Barton Park',
      species: ['Steelhead'], months: [12, 1, 2], methodIds: [], gearIds: [], vesselId: 'v1', duration: 'full_day', bookingStyle: 'private_boat',
      tripFeatures: {price: {cents: 60000, basis: 'per_boat'}}},
    {id: 'p2', title: 'Spring chinook half day', jurisdiction: 'OR', waterway: 'Willamette River', launchArea: 'Willamette River',
      species: ['Chinook Salmon'], months: [4, 5], methodIds: [], gearIds: [], vesselId: null, duration: 'half_day', bookingStyle: 'per_seat'}]},
  reviews: {count: 3, averageQuality: 4.67, reviews: [
    {id: 'r1', quality: 5, body: 'Pat put us on fish all morning and was patient with the kids the whole day.', tripMonth: '2026-01', publishedAt: '2026-02-01'},
    {id: 'r2', quality: 4, body: 'Short.', tripMonth: null, publishedAt: '2026-01-01'}]},
  photos: [{slot: 2, id: 'photo-2'}, {slot: 0, id: 'portrait'}, {slot: 1, id: 'photo-1'}],
  photoUrl: id => `/api/guide-photos?id=${id}`, claimed: true,
};
const washington = {listing: {jurisdiction: 'WA', sourceId: 'wa-144', profilePath: '/washington/wa-144', person: 'Sam River',
  business: 'Sam River Outfitters', state: 'Washington', notes: 'Olympic Peninsula'}, claimed: false};
const national = {listing: {jurisdiction: 'US', sourceId: 'blue-water-adventures', profilePath: '/florida/blue-water-adventures',
  business: 'Blue Water Adventures', captain: 'Lee Marsh', state: 'Florida', region: 'Key Largo and Upper Keys',
  locations: [{kind: 'departure', value: 'Key Largo Fisheries Marina, Key Largo, FL'}], species: ['Grouper', 'Mahi-mahi', 'Sailfish'],
  waterTypes: ['Offshore', 'Nearshore'], vessel: '34 ft Contender'},
  reviews: {count: 0, averageQuality: null, reviews: []}, claimed: null};

const noInventedContact = (markup, label) => {
  assert.doesNotMatch(markup, /tel:|mailto:/, label);
  assert.doesNotMatch(markup, /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/, `${label}: no phone number`);
  assert.doesNotMatch(markup, /@[a-z0-9-]+\.[a-z]{2,}/i, `${label}: no e-mail address`);
  assert.match(markup, /Your phone &amp; email here/, label);
};

test('Oregon fixture: hero, trips & rates, fishing, boat & safety, reviews with stars, photos, booking and contact', () => {
  const preview = model.buildSitePreview(oregon);
  const markup = html(preview);
  assert.equal(preview.title, 'Reel Deal Guide Service');
  assert.equal(preview.person, 'Pat Guide');
  assert.equal(preview.location, 'Milwaukie, OR');
  assert.equal(preview.theme, 'river');
  assert.match(markup, /<h1 id="site-title">Reel Deal Guide Service<\/h1>/);
  assert.match(markup, /Chinook Salmon and Steelhead fishing · Clackamas River, Sandy River/);
  assert.match(markup, /href="#book"[^>]*>Book a trip</);
  assert.match(markup, /id="book"/);
  assert.match(markup, /<h2 id="site-trips">Trips &amp; rates<\/h2>/);
  assert.match(markup, /\$600 whole boat/);
  assert.equal(preview.trips[1].price, null, 'a trip without a published rate shows none');
  assert.match(markup, /What we fish/);
  assert.match(markup, /Boat &amp; safety/);
  assert.match(markup, /Life jackets provided/i);
  assert.match(markup, /Twenty-four winters on the Clackamas/);
  assert.match(markup, /aria-label="4.7 out of 5 stars"/);
  assert.match(markup, /3 reviews on Rate Your Guide/);
  assert.match(markup, /Pat put us on fish all morning/);
  assert.doesNotMatch(markup, />Short\.</, 'one-word reviews are not quoted');
  assert.match(markup, /src="\/api\/guide-photos\?id=photo-1"/, 'first trip photo is the hero');
  assert.match(markup, /src="\/api\/guide-photos\?id=portrait"/);
  assert.match(markup, /src="\/api\/guide-photos\?id=photo-2"/, 'other photos in the gallery');
  assert.match(markup, /href="\/guides\/og-0000410"/);
  noInventedContact(markup, 'OR');
  assert.deepEqual(preview.gaps, ['Your phone, email and booking details go in Contact.']);
});

test('Washington fixture with no published facts: empty sections are omitted; the preview banner says what to add', () => {
  const preview = model.buildSitePreview(washington);
  const markup = html(preview, {claimHref: '/washington/wa-144?intent=claim#claim-profile'});
  assert.equal(preview.title, 'Sam River Outfitters');
  assert.equal(preview.location, 'Olympic Peninsula');
  assert.equal(preview.tagline, 'Guided fishing');
  for (const missing of ['id="trips"', 'id="reviews"', 'id="fishing"', 'Boat &amp; safety', 'On the water', 'site-about', '<img', 'stars'])
    assert.ok(!markup.includes(missing), missing);
  for (const section of ['id="top"', 'id="book"', 'id="contact"']) assert.ok(markup.includes(section), section);
  // The "fill this in" notes live only inside the preview banner.
  const banner = markup.slice(markup.indexOf('<aside'), markup.indexOf('</aside>'));
  const site = markup.slice(markup.indexOf('</aside>'));
  assert.match(banner, /Add your trips and rates to fill in a Trips section\./);
  assert.match(banner, /Reviews from your clients on Rate Your Guide appear here\./);
  assert.doesNotMatch(site, /Add your trips/);
  assert.match(banner, /Claim your free listing — then get this site/);
  noInventedContact(markup, 'WA');
  assert.doesNotMatch(site, /\$\d/, 'no price anywhere on the site');
});

test('national fixture: card facts only (departure, species, water types, vessel); zero reviews show no rating', () => {
  const preview = model.buildSitePreview(national);
  const markup = html(preview);
  assert.equal(preview.title, 'Blue Water Adventures');
  assert.equal(preview.person, 'Lee Marsh');
  assert.equal(preview.location, 'Key Largo Fisheries Marina, Key Largo, FL');
  assert.equal(preview.theme, 'coast');
  assert.deepEqual(preview.fishing.waters, {label: 'Water types', items: ['Offshore', 'Nearshore']});
  assert.match(markup, /Grouper/);
  assert.match(markup, /34 ft Contender/);
  assert.equal(preview.reviews, null);
  assert.ok(!markup.includes('id="reviews"'));
  assert.ok(!markup.includes('id="trips"'));
  noInventedContact(markup, 'US');
});

test('banner: the founding offer and prices come from the plans; the CTA opens the website request with the listing filled in', () => {
  assert.equal(model.PREVIEW_OFFER, 'Founding guides: first 90 days free, then $19/month.');
  assert.equal(model.STARTER_MONTHLY, plans.WEBSITE_PLANS[0].monthly);
  const markup = html(model.buildSitePreview(oregon));
  assert.match(markup, /Preview — this is what your site could look like\./);
  assert.match(markup, /Founding guides: first 90 days free, then \$19\/month\./);
  assert.match(markup, /href="\/guide-websites\?business=Reel\+Deal\+Guide\+Service&amp;state=OR#website-request"[^>]*>Get this website/);
  assert.equal(paths.websiteRequestHref('X Y', 'oregon'), '/guide-websites?business=X+Y#website-request');
  assert.ok(!markup.includes('Claim your free listing'), 'no claim link without claimHref');
  assert.match(markup, /<fieldset disabled="">/, 'the booking form is a disabled sample');
  assert.doesNotMatch(markup, /<script/i, 'no client script in the preview');
  assert.ok(!markup.includes('Verified'), 'reviews are not called verified');
});

test('theme: river for rivers, coast for salt water, classic for lakes or unknown; ?theme overrides; links mark the current look', () => {
  assert.equal(model.defaultTheme(['or-clackamas-river', 'Drift boat', 'Steelhead']), 'river');
  assert.equal(model.defaultTheme(['Offshore', 'Nearshore', 'Key Largo Marina']), 'coast');
  assert.equal(model.defaultTheme(['Lake', 'Reservoir', 'Largemouth bass']), 'classic');
  assert.equal(model.defaultTheme([]), 'classic');
  assert.equal(model.defaultTheme(['or-tillamook-bay', 'ocean-charter', 'Halibut']), 'coast');
  for (const theme of ['river', 'coast', 'classic']) {
    const preview = model.buildSitePreview({...washington, theme});
    assert.equal(preview.theme, theme);
    const markup = html(preview);
    assert.match(markup, new RegExp(`data-look="${theme}"`));
    assert.match(markup, new RegExp(`href="/site-preview/wa/wa-144\\?theme=${theme}" aria-current="page"`));
  }
  assert.equal(model.buildSitePreview({...national, theme: 'neon'}).theme, 'coast', 'an unknown ?theme is ignored');
  const css = read('app/site-preview/site-preview.module.css'), tokens = read('app/theme.css');
  for (const theme of ['river', 'coast', 'classic']) {
    assert.match(html(model.buildSitePreview({...washington, theme})), new RegExp(`class="page sp-look-${theme}"`));
    assert.match(tokens, new RegExp(`\\.sp-look-${theme} \\{[^}]*--sp-paper:`));
  }
  assert.doesNotMatch(css + tokens, /@import|url\(\s*["']?https?:|@font-face/, 'no external fonts or assets');
});

test('model helpers: prices only from a published rate, stars, excerpts', () => {
  assert.equal(model.priceText({cents: 25000, basis: 'per_person'}), '$250 per person');
  assert.equal(model.priceText({cents: 12550, basis: 'per_boat'}), '$125.50 whole boat');
  for (const bad of [null, {}, {cents: -1, basis: 'per_person'}, {cents: 100, basis: 'per_fish'}, {cents: 1.5, basis: 'per_boat'}])
    assert.equal(model.priceText(bad), null);
  assert.deepEqual(model.starRating(4.67), {value: '4.7', full: 4, half: true});
  assert.deepEqual(model.starRating(5), {value: '5.0', full: 5, half: false});
  assert.equal(model.starRating(null), null);
  const long = 'word '.repeat(100);
  assert.ok(model.excerpt(long).endsWith('…') && model.excerpt(long).length <= 262);
  // Invalid captain facts are ignored entirely, never half-shown.
  assert.equal(model.buildSitePreview({...washington, amenities: {maxParty: 'lots'}}).boat.length, 0);
});

test('addresses: every Oregon registration and national card id has a preview; profile paths and request notes map back', () => {
  const registry = read('lib/registry.ts');
  assert.match(registry, /export function guideSlug\(g:RegistryGuide\)\{return g\.registration\.toLowerCase\(\)\.replace\(\/\[\^a-z0-9\]\+\/g,'-'\)\.replace\(\/-\$\/,''\)\}/,
    'paths.oregonSlug copies registry guideSlug');
  for (const {registration} of JSON.parse(read('lib/oregon-guides.json'))) {
    const slug = paths.oregonSlug(registration);
    assert.equal(paths.sitePreviewPathForProfile(`/guides/${slug}`), `/site-preview/or/${slug}`, registration);
    assert.equal(paths.sitePreviewPath({jurisdiction: 'OR', sourceId: registration}), `/site-preview/or/${slug}`, registration);
  }
  const ids = JSON.parse(read('lib/national-profiles/profile-ids.json')).profiles;
  for (const [slug, list] of Object.entries(ids)) for (const id of list.slice(0, 40))
    assert.equal(paths.sitePreviewPathForProfile(`/${slug}/${id}`), `/site-preview/us/${id}`, id);
  assert.equal(paths.sitePreviewPathForProfile('/washington/wa-144'), '/site-preview/wa/wa-144');
  assert.equal(paths.sitePreviewPath({jurisdiction: 'WA', sourceId: 'wa-144'}, 'coast'), '/site-preview/wa/wa-144?theme=coast');
  assert.deepEqual(paths.parsePreviewParams('or', 'OG.0000410'), {jurisdiction: 'OR', id: 'og-0000410'});
  for (const [segment, id] of [['or', 'wa-144'], ['wa', 'og-0000410'], ['us', 'wa-144'], ['us', 'og-0000001'], ['xx', 'a'], ['us', '../x'], ['us', 'A B']])
    assert.equal(paths.parsePreviewParams(segment, id), null, `${segment}/${id}`);
  assert.equal(paths.sitePreviewPathForRequestNotes('Asked for a website while claiming /guides/og-0000410.'), '/site-preview/or/og-0000410');
  assert.equal(paths.sitePreviewPathForRequestNotes('Asked for a website while claiming /kansas/ks-flint-oak.'), '/site-preview/us/ks-flint-oak');
  assert.equal(paths.sitePreviewPathForRequestNotes('Please call me'), null);
  assert.equal(paths.sitePreviewPathForProfile(undefined), null);
});

test('page: noindex, nofollow metadata; unknown ids 404; ?theme reaches the model; claim link only for an unclaimed listing', async () => {
  const listing = washington.listing;
  const share = load('lib/canonical-share.ts', {}, {process: {env: {VERCEL_ENV: 'production'}}});
  let records = {amenities: null, trips: null, reviews: null, photos: null, claimed: false};
  const notFound = () => { throw new Error('404'); };
  const page = load('app/site-preview/[jurisdiction]/[id]/page.tsx', {
    'next/navigation': {notFound}, '@/components/SitePreview': {__esModule: true, default: SitePreview},
    '@/components/launch/website-request-client': {websiteRequestState: source => source.jurisdiction},
    '@/lib/site-preview/model.mjs': model, '@/lib/site-preview/paths.mjs': paths, '@/lib/canonical-share': share,
    '@/lib/site-preview/load': {previewListing: async (j, id) => j === 'WA' && id === 'wa-144' ? listing : null,
      previewRecords: async () => records, photoAddress: () => ''},
  }, {process: {env: {NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true', RMG_WA_CLAIMS_ENABLED: 'true'}}});
  const params = Promise.resolve({jurisdiction: 'wa', id: 'wa-144'});
  const meta = await page.generateMetadata({params});
  assert.deepEqual({...meta.robots, googleBot: {...meta.robots.googleBot}}, {index: false, follow: false, nocache: true, googleBot: {index: false, follow: false}});
  assert.match(meta.title, /^Website preview: Sam River Outfitters/);
  await assert.rejects(page.generateMetadata({params: Promise.resolve({jurisdiction: 'wa', id: 'wa-999'})}), /404/);
  await assert.rejects(page.generateMetadata({params: Promise.resolve({jurisdiction: 'zz', id: 'wa-144'})}), /404/);
  let markup = renderToStaticMarkup(await page.default({params, searchParams: Promise.resolve({theme: 'classic'})}));
  assert.match(markup, /data-look="classic"/);
  assert.match(markup, /href="\/washington\/wa-144\?intent=claim#claim-profile"/);
  assert.match(markup, /state=WA#website-request/);
  records = {...records, claimed: true};
  markup = renderToStaticMarkup(await page.default({params, searchParams: Promise.resolve({theme: ['coast', 'river']})}));
  assert.ok(!markup.includes('Claim your free listing'));
  assert.match(markup, /data-look="classic"/, 'a repeated ?theme is ignored (default look)');
});

test('indexing: the middleware sends noindex for previews and the sitemap never lists them', () => {
  const share = load('lib/canonical-share.ts', {}, {process: {env: {VERCEL_ENV: 'production'}}});
  const {middleware} = load('middleware.ts', {'./lib/canonical-share': share, 'next/server': {NextResponse: {next: () => new Response()}},
    './lib/national-profiles/redirects': {PROFILE_REDIRECT_STATUS: 301, profileRedirectTarget: () => null},
    './lib/home-redirect': {LEGACY_HOME_STATUS: 301, legacyHomeTarget: () => undefined}, './lib/legacy-host-redirect': {LEGACY_HOST_REDIRECT_STATUS: 308, legacyHostRedirectUrl: () => undefined}, './lib/retired-pages': {RETIRED_PAGE_STATUS: 308, retiredPageTarget: () => undefined}});
  for (const path of ['/site-preview/or/og-0000410', '/site-preview/us/ks-flint-oak?theme=coast']) {
    const nextUrl = new URL(path, 'https://rateyourguide.com');
    assert.equal(middleware({nextUrl, headers: new Headers({host: 'rateyourguide.com'})}).headers.get('x-robots-tag'), 'noindex, nofollow', path);
  }
  assert.doesNotMatch(read('app/sitemap.ts'), /site-preview/);
  assert.doesNotMatch(read('lib/national-profiles/sitemap-paths.json'), /site-preview/);
});

// ---------- entry points ----------
function harness() {
  const cells = []; let cursor = 0;
  return {reset() { cursor = 0; }, react: {
    useId: () => ':c:', useEffect() { cursor++; },
    useState(initial) { const slot = cursor++; if (!(slot in cells)) cells[slot] = typeof initial === 'function' ? initial() : initial;
      return [cells[slot], value => { cells[slot] = typeof value === 'function' ? value(cells[slot]) : value; }]; },
    useRef(initial) { const slot = cursor++; if (!(slot in cells)) cells[slot] = {current: initial}; return cells[slot]; },
  }};
}
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) { const hit = find(child, predicate); if (hit) return hit; }
};
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node)
  : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);

test('claim form: "Not yet" offers "See a free preview of your site" in a new tab; "Yes" does not', () => {
  const hooks = harness();
  const mod = load('components/launch/ClaimForm.tsx', {react: hooks.react, '@/lib/claim-evidence.mjs': evidence,
    '@/lib/website-plans/plans.mjs': plans, './AmenitiesChecklist': {INTAKE_INTRO: ''}, './SubmissionViews': {SubmissionStatus: () => null},
    './submission-model': load('components/launch/submission-model.ts')});
  const render = () => { hooks.reset(); return mod.ClaimForm({previewHref: '/site-preview/or/og-0000410', onSubmit: async () => ({id: 'x', status: 'pending'})}); };
  const link = tree => find(tree, n => n.type === 'a' && text(n).startsWith(mod.PREVIEW_LINK_LABEL));
  assert.equal(mod.PREVIEW_LINK_LABEL, 'See a free preview of your site');
  let tree = render();
  assert.equal(link(tree), undefined, 'not before the website question is answered');
  const choose = index => { const all = []; (function walk(n) { if (!n || typeof n !== 'object') return; if (n.type === 'input' && n.props.type === 'radio') all.push(n); for (const c of [n.props?.children].flat(Infinity)) walk(c); })(render()); all[index].props.onChange(); };
  choose(1);
  tree = render();
  const anchor = link(tree);
  assert.equal(anchor.props.href, '/site-preview/or/og-0000410');
  assert.equal(anchor.props.target, '_blank');
  assert.match(text(anchor), /opens in a new tab/);
  choose(0);
  assert.equal(link(render()), undefined);
});

test('owner area, admin claim cards and website requests link the preview', () => {
  const profile = read('components/launch/ClaimProfile.tsx');
  assert.match(profile, /const previewHref=sitePreviewPath\(source\);/);
  assert.match(profile, /ownerPreview=status==='approved'&&previewHref&&/, 'owner link only for the approved owner');
  assert.match(profile, /OWNER_PREVIEW_LABEL='See your website preview'/);
  assert.match(profile, /<ClaimForm [^>]*previewHref=\{previewHref\}/);
  assert.match(read('components/launch/AdminConsole.tsx'), /<ClaimEvidenceFacts evidence=\{claim\.evidence\} previewHref=\{sitePreviewPathForProfile\(item\.guideProfilePath\)\}\/>/);
  assert.match(read('components/launch/WebsiteRequestQueue.tsx'), /!item\.currentWebsite&&sitePreviewPathForRequestNotes\(item\.notes\)&&<p><PreviewSiteLink/);

  const link = load('components/launch/PreviewSiteLink.tsx', {react: {useState: initial => [initial, () => {}]},
    '@/lib/canonical-share': {PUBLIC_ORIGIN: 'https://rateyourguide.com'}});
  assert.equal(link.previewSiteUrl('/site-preview/or/og-0000410'), 'https://rateyourguide.com/site-preview/or/og-0000410');
  const facts = load('components/launch/ClaimEvidenceFacts.tsx', {'@/lib/claim-evidence.mjs': evidence, './PreviewSiteLink': {__esModule: true, default: link.default}}).default;
  const render = (evidenceText, previewHref) => renderToStaticMarkup(React.createElement('dl', null, React.createElement(facts, {evidence: evidenceText, previewHref})));
  const none = render('Website: none', '/site-preview/or/og-0000410');
  assert.match(none, /No website · <span class="admin-preview-site"><a href="\/site-preview\/or\/og-0000410" target="_blank"[^>]*>Preview site/);
  assert.match(none, />Copy preview link</);
  assert.match(render('Website: none — wants one built', '/site-preview/wa/wa-144'), /No website — wants one<\/strong> · .*Preview site/);
  assert.doesNotMatch(render('Website: https://reeldeal.example', '/site-preview/or/og-0000410'), /Preview site/);
  assert.doesNotMatch(render('Website: none', null), /Preview site/);
});

test('website request form: a preview prefills business and state, validated', () => {
  const form = load('components/WebsiteRequestForm.tsx', {react: {}, './useAccountScope': {}, './AuthPanel': {default: () => null, client: null},
    './offerCount': {countOffer: () => {}}, '@/lib/website-plans/ad.mjs': ad, '@/lib/website-plans/plans.mjs': plans});
  assert.deepEqual({...form.previewPrefill('?business=Reel+Deal&state=OR')}, {businessName: 'Reel Deal', state: 'OR', notes: 'I saw my website preview.'});
  assert.deepEqual({...form.previewPrefill('?business=Reel+Deal&state=ZZ')}, {businessName: 'Reel Deal', notes: 'I saw my website preview.'});
  assert.deepEqual({...form.previewPrefill('?q=x')}, {});
  assert.equal(form.previewPrefill('?business=' + encodeURIComponent('A‮B\nC')).businessName, 'A B C');
});

// ---------- patch 44: preview polish ----------
// og-0003138: the captain's claim gave the business name "Rova's Guide Service"; the registry still says "The River Man
// Guide Service". The heading, the tab title and the share card must all use the captain's name.
const rova = {
  listing: {jurisdiction: 'OR', sourceId: 'OG.0003138', profilePath: '/guides/og-0003138', person: 'Rova Guide',
    business: 'The River Man Guide Service', state: 'Oregon', areas: ['Willamette']},
  amenities: {businessName: "Rova's Guide Service", species: ['Steelhead']},
};

test('display name: one resolver for heading, tab title and share card (captain name > listing business > person)', async () => {
  assert.equal(model.previewDisplayName(rova), "Rova's Guide Service");
  assert.equal(model.buildSitePreview(rova).title, model.previewDisplayName(rova));
  assert.equal(model.previewDisplayName({listing: rova.listing}), 'The River Man Guide Service');
  assert.equal(model.previewDisplayName({listing: rova.listing, amenities: {businessName: 42}}), 'The River Man Guide Service', 'invalid facts are ignored');
  assert.equal(model.previewDisplayName({listing: {person: '  Pat  Guide '}}), 'Pat Guide');
  assert.equal(model.previewDisplayName({listing: {captain: 'Lee Marsh'}}), 'Lee Marsh');
  assert.equal(model.previewDisplayName({listing: {}}), model.FALLBACK_TITLE);
  assert.equal(model.buildSitePreview({listing: {jurisdiction: 'US', sourceId: 'x-y', profilePath: '/x/x-y'}}).title, model.FALLBACK_TITLE);
  for (const fixture of [oregon, washington, national])
    assert.equal(model.buildSitePreview(fixture).title, model.previewDisplayName(fixture), fixture.listing.sourceId);

  const page = loadPage({'OR:og-0003138': rova.listing}, () => ({amenities: rova.amenities, trips: null, reviews: null, photos: null, claimed: true}));
  const params = Promise.resolve({jurisdiction: 'or', id: 'og-0003138'});
  const meta = await page.generateMetadata({params});
  assert.equal(meta.title, "Website preview: Rova's Guide Service | Rate Your Guide");
  assert.doesNotMatch(JSON.stringify(meta), /River Man/);
  const markup = renderToStaticMarkup(await page.default({params, searchParams: Promise.resolve({})}));
  assert.match(markup, /<h1 id="site-title">Rova&#x27;s Guide Service<\/h1>/);
  assert.doesNotMatch(markup, /River Man/);
});

test('share card: Open Graph and Twitter name the business, reuse the site share card, and stay noindex', async () => {
  const page = loadPage({'OR:og-0003138': rova.listing}, () => ({amenities: rova.amenities, claimed: false}));
  const meta = await page.generateMetadata({params: Promise.resolve({jurisdiction: 'or', id: 'og-0003138'})});
  assert.equal(meta.openGraph.title, "A free website preview for Rova's Guide Service");
  assert.equal(meta.twitter.title, meta.openGraph.title);
  assert.match(meta.openGraph.description, /Rova's Guide Service/);
  assert.equal(meta.twitter.description, meta.openGraph.description);
  assert.match(meta.description, /^A free website preview for Rova's Guide Service/);
  assert.equal(meta.openGraph.url, 'https://rateyourguide.com/site-preview/or/og-0003138');
  assert.equal(meta.openGraph.type, 'website');
  assert.equal(meta.openGraph.siteName, 'Rate Your Guide');
  assert.deepEqual(JSON.parse(JSON.stringify(meta.openGraph.images)),
    [{url: 'https://rateyourguide.com/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory'}]);
  assert.equal(meta.twitter.card, 'summary_large_image');
  assert.deepEqual(JSON.parse(JSON.stringify(meta.twitter.images)), ['https://rateyourguide.com/share-card.png']);
  assert.deepEqual({...meta.robots, googleBot: {...meta.robots.googleBot}}, {index: false, follow: false, nocache: true, googleBot: {index: false, follow: false}},
    'noindex even in production');
  assert.equal(meta.alternates, undefined, 'no canonical for a noindex page');
  const share = load('lib/canonical-share.ts', {}, {process: {env: {}}});
  assert.throws(() => share.sitePreviewShareMetadata('/guides/og-0003138', 'X'));
  assert.throws(() => share.sitePreviewShareMetadata('/site-preview/or/og-0003138?theme=river', 'X'));
  assert.throws(() => share.sitePreviewShareMetadata('/site-preview/or/og-0003138', '  '));
  assert.equal(share.sitePreviewShareMetadata('/site-preview/us/ks-flint-oak', ' Flint  Oak ').openGraph.title, 'A free website preview for Flint Oak');
});

test('banner: unclaimed listing leads with "Claim your free listing — then get this site"; claimed leads with "Get this website"', async () => {
  const cta = markup => markup.match(/<a class="bannerCta" href="([^"]*)">([^<]*)<\/a>/).slice(1);
  let records = {amenities: rova.amenities, claimed: false};
  const env = {NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true'};
  const page = loadPage({'OR:og-0003138': rova.listing}, () => records, env);
  const params = Promise.resolve({jurisdiction: 'or', id: 'og-0003138'});
  const render = async () => renderToStaticMarkup(await page.default({params, searchParams: Promise.resolve({})}));

  let markup = await render();
  assert.deepEqual(cta(markup), ['/guides/og-0003138?intent=claim#claim-profile', model.CLAIM_FIRST_CTA]);
  assert.equal(model.CLAIM_FIRST_CTA, 'Claim your free listing — then get this site');
  assert.match(markup, /<a class="bannerLink" href="\/guide-websites\?business=Rova%27s\+Guide\+Service&amp;state=OR#website-request">Get this website<\/a>/,
    'the website request stays as the secondary link, named as the heading names the business');

  records = {...records, claimed: true};
  markup = await render();
  assert.deepEqual(cta(markup), ['/guide-websites?business=Rova%27s+Guide+Service&amp;state=OR#website-request', 'Get this website']);
  assert.ok(!markup.includes('Claim your free listing'));

  records = {...records, claimed: null};
  assert.equal(cta(await render())[1], 'Get this website', 'unknown claim state: no claim CTA');
  records = {...records, claimed: false};
  const closed = loadPage({'OR:og-0003138': rova.listing}, () => records, {});
  markup = renderToStaticMarkup(await closed.default({params, searchParams: Promise.resolve({})}));
  assert.equal(cta(markup)[1], 'Get this website', 'claims switched off: no claim CTA');
});
