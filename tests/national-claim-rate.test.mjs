// Patch 22: national profile cards (jurisdiction US, sourceId = card id) can be rated, found by name, and claimed.
// Run from the repository root:  node --test tests/national-claim-rate.test.mjs
import * as ratingBreakdown from '../lib/backend-launch/rating-breakdown.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as featureModel from '../lib/trip-features/model.mjs';
import * as reviewSpecies from '../lib/guide-offerings/review-species.mjs';
import * as search from '../lib/national-profiles/search.mjs';
import {validate} from '../lib/backend-launch/validation.mjs';
import {handleLaunch} from '../lib/backend-launch/handler.mjs';
import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
function load(path, imports = {}, globals = {}) {
  const code = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}, fileName: path}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, URL, URLSearchParams, ...globals, require: key => { assert.ok(Object.hasOwn(imports, key), path + ': unexpected dependency ' + key); return imports[key]; }});
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const jsx = {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
const collect = root => { const found = []; const visit = node => { if (node == null || typeof node === 'boolean') return; if (Array.isArray(node)) return node.forEach(visit); if (typeof node === 'object' && node.type) { found.push(node); visit(node.props?.children); } }; visit(root); return found; };
const flat = v => Array.isArray(v) ? v.map(flat).join('') : typeof v === 'object' && v ? flat(v.props?.children) : v == null || typeof v === 'boolean' ? '' : String(v);

const share = load('lib/canonical-share.ts', {}, {process: {env: {}}});
const index = json('lib/national-profiles/profiles-index.json');
const registry = json('lib/national-profiles/profile-ids.json');
const alabama = json('lib/national-profiles/data/alabama.json');
const seaHunter = alabama.profiles.find(profile => profile.id === 'al-sea-hunter');
const seaHunterPath = '/alabama/al-sea-hunter';

// ---- national profile page: Rate + Claim, jurisdiction US -------------------------------------------------------------
function ClaimProfile() { return null; }
function ClaimCallout() { return null; }
const calloutModel = load('components/launch/claim-callout-model.ts');
function GuideEngagement() { return null; }
function ProfileSharing() { return null; }
function PublicBookingLink() { return null; }
function PremiumBookingEditor() { return null; }
function FoundingCaptainClaimDetails() { return null; }
function GuidePhotos() { return null; }
function GuidePhotoEditor() { return null; }
function CaptainTripsEditor() { return null; }
function CaptainTripCards() { return null; }
function GuideAmenitiesLine() { return null; }
function ProfileConfirmationBadge() { return null; }
function SaveGuideButton() { return null; }
const pending = load('lib/national-profiles/pending-engagement.ts');
const ownerExtras = {'@/lib/national-profiles/pending-engagement': pending, '@/components/SaveGuideButton': {__esModule: true, default: SaveGuideButton}, '@/components/launch/CaptainTripsEditor': {CaptainTripsEditor}, '@/components/CaptainTripCards': {__esModule: true, default: CaptainTripCards},
  '@/components/GuideAmenitiesLine': {__esModule: true, default: GuideAmenitiesLine},
  '@/components/launch/ProfileConfirmationBadge': {__esModule: true, default: ProfileConfirmationBadge},
  '@/components/launch/PremiumBooking': {PublicBookingLink, PremiumBookingEditor},
  '@/components/launch/FoundingCaptainOffer': {FoundingCaptainClaimDetails}, '@/components/launch/GuidePhotos': {GuidePhotos, GuidePhotoEditor},
  '@/lib/guide-premium/flags': {premiumPilotEnabled: env => env.RMG_PREMIUM_BOOKING_ENABLED === 'true'},
  '@/lib/guide-premium/profile-controls': {premiumProfileControls: (replies, env) => ({checkoutEnabled: env.RMG_PREMIUM_CHECKOUT === 'true', portalEnabled: false, repliesEnabled: replies, searchEnabled: false})}};
const render = load('lib/national-profiles/render.tsx', {
  '../guide-finder/operator-facts': {profileWebsiteFacts: () => []}, '../guide-finder/pilot-operator-facts': {operatorFacts: () => undefined},
  '../breadcrumbs': load('lib/breadcrumbs.ts', {'./canonical-share': share}), 'react/jsx-runtime': jsx,
  '@/components/launch/ClaimProfile': {ClaimProfile}, '@/components/launch/ClaimCallout': {ClaimCallout}, '@/components/launch/claim-callout-model': calloutModel, '@/components/launch/GuideEngagement': {GuideEngagement}, '@/components/launch/ProfileSharing': {ProfileSharing}, ...ownerExtras,
});
const engagement = env => render.ProfileEngagement({profile: seaHunter, path: seaHunterPath, env});

test('patch 37: a national card shows "I’m <name> — claim this profile" under its name, hidden when the card is marked claimed', () => {
  const on = {NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true'};
  const page = collect(render.ProfilePage({data: alabama, profile: seaHunter, env: on}));
  const h1 = page.findIndex(node => node.type === 'h1');
  const callout = page.find(node => node.type === ClaimCallout);
  assert.ok(callout && page.indexOf(callout) > h1 && page.indexOf(callout) < page.findIndex(node => node.type === render.ProfileEngagement));
  assert.deepEqual(plain(callout.props), {jurisdiction: 'US', sourceId: 'al-sea-hunter', profilePath: seaHunterPath,
    ...plain(calloutModel.nationalClaimName(seaHunter)), claimed: false});
  const claimed = collect(render.ProfilePage({data: alabama, profile: {...seaHunter, claimed: true}, env: on})).find(node => node.type === ClaimCallout);
  assert.equal(claimed.props.claimed, true);
  assert.equal(collect(render.ProfilePage({data: alabama, profile: seaHunter, env: {}})).some(node => node.type === ClaimCallout), false);
});

test('a national profile renders the rating flow with the claim section, keyed to (US, card id)', () => {
  const page = collect(render.ProfilePage({data: alabama, profile: seaHunter, env: {}}));
  const slot = page.find(node => node.type === render.ProfileEngagement);
  assert.ok(slot, 'the engagement slot is on the page');
  assert.ok(page.indexOf(slot) < page.findIndex(node => node.type === 'article'), 'rating comes before the key facts');
  assert.deepEqual(plain(render.profileSource(seaHunter)), {jurisdiction: 'US', sourceId: 'al-sea-hunter'});

  const live = engagement({NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_INSTANT_REVIEWS_ENABLED: 'true', RMG_TRIP_FEATURES_ENABLED: 'true'});
  assert.equal(live.type, GuideEngagement);
  assert.deepEqual(plain(live.props.source), {jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.equal(live.props.profilePath, seaHunterPath);
  assert.equal(live.props.compactProfile, true, 'compact profile: rating summary plus the primary "Rate <name>" action, as on Oregon profiles');
  assert.equal(live.props.guideName, 'Sea Hunter');
  assert.equal(live.props.instantPublication, true);
  assert.equal(live.props.tripFeaturesEnabled, true);
  assert.equal(live.props.namedWatersEnabled, false, 'the Oregon/Washington water picker stays off');
  const claim = live.props.children;
  assert.equal(claim.type, ClaimProfile);
  assert.deepEqual({jurisdiction: claim.props.jurisdiction, sourceId: claim.props.sourceId, profilePath: claim.props.profilePath},
    {jurisdiction: 'US', sourceId: 'al-sea-hunter', profilePath: seaHunterPath});
  assert.equal(claim.props.photoEditor ?? claim.props.premiumEditor ?? claim.props.approvedEditor, undefined, 'photo and Premium switches off: only the free claim; the trip editor is not offered for a national card');

  const noClaims = engagement({NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true'});
  assert.equal(noClaims.type, GuideEngagement);
  assert.equal(noClaims.props.children, false, 'no claim section while claims are switched off');

  const closed = collect(engagement({NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true'}));
  const sharing = closed.find(node => node.type === ProfileSharing);
  assert.equal(sharing.props.profilePath, seaHunterPath);
  assert.equal(sharing.props.primaryAction.type, 'button');
  assert.equal(sharing.props.primaryAction.props.disabled, true);
  assert.equal(flat(sharing.props.primaryAction.props.children), 'Rate Sea Hunter');
  assert.ok(closed.some(node => node.type === 'p' && flat(node.props.children) === 'Review submissions are closed.'));
  assert.equal(closed.find(node => node.type === ClaimProfile)?.props.jurisdiction, 'US', 'claiming does not wait for reviews');
});

test('the profile path is canonical and keeps rate and claim intents through sign-in', () => {
  assert.equal(share.canonicalProfileUrl(seaHunterPath), 'https://rateyourguide.com/alabama/al-sea-hunter');
  assert.equal(share.canonicalReviewRequestUrl(seaHunterPath), 'https://rateyourguide.com/alabama/al-sea-hunter?intent=review#write-review');
  assert.equal(share.guideAuthRedirectPath(`${seaHunterPath}?intent=review#write-review`, seaHunterPath), `${seaHunterPath}?intent=review`);
  assert.equal(share.guideAuthRedirectPath(`${seaHunterPath}?intent=claim#claim-profile`, seaHunterPath), `${seaHunterPath}?intent=claim`);
  assert.equal(share.guideAuthRestoredPath(seaHunterPath, '?intent=claim', '', seaHunterPath), `${seaHunterPath}?intent=claim#claim-profile`);
  assert.equal(share.safeGuideReturnTo(`${seaHunterPath}?intent=claim#claim-profile`, seaHunterPath), `${seaHunterPath}?intent=claim#claim-profile`);
  assert.equal(share.guideAuthRestoredPath('/alabama/al-zekes-lady', '?intent=claim', '', seaHunterPath), null);
  assert.throws(() => share.canonicalProfileUrl('/oregon/al-sea-hunter'));
  assert.throws(() => share.canonicalProfileUrl('/alabama/Al_Sea'));
  // Oregon and Washington are unchanged.
  assert.equal(share.guideAuthRedirectPath('/washington/wa-001?intent=claim', '/washington/wa-001'), '/washington/wa-001');
});

// ---- launch client: US is a valid guide identity --------------------------------------------------------------------------
const model = load('components/launch/submission-model.ts');
const trip = load('components/launch/trip-responses.ts', {'../../lib/guide-offerings/review-species.mjs': reviewSpecies});
const launch = load('lib/launch-client.ts', {'./backend-launch/rating-breakdown.mjs': ratingBreakdown, './trip-features/waters.mjs': waterCatalog, './trip-features/model.mjs': featureModel, '@/components/launch/submission-model': model, '@/components/launch/trip-responses': trip}, {fetch: () => { throw Error('unexpected network'); }});
const uuid = '10000000-0000-4000-8000-000000000022';
const response = data => ({ok: true, json: async () => data});

test('launch-client validSource accepts US card ids and keeps Oregon/Washington rules', () => {
  for (const source of [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}, {jurisdiction: 'US', sourceId: 'ak-homer-halibut-hunters'}, {jurisdiction: 'OR', sourceId: 'OG.0002254'}, {jurisdiction: 'WA', sourceId: 'wa-123'}])
    assert.equal(launch.validSource(source), true, JSON.stringify(source));
  for (const source of [{jurisdiction: 'US', sourceId: 'AL-Sea-Hunter'}, {jurisdiction: 'US', sourceId: 'al sea hunter'}, {jurisdiction: 'US', sourceId: ''}, {jurisdiction: 'US', sourceId: 'a'.repeat(101)}, {jurisdiction: 'CA', sourceId: 'al-sea-hunter'}, {jurisdiction: 'us', sourceId: 'al-sea-hunter'}])
    assert.equal(launch.validSource(source), false, JSON.stringify(source));
  for (const ids of Object.values(registry.profiles)) for (const id of ids) assert.equal(launch.validSource({jurisdiction: 'US', sourceId: id}), true, id);
});

test('launch-client sends US identities to every rate and claim operation and reads US submissions', async () => {
  const requests = [];
  let next = {};
  const client = launch.createLaunchClient({enabled: true, getAccessToken: async () => 'token', fetcher: async (_url, init) => { requests.push(JSON.parse(init.body)); return response(next); }});
  const source = {jurisdiction: 'US', sourceId: 'al-sea-hunter'};
  next = {available: true};
  assert.equal(await client.reviewWriteAvailability(source), true);
  assert.equal(await client.claimAvailability(source), true);
  next = {status: 'none'};
  assert.equal(await client.claimStatus(source), 'none');
  next = {id: uuid, status: 'pending'};
  await client.submitClaim(source, {claimantName: 'Pat Captain', businessName: 'Sea Hunter', evidence: 'I run the Sea Hunter out of Zekes Landing.'});
  await client.submitReview(source, {quality: 5, intensity: 3, wouldBookAgain: true, body: '', firsthand: true, relationship: 'none', tripMonth: null});
  next = {summary: {count: 0, averageQuality: null}, reviews: []};
  assert.equal((await client.publicReviews(source)).count, 0);
  assert.deepEqual(requests.map(r => [r.operation, r.jurisdiction, r.sourceId]), [
    ['review_write_availability', 'US', 'al-sea-hunter'], ['claim_availability', 'US', 'al-sea-hunter'], ['claim_status', 'US', 'al-sea-hunter'],
    ['submit_claim', 'US', 'al-sea-hunter'], ['submit_review', 'US', 'al-sea-hunter'], ['public_reviews', 'US', 'al-sea-hunter'],
  ]);
  await assert.rejects(client.claimAvailability({jurisdiction: 'US', sourceId: 'Not An Id'}), error => error.code === 'invalid_input');

  const row = {id: uuid, kind: 'claim', status: 'pending', created_at: '2026-12-08T00:00:00Z', jurisdiction: 'US', source_id: 'al-sea-hunter', review_id: null};
  const mine = launch.createLaunchClient({enabled: true, getAccessToken: async () => 'token', fetcher: async () => response({items: [row, {...row, id: '10000000-0000-4000-8000-000000000023', kind: 'review', identities: [{jurisdiction: 'US', source_id: 'al-sea-hunter'}]}], offset: 0, limit: 50})});
  const [claim, review] = await mine.mySubmissions();
  assert.deepEqual([claim.jurisdiction, claim.sourceId, plain(claim.identities)], ['US', 'al-sea-hunter', [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}]]);
  assert.deepEqual(plain(review.identities), [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}]);
  const bad = launch.createLaunchClient({enabled: true, getAccessToken: async () => 'token', fetcher: async () => response({items: [{...row, source_id: 'Not An Id'}], offset: 0, limit: 50})});
  await assert.rejects(bad.mySubmissions(), error => error.code === 'service_unavailable');
});

test('admin claim queue shows a US claim as a national listing linked to its profile', async () => {
  const row = {id: uuid, created_at: '2026-12-08T00:00:00Z', jurisdiction: 'US', source_id: 'al-sea-hunter', guide_name: 'Sea Hunter', guide_profile_path: seaHunterPath,
    claimant_name: 'Pat Captain', business_name: 'Sea Hunter', public_evidence: 'I run the Sea Hunter out of Zekes Landing.', is_own_submission: false};
  const queue = rows => launch.createLaunchClient({enabled: true, getAccessToken: async () => 'token', fetcher: async () => response({items: rows, offset: 0, limit: 50})}).operatorQueue('claim');
  const [item] = await queue([row]);
  assert.equal(item.guideProfilePath, seaHunterPath);
  assert.match(item.description, /^National listing: al-sea-hunter\n/);
  assert.equal(item.canApprove, true, 'approved like an Oregon claim');
  const [other] = await queue([{...row, guide_profile_path: '/alabama/al-zekes-lady'}]);
  assert.equal(other.guideProfilePath, undefined, 'a path for another card is not linked');
  const [oregon] = await queue([{...row, jurisdiction: 'OR', source_id: 'OG.0002254', guide_profile_path: undefined}]);
  assert.match(oregon.description, /^Oregon listing: OG\.0002254\n/);
  assert.ok(read('components/launch/AdminConsole.tsx').includes("'Washington listing':'National listing'"));
});

// ---- server: validation and the launch route ------------------------------------------------------------------------------
test('the launch API accepts US identities only for published card ids', async () => {
  assert.equal(validate({operation: 'claim_availability', jurisdiction: 'US', sourceId: 'al-sea-hunter'}), true);
  assert.equal(validate({operation: 'review_write_availability', jurisdiction: 'US', sourceId: 'ak-homer-halibut-hunters'}), true);
  assert.equal(validate({operation: 'claim_availability', jurisdiction: 'US', sourceId: 'AL-SEA'}), false);
  assert.equal(validate({operation: 'claim_availability', jurisdiction: 'US', sourceId: ' al-sea-hunter'}), false);
  assert.equal(validate({operation: 'claim_availability', jurisdiction: 'TX', sourceId: 'al-sea-hunter'}), false);
  // Patch 23b: the batch summary RPC covers national cards too.
  assert.equal(validate({operation: 'public_review_summaries', guides: [{jurisdiction: 'US', sourceId: 'al-sea-hunter'}]}), true);
  assert.equal(validate({operation: 'public_review_summaries', guides: [{jurisdiction: 'US', sourceId: 'AL-Sea'}]}), false);

  const env = {NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-test', RMG_LAUNCH_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true'};
  const national = new Map([['al-sea-hunter', seaHunterPath]]);
  const calls = [];
  const factory = () => ({auth: {getUser: async () => ({data: {user: {id: 'u', email_confirmed_at: '2026-01-01', is_anonymous: false}}, error: null})},
    rpc: async (name, params) => { calls.push([name, params]); return {data: name === 'is_site_admin' ? true : name === 'rmg_claim_queue_v1' ? [{id: uuid, jurisdiction: 'US', source_id: 'al-sea-hunter'}] : {available: true, status: 'none'}, error: null}; }});
  const post = (body, token) => handleLaunch(new Request('https://example.invalid/api/launch', {method: 'POST', headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {})}, body: JSON.stringify(body)}), factory, env, undefined, undefined, [], national);

  let r = await post({operation: 'claim_availability', jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.equal((await r.json()).available, true);
  assert.deepEqual(calls.at(-1), ['rmg_claim_availability_v1', {p_jurisdiction: 'US', p_source_id: 'al-sea-hunter'}]);
  r = await post({operation: 'review_write_availability', jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.deepEqual(await r.json(), {available: true});
  assert.deepEqual(calls.at(-1), ['rmg_review_write_availability', {p_jurisdiction: 'US', p_source_id: 'al-sea-hunter'}]);
  r = await post({operation: 'claim_status', jurisdiction: 'US', sourceId: 'al-sea-hunter'}, 'token');
  assert.deepEqual(calls.at(-1), ['rmg_claim_status_v1', {p_jurisdiction: 'US', p_source_id: 'al-sea-hunter'}]);

  const before = calls.length;
  r = await post({operation: 'claim_availability', jurisdiction: 'US', sourceId: 'al-not-a-card'});
  assert.deepEqual(await r.json(), {available: false});
  r = await post({operation: 'submit_claim', jurisdiction: 'US', sourceId: 'al-not-a-card', claimantName: 'Pat', businessName: '', evidence: 'x'.repeat(30)}, 'token');
  assert.equal(r.status, 404);
  r = await post({operation: 'profile_details', jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.deepEqual(await r.json(), {details: null, attribution: 'captain_declared'});
  assert.equal(calls.length, before, 'unknown ids and details never reach the database');

  r = await post({operation: 'operator_queue', kind: 'claim', offset: 0, limit: 50}, 'token');
  assert.equal((await r.json()).items[0].guide_profile_path, seaHunterPath, 'the queue links the card page derived from the registry');
});

// National card search for the claim finder (/for-guides).
const searchServer = load('lib/national-profiles/search-server.ts', {'./profiles-index.json': index, './search.mjs': search});
const profilePaths = load('lib/national-profiles/profile-paths.ts', {'./profile-ids.json': registry, './pending-engagement': pending});

test('the server search finds national cards by name, business, captain, with an optional state', () => {
  assert.equal(searchServer.findNationalProfiles('Sea Hunter')[0].id, 'al-sea-hunter');
  assert.deepEqual(plain(searchServer.findNationalProfiles('sea hunter', 'Alabama')), [{id: 'al-sea-hunter', name: 'Sea Hunter', state: 'Alabama', stateSlug: 'alabama', region: 'Orange Beach and Gulf Shores', path: seaHunterPath}]);
  assert.equal(searchServer.findNationalProfiles('sea hunter', 'alabama')[0].id, 'al-sea-hunter', 'a slug works too');
  assert.equal(searchServer.findNationalProfiles('sea huntr')[0].id, 'al-sea-hunter', 'one-letter misspelling');
  assert.equal(searchServer.findNationalProfiles('Homer halibut')[0].id, 'ak-homer-halibut-hunters', 'a typed prefix');
  assert.equal(searchServer.findNationalProfiles('sea hunter', 'Oregon').length, 0, 'Oregon and Washington come from the directory, not here');
  assert.equal(searchServer.findNationalProfiles('sea hunter', 'Atlantis').length, 0);
  assert.equal(searchServer.findNationalProfiles('s').length, 0, 'one letter is not a search');
  assert.ok(searchServer.findNationalProfiles('charters', null, 30).length === 30);
  for (const match of searchServer.findNationalProfiles('fishing charters', null, 30)) {
    assert.deepEqual(Object.keys(match).filter(k => k !== 'captain'), ['id', 'name', 'state', 'stateSlug', 'region', 'path'], 'public card fields only');
    assert.equal(match.path, `/${match.stateSlug}/${match.id}`);
  }
  // Every card is findable by its own name.
  const built = searchServer.nationalSearchIndex();
  for (const row of index) assert.ok(search.searchNationalProfiles(built, row.name, {stateSlug: row.state_slug, limit: 200}).some(m => m.id === row.id), row.id);
  const paths = profilePaths.nationalProfilePaths();
  assert.equal(paths.size, index.length);
  assert.equal(paths.get('al-sea-hunter'), seaHunterPath);
  assert.equal(paths.get('ak-homer-halibut-hunters'), '/alaska/ak-homer-halibut-hunters');
});

test('/for-guides finds a national card and leads to its claim section', async () => {
  const Link = () => null;
  const page = load('app/for-guides/page.tsx', {
    '@/lib/canonical-share': share, 'next/link': {default: Link, __esModule: true},
    '@/components/launch/FoundingCaptainOffer': {default: () => null, FoundingCaptainBenefits: () => null, __esModule: true},
    '@/lib/directory': {directoryEntries: []}, '@/lib/directory-query': {findGuideIdentities: () => []},
    '@/lib/national-profiles/search-server': searchServer, '@/lib/national-profiles/pending-engagement': pending,
    '@/lib/guide-premium/profile-controls': {premiumProfileControls: () => ({checkoutEnabled: false})},
    '@/lib/guide-premium/founding-offer.mjs': {FOUNDING_PREMIUM_OFFER: {priceLabel: '$0'}}, '@/lib/guide-claims': {claimAvailability: () => ({open: true, washington: false})},
    '@/lib/guide-premium/flags': {premiumPilotEnabled: () => false}, '@/lib/guide-premium/stripe.mjs': {portalLoginUrl: () => null}, '@/components/WebsitePlans': {__esModule: true, default: () => null},
    '@/lib/website-plans/plans.mjs': {WEBSITE_PLANS: [{monthly: 19}, {monthly: 39}]},
    'react/jsx-runtime': jsx,
  }, {process: {env: {NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true'}}});
  const nodes = collect(await page.default({searchParams: Promise.resolve({q: 'Homer Halibut Hunters'})}));
  const links = nodes.filter(node => node.type === Link).map(node => node.props.href);
  assert.ok(links.includes('/alaska/ak-homer-halibut-hunters?intent=claim#claim-profile'), links.join(' '));
  const waiting = collect(await page.default({searchParams: Promise.resolve({q: 'Horizon Charters'})}));
  const waitingLinks = waiting.filter(node => node.type === Link).map(node => node.props.href);
  assert.ok(waitingLinks.includes('/california/ca-horizon-charters'));
  assert.ok(!waitingLinks.some(link => link.includes('ca-horizon-charters?intent=claim')));
  const registered = collect(await page.default({searchParams: Promise.resolve({q: 'Aniak River Lodge'})}));
  assert.ok(registered.filter(node => node.type === Link).map(node => node.props.href).includes('/alaska/ak-aniak-river-lodge?intent=claim#claim-profile'));
  const none = collect(await page.default({searchParams: Promise.resolve({q: 'zzzz qqqq'})}));
  assert.ok(none.some(node => node.type === 'p' && flat(node.props.children) === 'No listings matched your search.'));
});

test('review drafts are kept for a US card', () => {
  const items = new Map();
  const storage = {getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: key => items.delete(key), key: i => [...items.keys()][i] ?? null, get length() { return items.size; }};
  const drafts = load('components/launch/review-draft-storage.ts', {'../../lib/trip-features/model.mjs': featureModel, './submission-model': model, './trip-responses': trip}, {window: {localStorage: storage}});
  assert.equal(drafts.reviewDraftStorageKey({accountId: 'a', jurisdiction: 'US', sourceId: 'al-sea-hunter'}), 'rmg:review-draft:v1:a:US:al-sea-hunter:review:');
  assert.equal(drafts.reviewDraftStorageKey({accountId: 'a', jurisdiction: 'CA', sourceId: 'al-sea-hunter'}), null);
});

test('patch 23a: owner photos, Premium booking and the founding offer appear behind the Oregon switches, keyed to (US, card id)', () => {
  const on = {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true',
    RMG_GUIDE_PHOTOS_ENABLED: 'true', RMG_PREMIUM_BOOKING_ENABLED: 'true', RMG_PREMIUM_CHECKOUT: 'true'};
  const source = {jurisdiction: 'US', sourceId: 'al-sea-hunter'};
  const claim = engagement(on).props.children;
  assert.equal(claim.type, ClaimProfile);
  assert.equal(claim.props.photoEditor.type, GuidePhotoEditor);
  assert.deepEqual(plain(claim.props.photoEditor.props.source), source);
  assert.equal(claim.props.premiumEditor.type, PremiumBookingEditor);
  assert.deepEqual({jurisdiction: claim.props.premiumEditor.props.jurisdiction, sourceId: claim.props.premiumEditor.props.sourceId, repliesEnabled: claim.props.premiumEditor.props.repliesEnabled}, {...source, repliesEnabled: true});
  assert.equal(claim.props.foundingOffer.type, FoundingCaptainClaimDetails);
  assert.equal(claim.props.approvedEditor, undefined);
  const page = collect(render.ProfilePage({data: alabama, profile: seaHunter, env: on}));
  assert.deepEqual(plain(page.find(node => node.type === PublicBookingLink).props), source);
  assert.deepEqual(plain(page.find(node => node.type === GuidePhotos).props), {source, name: 'Sea Hunter', profilePath: seaHunterPath});
  // Each extra needs every Oregon switch: server claims, the photo switch, the Premium pilot.
  for (const off of ['RMG_CLAIMS_ENABLED', 'RMG_GUIDE_PHOTOS_ENABLED']) {
    const env = {...on, [off]: 'false'};
    assert.equal(engagement(env).props.children.props.photoEditor, undefined, off);
    assert.equal(collect(render.ProfilePage({data: alabama, profile: seaHunter, env})).some(node => node.type === GuidePhotos), false, off);
  }
  const noPilot = {...on, RMG_PREMIUM_BOOKING_ENABLED: 'false'};
  assert.equal(engagement(noPilot).props.children.props.premiumEditor, undefined);
  assert.equal(engagement(noPilot).props.children.props.foundingOffer, false);
  assert.equal(collect(render.ProfilePage({data: alabama, profile: seaHunter, env: noPilot})).some(node => node.type === PublicBookingLink), false);
});

test('patch 23: trips editor, trip cards and the confirmation badge are wired for a US card behind the Oregon switches', () => {
  const on = {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true',
    RMG_GUIDE_OFFERINGS_ENABLED: 'true', RMG_TRIP_FEATURES_ENABLED: 'true', RMG_OWNER_EQUIPMENT_UPDATES_ENABLED: 'true', RMG_TRIP_DISCOVERY_ENABLED: 'true'};
  const claim = engagement(on).props.children;
  assert.equal(claim.props.approvedEditor.type, CaptainTripsEditor);
  assert.deepEqual(plain(claim.props.approvedEditor.props), {jurisdiction: 'US', sourceId: 'al-sea-hunter', tripFeaturesEnabled: true, equipmentUpdatesEnabled: true});
  const page = collect(render.ProfilePage({data: alabama, profile: seaHunter, env: on}));
  assert.deepEqual(plain(page.find(node => node.type === CaptainTripCards).props), {jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  assert.deepEqual(plain(page.find(node => node.type === ProfileConfirmationBadge).props), {jurisdiction: 'US', sourceId: 'al-sea-hunter'});
  const off = {...on, RMG_GUIDE_OFFERINGS_ENABLED: 'false'};
  assert.equal(engagement(off).props.children.props.approvedEditor, undefined);
  assert.equal(collect(render.ProfilePage({data: alabama, profile: seaHunter, env: off})).some(node => node.type === CaptainTripCards), false);
});

test('publication retains the registered launch identities and withholds unregistered actions', () => {
  const active = profilePaths.engagementProfilePaths();
  // Hash of the sorted paths with a database identity (release-46 plus the 197 registered by migration 52). Advance only after verifying database registration.
  assert.equal(createHash('sha256').update([...active.values()].sort().join('\n')).digest('hex'),
    'a1d2844174c7008d7b403c72f3015a8448baf0691671b79c568d34862a3748db');
  assert.equal(active.size + pending.pendingEngagementPaths.size, index.length);
  const env = {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true',
    RMG_CLAIMS_ENABLED: 'true', RMG_GUIDE_AMENITIES_ENABLED: 'true', RMG_GUIDE_OFFERINGS_ENABLED: 'true'};
  const states = new Map();
  for (const path of pending.pendingEngagementPaths) {
    const [, slug, id] = path.split('/');
    assert.equal(profilePaths.nationalProfilePaths().get(id), path);
    assert.equal(active.has(id), false);
    if (!states.has(slug)) states.set(slug, json('lib/national-profiles/data/' + slug + '.json'));
    const data = states.get(slug);
    const profile = data.profiles.find(row => row.id === id);
    const page = collect(render.ProfilePage({profile, data, env}));
    assert.ok(!page.some(n => [ClaimCallout, ProfileConfirmationBadge, GuideAmenitiesLine, CaptainTripCards].includes(n.type)), id);
    assert.ok(profile.sources.every(source => page.some(n => n.type === 'a' && n.props.href === source.url)), id);
    assert.equal(render.claimSection(profile, path, env), false);
    assert.equal(flat(render.ProfileEngagement({profile, path, env})), 'Reviews and claims are unavailable for this listing.');
  }
});

test('the 197 newly registered listings offer claim and rating; the two held listings stay withheld', () => {
  const active = profilePaths.engagementProfilePaths();
  const held = ['ca-horizon-charters', 'ca-tribute-sportfishing'];
  assert.deepEqual([...pending.pendingEngagementPaths].sort(), held.map(id => '/california/' + id));
  const env = {NEXT_PUBLIC_RMG_LAUNCH_ENABLED: 'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED: 'true', RMG_CLAIMS_ENABLED: 'true'};
  const california = json('lib/national-profiles/data/california.json');
  for (const id of held) {
    const profile = california.profiles.find(row => row.id === id), path = '/california/' + id;
    assert.equal(active.has(id), false);
    assert.equal(render.claimSection(profile, path, env), false);
    assert.equal(flat(render.ProfileEngagement({profile, path, env})), 'Reviews and claims are unavailable for this listing.');
    assert.ok(!collect(render.ProfilePage({profile, data: california, env})).some(n => n.type === ClaimCallout), id);
  }
  // Every added listing that is not held is accepted by the launch API and renders the claim callout and engagement.
  const added = ['ak-aniak-river-lodge', 'ca-apollo-charters', 'fl-always-late-charters', 'wi-steve-herbeck-guide-service', 'oh-trolling-eye-fishing-charters'];
  for (const id of added) {
    const path = profilePaths.nationalProfilePaths().get(id), slug = path.split('/')[1];
    assert.equal(active.get(id), path, id);
    const data = json('lib/national-profiles/data/' + slug + '.json');
    const profile = data.profiles.find(row => row.id === id);
    assert.ok(collect(render.ProfilePage({profile, data, env})).some(n => n.type === ClaimCallout), id);
    assert.notEqual(render.claimSection(profile, path, env), false, id);
    assert.notEqual(flat(render.ProfileEngagement({profile, path, env})), 'Reviews and claims are unavailable for this listing.', id);
  }
  assert.equal(active.size, 6152);
});
