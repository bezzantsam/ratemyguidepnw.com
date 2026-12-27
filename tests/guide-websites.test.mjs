// Patch 71: the website offer has its own page, four counted links to it, and old links that still work.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {OFFER_PLACEMENTS, handleOfferClick, parseOfferClicks} from '../lib/website-plans/clicks.mjs';
import {AD_LINK, AD_RETURN, WEBSITE_RETURN, adArrival, adRequest, websiteReturn} from '../lib/website-plans/ad.mjs';
import {movedWebsiteUrl} from '../lib/website-plans/moved.mjs';
import {handleAdminPulse} from '../lib/admin-pulse.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const at = url => { const u = new URL(url, 'https://site.example'); return {pathname: u.pathname, search: u.search, hash: u.hash}; };

test('the page has the headline, the button to the form, and the whole plans section; /for-guides no longer has it', () => {
  const page = read('app/guide-websites/page.tsx');
  assert.match(page, /<h1>Get a website that books you direct\.<\/h1>/);
  assert.match(page, /We build it, host it and keep it updated\. No setup fee\./);
  assert.ok(page.indexOf('href="#website-request">Get my website<') < page.indexOf('<WebsitePlans/>'));
  assert.match(page, /export const dynamic = 'force-dynamic';/, 'the founding offer is never frozen into a built page');
  assert.match(read('components/WebsitePlans.tsx'), /id="website-request"/);
  assert.doesNotMatch(read('app/for-guides/page.tsx'), /WebsitePlans|#websites/);
});

test('each placement uses its own id and the wording asked for', () => {
  assert.match(read('app/layout.tsx'), /<Link href="\/about">About<\/Link>\s*<WebsiteOfferLink from="header">Guide websites<\/WebsiteOfferLink>/);
  assert.match(read('app/page.tsx'), /<HomeWaters \/>\s*<WebsiteOfferBand \/>/);
  const band = read('components/WebsiteOfferBand.tsx'), card = read('components/WebsiteOfferCard.tsx');
  assert.match(band, /Run a guide business\? We’ll build your website\./);
  assert.match(band, /from="home"[^>]*>See how it works</);
  assert.match(card, /No website yet\? We’ll build you one\./);
  assert.match(card, />See guide websites</);
  assert.match(read('app/for-guides/page.tsx'), /<button>Find my listing<\/button>\s*<\/form>\s*\{!query && <WebsiteOfferCard from="for-guides"\/>\}/);
  assert.match(read('components/launch/ClaimProfile.tsx'), /status==='pending'&&offerWebsite&&<WebsiteOfferCard from="claim"\/>/);
});

test('the claim confirmation offers a website only when the listing and the claim have none', () => {
  const src = read('components/launch/ClaimProfile.tsx');
  const rule = src.match(/setOfferWebsite\((.*)\);/)[1];
  const shows = (listing, website) => new Function('listing', 'draft', 'return ' + rule)(listing, {website});
  assert.equal(shows({website: null}, {kind: 'none', wantsWebsite: false}), true);
  assert.equal(shows(undefined, {kind: 'unanswered'}), true);
  assert.equal(shows({website: 'https://a.example'}, {kind: 'none', wantsWebsite: false}), false, 'the listing has one');
  assert.equal(shows({website: 'http://a.example'}, {kind: 'unanswered'}), false, 'an http site is still a website');
  assert.equal(shows({website: null}, {kind: 'yes', url: 'https://a.example'}), false, 'the guide just gave one');
  assert.equal(shows({website: null}, {kind: 'none', wantsWebsite: true}), false, 'already asked us for one');
});

test('no page counts down the founding spots', () => {
  for (const file of ['components/WebsitePlans.tsx', 'components/WebsiteCheckout.tsx', 'components/launch/ClaimForm.tsx', 'lib/website-plans/founding.mjs'])
    assert.doesNotMatch(read(file), /spots left[.`<]/, file);
  assert.match(read('components/WebsitePlans.tsx'), /For the first \{founding\.cap\} guides\./);
});

test('old links move: the section, a preview’s prefilled form, and a sign-in return with its tokens', () => {
  assert.equal(movedWebsiteUrl(at('/for-guides#websites')), '/guide-websites');
  assert.equal(movedWebsiteUrl(at('/for-guides?business=Reel+Deal&state=OR#website-request')), '/guide-websites?business=Reel+Deal&state=OR#website-request');
  assert.equal(movedWebsiteUrl(at('/for-guides?intent=website#access_token=x')), '/guide-websites?intent=website#access_token=x');
  for (const stay of ['/for-guides', '/for-guides?q=reel', '/for-guides#founding-captain', '/guide-websites#websites', '/guide-websites?intent=website'])
    assert.equal(movedWebsiteUrl(at(stay)), null, stay);
});

const env = {SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service'};
const click = (body, headers = {}) => new Request('https://site.example/api/website-offer-click', {method: 'POST',
  headers: {'user-agent': 'Mozilla/5.0 (iPhone)', 'content-type': 'application/json', ...headers}, body: typeof body === 'string' ? body : JSON.stringify(body)});

test('clicks: each placement is counted under its own id and nothing else is sent', async () => {
  const calls = [];
  const fetcher = async (url, init) => { calls.push([url, JSON.parse(init.body)]); return new Response(null, {status: 204}); };
  for (const {id} of OFFER_PLACEMENTS) assert.equal((await handleOfferClick(click({from: id}), env, fetcher)).headers.get('x-click'), 'counted');
  assert.deepEqual(calls, ['header', 'home', 'for-guides', 'claim', 'ad', 'ad-request'].map(id => ['https://db.example/rest/v1/rpc/rmg_website_offer_click_v1', {p_placement: id}]));
  for (const request of [click({from: 'footer'}), click({}), click('nope'), click('null'), click({from: 'home'}, {'user-agent': 'Googlebot/2.1'}),
    click({from: 'home'}, {'sec-fetch-site': 'cross-site'}), click({from: 'home'}, {'sec-purpose': 'prefetch'})]) await handleOfferClick(request, env, fetcher);
  assert.equal(calls.length, 6);
  const broken = await handleOfferClick(click({from: 'home'}), env, async () => { throw Error('down'); });
  assert.equal(broken.status, 204);
});

test('the link, the route and migration 73 agree on the placements', () => {
  const ids = OFFER_PLACEMENTS.map(item => item.id), sql = read('supabase/review-candidates/73-ad-counts.sql');
  assert.equal(sql.split(`'${ids.join("', '")}'`).length - 1, 3);
  assert.ok(read('components/offerCount.ts').includes(ids.map(id => `'${id}'`).join('|')));
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rmg_website_offer_click_v1\(text\) TO service_role;/);
});

test('admin: click counts come with the Pulse, and their absence never hides the rest', async () => {
  const row = {today: 1, last7: 2, last30: 3}, good = Object.fromEntries(OFFER_PLACEMENTS.map(({id}) => [id, row]));
  const pulse = {today: '2026-12-25', queues: {}, visits: []};
  const ask = async clicks => {
    const createClient = () => ({rpc: async name => name === 'rmg_admin_pulse_v1' ? {data: pulse, error: null} : clicks()});
    const res = await handleAdminPulse(new Request('https://x/api/admin-pulse', {method: 'POST', headers: {authorization: 'Bearer t'}}), createClient,
      {NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pk'});
    assert.equal(res.status, 200);
    return (await res.json()).websiteClicks;
  };
  assert.deepEqual(await ask(() => ({data: good, error: null})), good);
  assert.equal(await ask(() => ({data: null, error: {code: 'PGRST202'}})), null);
  assert.equal(await ask(() => { throw Error('down'); }), null);
  assert.equal(parseOfferClicks({...good, home: undefined}), null);
});

const tab = () => { const kept = new Map(); return {getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }}; };

test('ad: a visit from the ad link counts once per tab, and one request after it counts once', () => {
  const storage = tab(), search = new URL(AD_LINK).search;
  assert.equal(adArrival(storage, search), 'ad');
  assert.equal(adArrival(storage, search), null, 'a reload is not a second visit');
  assert.equal(websiteReturn(() => storage), '/guide-websites' + AD_RETURN);
  assert.equal(adRequest(storage), 'ad-request');
  assert.equal(adRequest(storage), null);
});

test('ad: the sign-in email opens a new tab, which remembers the ad without counting a second visit', () => {
  const storage = tab();
  assert.equal(adArrival(storage, AD_RETURN), null);
  assert.equal(adRequest(storage), 'ad-request');
});

test('ad: other visits are never counted as the ad, and blocked storage never breaks sign-in', () => {
  for (const search of ['', '?fbclid=x', '?utm_source=google', '?ad=1', WEBSITE_RETURN]) {
    const storage = tab();
    assert.equal(adArrival(storage, search), null);
    assert.equal(adRequest(storage), null);
    assert.equal(websiteReturn(() => storage), '/guide-websites' + WEBSITE_RETURN);
  }
  assert.equal(websiteReturn(() => { throw Error('blocked'); }), '/guide-websites' + WEBSITE_RETURN);
  const blocked = {getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }};
  assert.equal(adArrival(blocked, '?utm_source=meta'), null);
  assert.match(read('app/guide-websites/page.tsx'), /<AdVisit\/>/);
  assert.match(read('components/WebsiteRequestForm.tsx'), /setSent\(true\);\s+try\{if\(adRequest/);
});

test('guides can see an example site first, and every reply says what happens after a request', async () => {
  const {GUIDE_SITE_EXAMPLE_URL} = await import('../lib/website-plans/plans.mjs');
  assert.equal(GUIDE_SITE_EXAMPLE_URL, 'https://sites.rateyourguide.com');
  // The example is a made-up business, so it is never called a live or real guide's site.
  for (const file of ['app/guide-websites/page.tsx', 'components/WebsiteRequestForm.tsx']) {
    const source = read(file);
    assert.match(source, /href=\{GUIDE_SITE_EXAMPLE_URL\} target="_blank" rel="noopener noreferrer"/, file);
    assert.match(source, /See an example site<span className="sr-only"> \(opens in a new tab\)<\/span>/, file);
    assert.doesNotMatch(source, /live guide site/i, file);
  }
  const next = /We’ll personally review your (website )?request and email you a checkout link\./;
  for (const file of ['components/WebsitePlans.tsx', 'components/WebsiteRequestForm.tsx', 'components/launch/ClaimProfile.tsx', 'lib/guide-finder/site-knowledge.ts'])
    assert.match(read(file).replace(/\s+/g, ' '), next, file);
  const form = read('components/WebsiteRequestForm.tsx').replace(/\s+/g, ' ');
  assert.match(form, /Nothing is charged until you approve it\./);
  // Only the database decides who gets the founding offer, when checkout starts.
  assert.match(form, /If a founding spot is still open when you check out, your card is saved but not charged for \{FOUNDING_OFFER\.trialDays\} days\./);
  assert.match(read('lib/guide-finder/site-knowledge.ts'), /See an example site before you request yours: \$\{GUIDE_SITE_EXAMPLE_URL\}/);
});
