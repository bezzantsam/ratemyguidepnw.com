// National profile pages (patch 11). Run from the repository root:  node --test tests/national-profiles.test.mjs
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, ...globals, require: key => { assert.ok(Object.hasOwn(imports, key), 'unexpected dependency: ' + key); return imports[key]; }});
  return exports;
}
// Patch 22: the page also renders the client rating and claim components (tested in tests/national-claim-rate.test.mjs).
function ClaimProfile() { return null; }
function GuideEngagement() { return null; }
function ProfileSharing() { return null; }
const ownerExtras = {'@/components/launch/CaptainTripsEditor': {}, '@/components/CaptainTripCards': {}, '@/components/GuideAmenitiesLine': {}, '@/components/launch/ProfileConfirmationBadge': {},
  '@/components/launch/PremiumBooking': {}, '@/components/launch/FoundingCaptainOffer': {}, '@/components/launch/GuidePhotos': {},
  '@/lib/guide-premium/flags': {premiumPilotEnabled: () => false}, '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({})}};
function SaveGuideButton() { return null; }
const engagementComponents = {'../state-areas': load('lib/state-areas.ts', {'./canonical-share': load('lib/canonical-share.ts')}), '@/lib/national-profiles/pending-engagement': load('lib/national-profiles/pending-engagement.ts'), '../guide-finder/operator-facts': {profileWebsiteFacts: () => []}, '../guide-finder/pilot-operator-facts': {operatorFacts: () => undefined}, ...ownerExtras, '@/components/SaveGuideButton': {__esModule: true, default: SaveGuideButton}, '@/components/launch/ClaimProfile': {ClaimProfile}, '@/components/launch/ClaimCallout': {ClaimCallout: () => null}, '@/components/launch/claim-callout-model': {nationalClaimName: p => ({name: p.name, person: false})}, '@/components/launch/GuideEngagement': {GuideEngagement}, '@/components/launch/ProfileSharing': {ProfileSharing}};
const camel = slug => slug.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const share = load('lib/canonical-share.ts');
const slugs = Array.from(share.LIVE_MARKETS, m => m.slug); // Array.from: an array made inside the vm would not deepEqual one made here
const states = Object.fromEntries(slugs.map(slug => [slug, json(`lib/national-profiles/data/${slug}.json`)]));
const catalogs = Object.fromEntries(slugs.map(slug => [slug, JSON.parse(JSON.stringify(load(`app/${slug}/catalog.ts`)))]));
const registry = json('lib/national-profiles/profile-ids.json');
const index = json('lib/national-profiles/profiles-index.json');
const sitemapPaths = json('lib/national-profiles/sitemap-paths.json');
const allProfiles = slugs.flatMap(slug => states[slug].profiles.map(profile => ({slug, state: states[slug].state, profile})));

const ALLOWED = ['id', 'name', 'captain', 'vessel', 'regionId', 'region', 'locations', 'sources', 'species', 'waterTypes', 'thin'];
const REQUIRED = ['id', 'name', 'regionId', 'region', 'locations', 'sources'];
const RESERVED_SLOTS = ['claimed', 'ownerDetails', 'reviewsSummary'];
const FORBIDDEN_FIELDS = /^(email|phone|tel|telephone|price|prices|rate|rates|rating|ratings|review|reviews|licen[cs]e|registration|owner|ownership|availability|booking|contact|audit|audit_status|verification|liveness|evidence|evidence_note|review_flag|note|notes|assembler_note|hold_reason|hold_detail|source_file|platform_id|link_original)$/i;
const forbiddenText = [/@/, /(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/, /\b\d{3}[-.]\d{4}\b/, /(?<!\d)\d{10,11}(?!\d)/, /\b(?:tel|mailto|sms):/i, /[$€£¥]\s?\d/, /\b\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|dollars?|bucks)\b/i, /[\u0000-\u001f\u007f<>]/];
const privateStrings = /audit|liveness|host blocked|scripted|evidence|review_flag|assembler|hold_reason|unaudited|official-site-confirmed|public reader|crawl/i;
const forbiddenUrl = [/@/, /[?&](?:utm_[a-z]+|fbclid|gclid|msclkid)=/i, /[\s\u0000-\u001f\u007f<>"'`\\]/];
const KINDS = {departure: 'Trip departure', base: 'Operator base', 'service-area': 'Service area', locality: 'Listed locality (not a confirmed departure)'};
const SOURCES = {official: 'Official website', marketplace: 'Marketplace listing', 'tourism-directory': 'Tourism directory listing', 'state-directory': 'State directory listing'};

// Link-destination guard: a port of the one in tests/markets-link-destinations.test.mjs (same patterns).
const guardSource = read('tests/markets-link-destinations.test.mjs');
const guardLine = name => new RegExp('^const ' + name + ' = (.*);$', 'm').exec(guardSource)?.[1];
const TXN_PATH = eval(guardLine('TXN_PATH')), TXN_HOST = eval(guardLine('TXN_HOST')), TXN_PROFILE_OK = eval(guardLine('TXN_PROFILE_OK'));
const bookingLike = url => {
  if (TXN_PROFILE_OK.test(url)) return false;
  const u = new URL(url);
  return TXN_HOST.test(u.hostname) || TXN_PATH.test(u.pathname + u.search);
};

test('every profile has exactly the allowed fields and clean text', () => {
  assert.ok(allProfiles.length > 5000);
  for (const {profile} of allProfiles) {
    const keys = Object.keys(profile);
    assert.ok(keys.every(k => ALLOWED.includes(k)), profile.id + ' fields: ' + keys);
    assert.ok(REQUIRED.every(k => keys.includes(k)), profile.id);
    assert.ok(!keys.some(k => FORBIDDEN_FIELDS.test(k) || RESERVED_SLOTS.includes(k)), profile.id + ' has a forbidden or still-empty reserved field');
    const text = [profile.name, profile.captain, profile.vessel, profile.region, ...profile.locations.map(l => l.value), ...(profile.species ?? []), ...(profile.waterTypes ?? []), ...profile.sources.map(s => s.label)].filter(v => v !== undefined);
    for (const value of text) {
      assert.ok(typeof value === 'string' && value.length > 0 && value.trim() === value, profile.id);
      for (const pattern of forbiddenText) assert.doesNotMatch(value, pattern, profile.id + ': ' + value);
      // Two trade names contain a word the private-notes check looks for.
      assert.doesNotMatch(value === profile.name ? value.replace(/\b(?:Night Crawler|Crawl Daddy)\b/, '') : value, privateStrings, profile.id);
    }
    if ('species' in profile) assert.ok(profile.species.length > 0 && new Set(profile.species).size === profile.species.length, profile.id);
    if ('waterTypes' in profile) assert.ok(profile.waterTypes.length > 0, profile.id);
    assert.ok(profile.locations.length >= 1 && profile.locations.length <= 2);
    assert.ok(profile.sources.length >= 1);
    if ('thin' in profile) assert.equal(profile.thin, true);
  }
});

test('profile data equals the public state catalog for every card (nothing added, nothing changed)', () => {
  let published = 0;
  for (const slug of slugs) {
    const c = camel(slug), cat = catalogs[slug];
    const regions = Object.fromEntries(cat[c + 'Regions'].map(r => [r.id, r.title]));
    const byId = new Map(cat[c + 'PublicListings'].map(l => [l.id, l]));
    for (const profile of states[slug].profiles) {
      const card = byId.get(profile.id);
      assert.ok(card, `${profile.id} is not a card on /${slug}`);
      assert.equal(profile.regionId, card.region);
      assert.equal(profile.region, regions[card.region]);
      assert.deepEqual(profile.locations, card.locations);       // kinds, so Trip departure only where the release says so
      assert.deepEqual(profile.sources, card.sources);
      assert.equal(profile.vessel, card.vessel);
      assert.deepEqual(profile.species, card.species?.map(id => cat[c + 'SpeciesLabels'][id]));
      assert.deepEqual(profile.waterTypes, card.waterTypes?.map(id => cat[c + 'WaterTypeLabels'][id]));
      if (profile.captain) assert.match(card.name.replace(/\s[–—]\s/, ' - '), new RegExp('^(?:Capt\\.?|Captain)\\s+' + profile.captain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' - ' + profile.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), profile.id);
      else assert.equal(profile.name, card.name);
      published++;
    }
    // cards without a page are exactly the withheld ones on this state
    const without = cat[c + 'PublicListings'].map(l => l.id).filter(id => !states[slug].profiles.some(p => p.id === id));
    assert.deepEqual(without.sort(), Object.entries(registry.withheld).filter(([, w]) => w.state === slug).map(([id]) => id).sort(), slug);
  }
  assert.equal(published, allProfiles.length);
});

test('ids are unique, registered, permanent and cannot collide with other routes', () => {
  const ids = allProfiles.map(p => p.profile.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(Object.keys(registry.profiles).sort(), [...slugs].sort());
  for (const slug of slugs) assert.deepEqual(registry.profiles[slug], states[slug].profiles.map(p => p.id), slug);
  const withheldIds = Object.keys(registry.withheld);
  assert.ok(withheldIds.every(id => !ids.includes(id)));
  assert.ok(Object.keys(registry.retired).every(id => !ids.includes(id) && !withheldIds.includes(id)));
  for (const {slug, profile} of allProfiles) {
    assert.match(profile.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    // not shaped like an Oregon or Washington profile id, and never matched by the old profile pattern
    assert.doesNotMatch(profile.id, /^(?:wa-\d{3,}|og-\d{7})/);
    assert.equal(share.isNationalProfilePath(`/${slug}/${profile.id}`), true);
    // Patch 22: a national profile is rated and claimed, so its review and share links are canonical like Oregon and Washington ones.
    assert.equal(share.canonicalProfileUrl(`/${slug}/${profile.id}`), `https://rateyourguide.com/${slug}/${profile.id}`);
  }
  // route collisions: only page.tsx, catalog.ts and the [id] route live under a market folder; oregon and washington are not markets
  for (const slug of slugs) assert.deepEqual(readdirSync('app/' + slug).sort(), ['[id]', 'catalog.ts', 'page.tsx'], slug);
  assert.ok(!slugs.includes('oregon') && !slugs.includes('washington'));
  assert.equal(share.isNationalProfilePath('/washington/wa-050'), false);
  assert.equal(share.isNationalProfilePath('/guides/og-0000001'), false);
  assert.equal(share.isNationalProfilePath('/kansas/a/b'), false);
  for (const slug of slugs) assert.ok(existsSync(`app/${slug}/[id]/page.tsx`));
  // redirects: see the retired-id tests below
});

test('held cards and probable-duplicate cards have no profile page and no link', () => {
  const published = new Set(allProfiles.map(p => p.profile.id));
  for (const [id, info] of Object.entries(registry.withheld)) {
    assert.ok(!published.has(id), id);
    assert.ok(slugs.includes(info.state), id);
    assert.match(info.reason, /^(probable duplicate cluster [CW]\d{4}|same name, locality and link host as )/, id);
    const page = read(`app/${info.state}/page.tsx`);
    assert.ok(page.includes(JSON.stringify(id)), id + ' must be in the noProfile set of /' + info.state);
  }
  // a held card is not in the catalog at all, so it cannot have a page
  assert.ok(registry.withheld['ak-cooper-landing-fish-camp-guided-fishing'] && registry.withheld['ak-cooper-landing-fishing-guide']);
});

test('no two profiles share a normalised name, locality and link host', () => {
  const norm = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
  const seen = new Map();
  for (const {profile} of allProfiles) {
    const key = [norm(profile.name + (profile.captain ?? '')), norm(profile.locations[0].value), new URL(profile.sources[0].url).hostname.replace(/^www\./, '')].join('|');
    assert.ok(!seen.has(key), `${profile.id} duplicates ${seen.get(key)}`);
    seen.set(key, profile.id);
  }
});

test('labels: location and link kinds use the released wording, departure only where the data says so', () => {
  let departures = 0;
  const {locationLabel, sourceLabel} = load('lib/national-profiles/render.tsx', {'../breadcrumbs': {breadcrumbJson: () => ''}, 'react/jsx-runtime': {}, '@/lib/canonical-share': share, ...engagementComponents});
  assert.deepEqual({...locationLabel}, KINDS);
  assert.deepEqual({...sourceLabel}, SOURCES);
  for (const {slug, profile} of allProfiles) {
    const card = catalogs[slug][camel(slug) + 'PublicListings'].find(l => l.id === profile.id);
    for (const [i, loc] of profile.locations.entries()) { assert.ok(Object.hasOwn(KINDS, loc.kind)); assert.equal(card.locations[i].kind, loc.kind); if (loc.kind === 'departure') departures++; }
    for (const source of profile.sources) assert.ok(Object.hasOwn(SOURCES, source.kind));
  }
  assert.ok(departures > 0);
});

test('a guide known from a state agency list says which list, links to a page a person can read, and claims nothing more', () => {
  const {sourceText} = load('lib/national-profiles/render.tsx', {'../breadcrumbs': {breadcrumbJson: () => ''}, 'react/jsx-runtime': {}, '@/lib/canonical-share': share, ...engagementComponents});
  assert.equal(sourceText({kind: 'state-directory', url: 'https://example.gov/', label: 'Ohio’s Lake Erie fishing guide directory'}), 'Listed in Ohio’s Lake Erie fishing guide directory');
  assert.equal(sourceText({kind: 'state-directory', url: 'https://example.gov/'}), 'State directory listing');
  assert.equal(sourceText({kind: 'marketplace', url: 'https://example.com/', label: 'Lakehead'}), 'Marketplace listing: Lakehead');
  const lists = new Map();
  let only = 0;
  for (const {profile} of allProfiles) for (const [i, source] of profile.sources.entries()) {
    if (source.kind !== 'state-directory' || !source.label) continue;
    assert.equal(i, profile.sources.length - 1, profile.id + ': the guide’s own website comes first');
    assert.match(source.label, /^(New York State|Ohio|Pennsylvania|Oklahoma|Kentucky|Maryland|New Mexico State Parks|Montana|Nevada|Connecticut)[’']s? .*directory$/, profile.id);
    assert.doesNotMatch(source.label, /verif|licen[cs]|endors|permit|approved/i, profile.id);
    assert.doesNotMatch(source.url, /export\.csv|accessType=DOWNLOAD|\.(?:csv|json|xlsx?)(?:$|\?)/i, profile.id);
    assert.equal(lists.get(source.url) ?? source.label, source.label, 'one page, one name');
    lists.set(source.url, source.label);
    if (profile.sources.length === 1) { only++; assert.equal(profile.thin, undefined, profile.id); }
    // The list gives a mailing town only: the card keeps that label and is not filed under a fishing region.
    if (profile.sources.length === 1 && profile.locations[0].kind === 'locality') assert.match(profile.region, /^Other /, profile.id);
  }
  assert.equal(lists.size, 11);
  assert.ok(only > 800); // 894 after release 62 gave 108 of these guides a link to their own site
});

test('every link passes the link-destination guard and is https without tracking', () => {
  let n = 0;
  for (const {profile} of allProfiles) for (const source of profile.sources) {
    n++;
    assert.ok(source.url.startsWith('https://'), profile.id);
    assert.equal(bookingLike(source.url), false, profile.id + ' ' + source.url);
    for (const pattern of forbiddenUrl) assert.doesNotMatch(source.url, pattern, profile.id);
  }
  assert.ok(n >= 5667);
});

test('thin profiles (no species, marketplace links only) are noindex and out of the sitemap; all others are in it', () => {
  const thin = allProfiles.filter(p => !p.profile.species && p.profile.sources.every(s => s.kind === 'marketplace'));
  assert.deepEqual(allProfiles.filter(p => p.profile.thin).map(p => p.profile.id), thin.map(p => p.profile.id));
  const expected = allProfiles.filter(p => !p.profile.thin).map(p => `/${p.slug}/${p.profile.id}`);
  assert.deepEqual(sitemapPaths, expected);
  assert.equal(new Set(sitemapPaths).size, sitemapPaths.length);
  assert.equal(index.length, allProfiles.length);
  assert.equal(index.filter(row => !row.indexable).length, thin.length);
});

const jsx = {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props})};
const breadcrumbs = load('lib/breadcrumbs.ts', {'./canonical-share': share});
const render = load('lib/national-profiles/render.tsx', {'../breadcrumbs': breadcrumbs, 'react/jsx-runtime': jsx, '@/lib/canonical-share': share, ...engagementComponents});
const collect = root => { const found = []; const visit = node => { if (node == null || typeof node === 'boolean') return; if (Array.isArray(node)) return node.forEach(visit); if (typeof node === 'object' && node.type) { found.push(node); visit(node.props?.children); } }; visit(root); return found; };
const flat = v => Array.isArray(v) ? v.map(flat).join('') : typeof v === 'object' && v ? flat(v.props?.children) : v == null || typeof v === 'boolean' ? '' : String(v);

test('every profile renders lean: facts only, labelled links, breadcrumb, no form, no script but one BreadcrumbList; rating and claim are one engagement slot', () => {
  for (const {slug, state, profile} of allProfiles) {
    const data = states[slug];
    const nodes = collect(render.ProfilePage({data, profile, env: {}}));
    // Patch 22: rating and claiming are the client components in this one slot, keyed to the card (jurisdiction US).
    assert.deepEqual(nodes.filter(n => n.type === render.ProfileEngagement).map(n => [n.props.profile.id, n.props.path]), [[profile.id, `/${slug}/${profile.id}`]], profile.id);
    assert.deepEqual(nodes.filter(n => n.type === 'p' && n.props.className === 'lead').map(n => flat(n.props.children)), profile.captain ? ['Captain: ' + profile.captain] : [], profile.id);
    const text = nodes.filter(n => n.type === 'p').map(n => flat(n.props.children));
    assert.deepEqual(nodes.filter(n => n.type === 'h1').map(n => flat(n.props.children)), [profile.name], profile.id);
    assert.equal(nodes.some(n => ['form', 'button', 'input', 'select', 'textarea', 'iframe', 'img', 'style'].includes(n.type)), false, profile.id);
    assert.deepEqual(nodes.filter(n => n.type === 'script').map(n => n.props.type), ['application/ld+json']);
    const ld = JSON.parse(nodes.find(n => n.type === 'script').props.dangerouslySetInnerHTML.__html);
    assert.equal(ld['@type'], 'BreadcrumbList');
    assert.deepEqual(ld.itemListElement.map(i => i.name), ['Home', 'States', state, profile.name]);
    assert.equal(ld.itemListElement[3].item, 'https://rateyourguide.com/' + slug + '/' + profile.id);
    assert.deepEqual(Array.from(nodes.find(n => n.type === 'ol').props.children, li => flat(li.props.children)), ['Home', 'States', state, profile.name]);
    // lines: exactly the card's own facts, nothing empty, no placeholders
    const facts = collect(nodes.find(n => n.type === 'article').props.children).filter(n => n.type === 'p' && n.props.className !== 'catalog-links').map(n => flat(n.props.children));
    assert.deepEqual(facts, [
      ...profile.locations.map(l => KINDS[l.kind] + ': ' + l.value), 'Region: ' + profile.region + ', ' + state,
      ...(profile.vessel ? ['Vessel: ' + profile.vessel] : []),
      ...(profile.species ? ['Species listed on the linked page: ' + profile.species.join(', ')] : []),
      ...(profile.waterTypes ? ['Water types listed on the linked page: ' + profile.waterTypes.join(', ')] : []),
    ], profile.id);
    const links = nodes.filter(n => n.type === 'a' && n.props.rel === 'noreferrer');
    assert.deepEqual(links.map(n => n.props.href), profile.sources.map(s => s.url), profile.id);
    assert.deepEqual(links.map(n => flat(n.props.children)), profile.sources.map(s => s.kind === 'state-directory' && s.label ? 'Listed in ' + s.label : SOURCES[s.kind] + (s.label ? ': ' + s.label : '')), profile.id);
    const internal = nodes.filter(n => n.type === 'a' && n.props.rel !== 'noreferrer').map(n => n.props.href);
    assert.deepEqual(internal, ['/', '/states', '/' + slug, engagementComponents['../state-areas'].regionHref(slug, profile.regionId), '/' + slug, `/search?scope=${slug}`, '/states'], profile.id);
    const all = nodes.map(n => flat(n.props.children)).join(' | ');
    // The scan covers the template's own words; the operator's own name, vessel and place are theirs, not our claim.
    const ours = [profile.name, profile.captain, profile.vessel, ...profile.locations.map(l => l.value), profile.region, state, ...(profile.species ?? []), ...(profile.waterTypes ?? []), ...profile.sources.map(s => s.label)].filter(Boolean).reduce((t, v) => t.split(v).join(' '), all);
    assert.doesNotMatch(ours, /not provided|unknown|n\/a|placeholder|undefined|null|\[object/i, profile.id);
    assert.doesNotMatch(ours, /\b(licen[cs]e[sd]?|registration|owner|subscri|reviews?|rating|price|availability|book now|phone|e-?mail|contact us|audited|checkout)\b/i, profile.id);
    assert.ok(text.includes('Inclusion is not an endorsement or verification.'));
    assert.equal(text.includes(render.speciesNote), Boolean(profile.species || profile.waterTypes), profile.id);
    assert.equal(nodes.find(n => n.type === 'main').props['data-claimed'], undefined);
  }
});

test('reserved optional slots render nothing until populated', () => {
  const {slug, profile} = allProfiles.find(p => p.profile.species);
  const data = states[slug];
  const base = collect(render.ProfilePage({data, profile, env: {}})).length;
  const withSlots = collect(render.ProfilePage({data, env: {}, profile: {...profile, claimed: true, ownerDetails: [{label: 'Trip length', value: 'Half day'}], reviewsSummary: {text: 'Read reviews', href: '/x'}}}));
  assert.ok(withSlots.length > base);
  assert.equal(withSlots.find(n => n.type === 'main').props['data-claimed'], 'true');
  assert.equal(collect(render.ProfilePage({data, env: {}, profile: {...profile, ownerDetails: []}})).length, base);
});

test('metadata: canonical path, noindex only on thin profiles', () => {
  for (const {slug, profile} of allProfiles) {
    const meta = render.profileMetadata(states[slug], profile);
    assert.equal(meta.alternates.canonical, `https://rateyourguide.com/${slug}/${profile.id}`);
    assert.equal(meta.openGraph.url, meta.alternates.canonical);
    assert.equal(meta.openGraph.title, meta.title);
    assert.equal(meta.twitter.title, meta.title);
    assert.equal(meta.robots.index, !profile.thin, profile.id);
    assert.equal(meta.robots.follow, true);
    assert.ok(meta.title.includes(profile.name) && meta.title.endsWith('Rate Your Guide'));
    assert.ok(meta.description.length < 400);
    const place = profile.locations[0];
    const role = place.kind === 'locality' ? 'Listed locality' : render.locationLabel[place.kind];
    assert.ok(meta.description.includes(role + ' — ' + place.value + '.'), profile.id);
    // Keep checking all places. Only Price in this precise county list is a proper name.
    const copy = meta.description.replace(profile.name, '');
    const county = 'Service area — Vilas, Oneida, Price, and Iron counties, WI.';
    if (profile.id === 'wi-musky-guide-simmons') assert.ok(copy.includes(county));
    assert.doesNotMatch(profile.id === 'wi-musky-guide-simmons' ? copy.replace(county, '') : copy, /licen|review|rating|price|book/i);
  }
});

test('state pages link the card name to the profile, except withheld cards', () => {
  for (const slug of slugs) {
    const page = read(`app/${slug}/page.tsx`);
    // Patch 18: the link is written once, in the shared component, from the page's slug; each page still names its withheld cards.
    assert.ok(read('components/StatePage.tsx').includes('<a href={`/${slug}/${listing.id}`}>{listing.name}</a>'), slug);
    assert.ok(page.includes(`<StatePage slug="${slug}"`) && page.includes('noProfile={[...noProfile]}'), slug);
    assert.ok(page.includes('const noProfile = new Set<string>('), slug);
  }
});

test('profiles-index.json has the documented shape and matches the data', () => {
  const macro = json('lib/national-profiles/macro-regions.json');
  assert.deepEqual(macro.macro_regions, ['Pacific Northwest', 'California', 'Alaska', 'Hawaii', 'Mountain West', 'Southwest', 'Great Plains', 'Great Lakes & Midwest', 'Gulf Coast', 'Southeast Atlantic', 'Mid-Atlantic', 'New England']);
  assert.equal(Object.keys(macro.states).length, 50);
  assert.ok(Object.values(macro.states).every(m => macro.macro_regions.includes(m)));
  assert.deepEqual([macro.states.Washington, macro.states.Oregon, macro.states.Idaho], ['Pacific Northwest', 'Pacific Northwest', 'Pacific Northwest']);
  const keys = ['id', 'url', 'path', 'name', 'service_name', 'state', 'state_slug', 'region', 'macro_region', 'location_label', 'location_value', 'locations', 'species', 'water_types', 'link_kinds', 'indexable'];
  const byId = new Map(allProfiles.map(p => [p.profile.id, p]));
  for (const row of index) {
    const {slug, state, profile} = byId.get(row.id);
    assert.deepEqual(Object.keys(row).filter(k => k !== 'vessel' && k !== 'captain'), keys, row.id);
    assert.equal(row.url, 'https://rateyourguide.com/' + slug + '/' + row.id);
    assert.equal(row.state, state); assert.equal(row.macro_region, macro.states[state]);
    assert.equal(row.name, profile.name); assert.equal(row.region, profile.region);
    assert.deepEqual(row.species, profile.species ?? []); assert.deepEqual(row.water_types, profile.waterTypes ?? []);
    // service_name is the business name whenever the card name is a business (the card name itself for most cards); captain only when known
    assert.equal(row.service_name === null, 'captain' in row && row.captain === row.name, row.id);
    if (row.service_name !== null) assert.equal(row.service_name, profile.name, row.id);
    if (profile.captain) assert.equal(row.captain, profile.captain, row.id);
    assert.ok(['Trip departure', 'Operator base', 'Service area', 'Listed locality'].includes(row.location_label));
    assert.ok(row.link_kinds.length >= 1 && row.link_kinds.every(k => Object.values(SOURCES).includes(k)));
    for (const pattern of forbiddenText) assert.doesNotMatch(JSON.stringify(row), pattern, row.id);
  }
});

test('profile routes prebuild nothing and render only registered ids', async () => {
  let rendered = 0;
  for (const slug of slugs) {
    const data = states[slug];
    const route = load(`app/${slug}/[id]/page.tsx`, {
      'next/navigation': {notFound: () => { throw new Error('404'); }},
      [`@/lib/national-profiles/data/${slug}.json`]: data,
      '@/lib/national-profiles/render': render,
      '@/lib/national-profiles/types': {},
      'react/jsx-runtime': jsx,
    });
    assert.equal(route.generateStaticParams().length, 0, slug);          // nothing prebuilt
    assert.notEqual(route.dynamicParams, false, slug);                    // ids not listed at build are still served (then cached)
    assert.equal(route.revalidate, 600, slug);
    for (const bad of ['no-such-id', 'wa-050', ...Object.keys(registry.withheld).filter(id => registry.withheld[id].state === slug), ...Object.keys(registry.retired).filter(id => registry.retired[id].state === slug)]) {
      await assert.rejects(route.default({params: Promise.resolve({id: bad})}), /404/, slug + '/' + bad);
      await assert.rejects(route.generateMetadata({params: Promise.resolve({id: bad})}), /404/, slug + '/' + bad);
    }
    const first = data.profiles[0];
    const element = await route.default({params: Promise.resolve({id: first.id})});
    assert.equal(element.type, render.ProfilePage);
    assert.equal(element.props.profile.id, first.id);
    assert.equal((await route.generateMetadata({params: Promise.resolve({id: first.id})})).alternates.canonical, `https://rateyourguide.com/${slug}/${first.id}`);
    rendered++;
  }
  assert.equal(rendered, 48);
});

// ---- retired ids: a merged card redirects with a real 301, a held card with no keeper is a 404 -------------------------
const redirectsFile = json('lib/national-profiles/profile-redirects.json');
const directoryRegistrations = new Set(json('lib/oregon-guides.json').map(g => g.registration));
const retiredWithKeeper = Object.entries(registry.retired).filter(([, r]) => r.redirect);
const retiredGone = Object.entries(registry.retired).filter(([, r]) => !r.redirect);

test('retired ids: every published id that became a held card is registered, and redirects exactly when it has a keeper', () => {
  assert.equal(registry.version, 2);
  // 7 published profiles became held cards in assembly pass 11: four have a keeper, three have none. Release 63 removed hi-hawaii-sports-events-and-adventures (only link became a gambling site): no keeper, so a 404
  const publishedThenHeld = Object.entries(registry.retired).filter(([, r]) => /^(duplicate-of:|third audit hold)/.test(r.reason) && !/^was withheld/.test(r.reason));
  assert.equal(publishedThenHeld.length, 40);
  assert.equal(retiredWithKeeper.length, 37);
  assert.deepEqual(retiredGone.filter(([, r]) => !/^was withheld/.test(r.reason)).map(([id]) => id).sort(), ['ak-alaskan-nw-adventures', 'ak-fishing-with-larry', 'ak-outdoors-international', 'al-mobile-bay-charters', 'fl-gobblers-lodge', 'fl-kawtours', 'fl-osprey-charters', 'fl-reel-eazy-charter', 'fl-ripple-effect-ecotours-1275', 'fl-seahawk-yacht-charters', 'hi-hawaii-sports-events-and-adventures', 'ks-b-r-guide-service', 'ks-level-creek-outfitters', 'ks-old-school-guide-service', 'ky-salt-river-boys-guide-service', 'la-hopedale-delacroix-inshore-fishing-charters', 'mi-first-class-excursions', 'mn-hawthornes-guide-service', 'nd-nick-s-devils-lake-guide-service', 'nm-faithful-pursuits', 'ny-brent-azaert', 'ny-harders-charters', 'ny-no-time-charters', 'ny-quality-adventures-inc', 'ny-reel-easy-charters', 'ny-the-catskill-angler', 'oh-east-point-ice-charters', 'sc-aquasafaris-inshore-offshore-fishing', 'sc-pirates-of-port-royal-charters', 'sc-port-city-charters', 'sc-tide-ride-charters', 'tx-captain-hollis-forresters-guide-service', 'tx-riddles-guide-service', 'ut-epic-recreation', 'ut-utah-fly-guides', 'wv-women-wine-waders']);
  assert.deepEqual(redirectsFile.redirects.map(r => r.from).sort(), retiredWithKeeper.map(([id, r]) => `/${r.state}/${id}`).sort());
  const expected = {
    '/alaska/ak-alaska-salmon-guides': '/alaska/ak-alaska-salmon-guide',
    '/alabama/al-guntersville-fishing-guide': '/alabama/al-shane-ellis-guide-service',
    '/alabama/al-summer-hunter-charters': '/alabama/al-summer-hunter-offshore-fishing-charters',
    '/arkansas/ar-hooked-on-fishing': '/arkansas/ar-hooked-on-fishing-guide-services',
    '/california/ca-delta-striper-fishing': '/california/ca-championship-sportfishing-outfitters',
    '/colorado/co-blue-mesa-fishing': '/colorado/co-sport-fish-colorado',
    '/colorado/co-finesse-angler': '/colorado/co-finesse-angler-guide-service',
    '/florida/fl-daytona-beach-fishing-charter-3354': '/florida/fl-new-smyrna-beach-fishing-charter',
    '/florida/fl-mosquito-lagoon-fishing-charters': '/florida/fl-daytona-beach-fishing-charters-with-capt-billy-rotne',
    '/florida/fl-mosquito-lagoon-sight-fishing-charters': '/florida/fl-florida-inshore-fishing-charters',
    '/florida/fl-ponce-inlet-fishing-charters-3357': '/florida/fl-daytona-beach-fishing-charters-with-capt-billy-rotne',
    '/georgia/ga-bait-shack-water-sports': '/georgia/ga-lake-lanier-fishing',
    '/georgia/ga-carters-lake-fishing-charters': '/georgia/ga-first-bite-guide-service',
    '/hawaii/hi-kona-sea-adventures': '/hawaii/hi-kraken-fish',
    '/florida/hook-1-charters': '/florida/fly-fish-for-tarpon',
    '/idaho/id-rubicon-s-s-river-outfitters': '/idaho/id-s-s-river-outfitters',
    '/illinois/il-crappie-predator-guide-service': '/illinois/il-rend-lake-fishing-guides',
    '/illinois/il-jawz-on-charter-services': '/illinois/il-jawzon-fishing-charters',
    '/kentucky/ky-cumberland-trout-fishing-guide-service': '/kentucky/ky-cumberland-trout-guide',
    '/kentucky/ky-weakleys-guide-service': '/kentucky/ky-brad-weakleys-guide-service',
    '/louisiana/la-fishing-toms-guide-service': '/louisiana/la-calcasieu-rod-gun',
    '/michigan/mi-fish-frankfort': '/michigan/mi-chromeseekers',
    '/minnesota/mn-j-rev-outdoors-llc': '/minnesota/mn-j-rev-outdoors-guide-service',
    '/nevada/nv-pyramid-lake-fishing-trips': '/nevada/nv-lake-tahoe-fishing-trips',
    '/new-york/ny-justy-joe-charters-guide-service': '/new-york/ny-justy-joe-fishing-charters',
    '/new-york/ny-nyc-fishing-boat': '/new-york/ny-marilyn-jean-fishing',
    '/rhode-island/ri-captain-sheriff-s-fishing-charters': '/rhode-island/ri-fishing-charters-ri',
    '/tennessee/tn-south-holston-fly-fishing-company': '/tennessee/tn-river-run-angling',
    '/texas/tx-lake-buchanan-guide': '/texas/tx-captain-john-youngs-fishing-for-stripers-guide-service',
    '/texas/tx-neches-sabine-guide-services': '/texas/tx-captain-randys-guide-service',
    '/utah/ut-park-city-fly-fishing-company': '/utah/ut-utah-pro-fly-fishing',
    '/wisconsin/wi-hunter-charters-jedi-sportfishing': '/wisconsin/wi-hunters-charters',
    '/illinois/il-3-pound-fishing': '/illinois/il-3-pound-fishing-guide-service-lake-of-egypt',
    '/hawaii/hi-deep-sea-fishing-kauai': '/hawaii/hi-captain-js-deep-sea-fishing-kauai',
    '/idaho/id-boise-river-guides': '/guides/og-0000924',
    '/idaho/id-idaho-angler': '/guides/og-0000939',
    '/oklahoma/ok-book-n-hook-fishing-guide-catfish': '/missouri/mo-book-n-hook-fishing-guide-walleye',
  };
  assert.deepEqual(Object.fromEntries(redirectsFile.redirects.map(r => [r.from, r.to])), expected);
  for (const r of redirectsFile.redirects) assert.equal(r.status, 301);
});

test('every redirect lands on a live page: a published profile or a registered directory profile, never a chain, a loop or a retired id', () => {
  const published = new Set(allProfiles.map(p => `/${p.slug}/${p.profile.id}`));
  const sources = new Set(redirectsFile.redirects.map(r => r.from));
  assert.equal(sources.size, redirectsFile.redirects.length);
  for (const {from, to} of redirectsFile.redirects) {
    assert.notEqual(from, to);
    assert.ok(!sources.has(to), from + ' redirects to another redirect');
    assert.ok(!published.has(from), from + ' is still a published profile');
    if (to.startsWith('/guides/')) {
      assert.match(to, /^\/guides\/og-\d{7}$/);
      assert.ok(directoryRegistrations.has('OG.' + to.slice('/guides/og-'.length)), to + ' is not a registered directory profile');
      assert.doesNotThrow(() => share.canonicalProfileUrl(to));
    } else assert.ok(published.has(to), from + ' -> ' + to + ' is not a published profile');
  }
});

test('retired ids are out of every public list: no page, no card link, not in the sitemap, not in the search index', () => {
  const publishedIds = new Set(allProfiles.map(p => p.profile.id));
  const sitemapSet = new Set(sitemapPaths);
  const indexIds = new Set(index.map(row => row.id));
  const catalogIds = new Set(slugs.flatMap(slug => catalogs[slug][camel(slug) + 'PublicListings'].map(l => l.id)));
  for (const [id, r] of Object.entries(registry.retired)) {
    assert.ok(slugs.includes(r.state), id);
    assert.ok(!publishedIds.has(id) && !indexIds.has(id) && !catalogIds.has(id), id + ' is still a card or a profile');
    assert.ok(!sitemapSet.has(`/${r.state}/${id}`), id);
    assert.ok(!read(`app/${r.state}/page.tsx`).includes(JSON.stringify(id)), id + ' is still named on its state page');
    assert.ok(typeof r.reason === 'string' && r.reason.length > 0, id);
  }
  for (const {to} of redirectsFile.redirects) assert.ok(!registry.retired[to.split('/')[2]], to);
});

test('middleware: a retired id with a keeper answers 301 to the keeper, a retired id without one is left to the route (404), nothing else is touched', () => {
  const calls = [];
  const fakeResponse = extra => ({headers: {set() {}}, ...extra});
  const nextServer = {NextResponse: {next: () => fakeResponse({kind: 'next'}), redirect: (url, status) => { calls.push([String(url), status]); return fakeResponse({kind: 'redirect', url: String(url), status}); }}};
  const redirects = load('lib/national-profiles/redirects.ts', {'./profile-redirects.json': redirectsFile});
  assert.equal(redirects.PROFILE_REDIRECT_STATUS, 301);
  const mw = load('middleware.ts', {'next/server': nextServer, './lib/canonical-share': load('lib/canonical-share.ts', {}, {process: {env: {VERCEL_ENV: 'production'}}}), './lib/national-profiles/redirects': redirects, './lib/home-redirect': load('lib/home-redirect.ts'), './lib/legacy-host-redirect': {LEGACY_HOST_REDIRECT_STATUS: 308, legacyHostRedirectUrl: () => undefined}, './lib/retired-pages': load('lib/retired-pages.ts')}, {URL});
  const request = (pathname, search = '') => ({nextUrl: {pathname, search}, url: 'https://rateyourguide.com' + pathname + search, headers: {get: () => 'rateyourguide.com'}});
  for (const {from, to} of redirectsFile.redirects) {
    const res = mw.middleware(request(from));
    assert.equal(res.kind, 'redirect', from);
    assert.equal(res.status, 301, from);
    assert.equal(res.url, 'https://rateyourguide.com' + to, from);
  }
  assert.equal(mw.middleware(request('/idaho/id-boise-river-guides', '?utm_source=x')).url, 'https://rateyourguide.com/guides/og-0000924');
  for (const [id, r] of retiredGone) assert.equal(mw.middleware(request(`/${r.state}/${id}`)).kind, 'next', id); // the route answers 404
  for (const path of ['/', '/kansas', '/kansas/ks-flint-oak', '/guides/og-0000924', '/washington/wa-144']) assert.equal(mw.middleware(request(path)).kind, 'next', path);
  assert.equal(calls.length, redirectsFile.redirects.length + 1);
});

test('profile snippets retain location roles and complete source labels on long lists', () => {
  const labels = {base: 'Operator base', departure: 'Trip departure', locality: 'Listed locality', 'service-area': 'Service area'};
  for (const [kind, label] of Object.entries(labels)) {
    const {slug, profile} = allProfiles.find(({profile}) => profile.locations[0].kind === kind && profile.species?.length && profile.name.length < 30);
    const meta = render.profileMetadata(states[slug], profile);
    assert.ok(meta.description.includes(label + ' — ' + profile.locations[0].value));
    if (kind !== 'departure') assert.ok(!meta.description.includes('Trip departure —'));
  }
  const {slug, profile} = allProfiles.find(({profile}) =>
    profile.species?.join(', ').length > 220 && profile.name.length + profile.locations[0].value.length < 55);
  const meta = render.profileMetadata(states[slug], profile);
  assert.ok(meta.description.length <= 160);
  assert.ok(meta.description.includes('The linked page lists ' + profile.species[0]));
  const bare = render.profileMetadata(states[slug], {...profile, species: [], waterTypes: []});
  assert.ok(!bare.description.includes('The linked page lists'));
});
