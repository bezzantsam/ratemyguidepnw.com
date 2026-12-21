import * as deployment from '../../lib/guide-premium/deployment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {handlePremiumBooking} from '../../lib/premium-booking/handler.mjs';
import {validBookingUrl} from '../../lib/premium-booking/model.mjs';

const endpoint = 'http://127.0.0.1:3100/api/guide-premium/booking';
const env = {NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:3101', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'local-public'};
const source = {jurisdiction:'WA', sourceId:'wa-123'};
const versioned = 'wa-123@claim:' + 'a'.repeat(64);
const url = 'https://book.captain-guide.com/trips?river=coast#summer';
const resolve = (state, id) => state === 'WA' && id === 'wa-123' ? versioned : null;

function request(action, fields = {}, token) {
  return new Request(endpoint, {method:'POST', headers:{'Content-Type':'application/json',
    ...(token && {Authorization:'Bearer ' + token})}, body:JSON.stringify({action,...source,...fields})});
}

function fixture() {
  const owner = {active:true, canManageBilling:true, checkoutAvailable:false, bookingUrl:null};
  let websiteUrl = null;
  const calls = [];
  const db = (_url, key, config) => {
    assert.equal(key, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    const bearer = config.global.headers.Authorization;
    return {
      auth:{getUser:async token => {
        assert.equal(bearer, 'Bearer '+token);
        return {data:{user:{id:token, email_confirmed_at:'2026-01-01'}}};
      }},
      rpc:async (name, args) => {
        calls.push({name,args});
        assert.equal(args.p_jurisdiction, 'WA');
        assert.equal(args.p_source_id, versioned);
        if (name === 'rmg_public_premium_booking_v1') {
          assert.equal(bearer, undefined);
          return {data:owner.active && owner.bookingUrl || null};
        }
        if (name === 'rmg_public_premium_links_v1') {
          assert.equal(bearer, undefined);
          return {data:owner.active ? {bookingUrl:owner.bookingUrl,websiteUrl} : null};
        }
        if (name === 'rmg_premium_owner_links_v1') {
          if (bearer !== 'Bearer owner' || (!owner.active && args.p_action !== 'get')) return {error:{code:'42501'}};
          if (args.p_action === 'website') websiteUrl = args.p_url;
          if (args.p_action === 'booking') owner.bookingUrl = args.p_url;
          return {data:{...owner, websiteUrl}};
        }
        assert.equal(name, 'rmg_premium_owner_v1');
        if (bearer !== 'Bearer owner' || (!owner.active && args.p_action === 'save')) return {error:{code:'42501'}};
        if (args.p_action === 'save') owner.bookingUrl = args.p_booking_url;
        return {data:{...owner, privateField:'internal'}};
      }
    };
  };
  return {owner,calls,run:(req, enabled = true) => handlePremiumBooking(req, db, env, enabled, resolve)};
}

test('pilot defaults off and both Vercel production indicators override the enable flag', () => {
  const code = ts.transpileModule(readFileSync(new URL('../../lib/guide-premium/flags.ts', import.meta.url), 'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const exports = {};
  vm.runInNewContext(code, {exports, process:{env:{}}, require:name => {assert.equal(name,'./deployment.mjs'); return deployment;}});
  const {premiumPilotEnabled} = exports, enabled = {RMG_PREMIUM_BOOKING_ENABLED:'true'};
  assert.equal(premiumPilotEnabled(), false);
  assert.equal(premiumPilotEnabled(enabled), true);
  assert.equal(premiumPilotEnabled({...enabled, VERCEL_ENV:'preview'}), true);
  assert.equal(premiumPilotEnabled({...enabled, VERCEL_ENV:'production'}), false);
  assert.equal(premiumPilotEnabled({...enabled, VERCEL_ENV:'preview', VERCEL_TARGET_ENV:'production'}), false);
});

test('owner saves and clears, anonymous read and click recheck the same verified listing', async () => {
  const {owner, run} = fixture();
  assert.deepEqual(await (await run(request('get',{},'owner'))).json(), owner);
  assert.equal((await (await run(request('save',{bookingUrl:url},'owner'))).json()).bookingUrl, url);
  const found = await run(request('public',{},'unrelated'));
  assert.deepEqual(await found.json(), {bookingUrl:url});
  assert.match(found.headers.get('cache-control'), /no-store/);
  const click = () => run(new Request(endpoint + '?' + new URLSearchParams(source)));
  const jump = await click();
  assert.equal(jump.status, 303); assert.equal(jump.headers.get('location'), url);
  owner.active = false;
  const expired = await click();
  assert.equal(expired.status, 404); assert.equal(expired.headers.get('location'), null);
  assert.deepEqual(await (await run(request('public'))).json(), {bookingUrl:null});
  owner.active = true;
  assert.equal((await (await run(request('save',{bookingUrl:null},'owner'))).json()).bookingUrl, null);
  assert.equal((await click()).status, 404);
});

test('closed pilot, unknown identity, private scope and malformed input fail closed', async () => {
  const {run, calls} = fixture();
  assert.deepEqual(await (await run(request('public'), false)).json(), {bookingUrl:null});
  assert.equal((await run(request('save',{bookingUrl:url},'owner'),false)).status, 503);
  assert.equal((await run(request('get'))).status, 401);
  assert.equal((await run(request('save',{bookingUrl:'http://book.captain.com'},'owner'))).status, 400);
  assert.equal((await run(request('save',{},'owner'))).status, 400);
  assert.equal((await run(request('public',{bookingUrl:url}))).status, 400);
  assert.equal((await run(request('public',{sourceId:versioned}))).status, 200);
  assert.equal((await run(request('get',{sourceId:versioned},'owner'))).status, 403);
  assert.equal((await run(new Request(endpoint+'?jurisdiction=WA&sourceId=wa-123&destination='+url))).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await run(request('save',{bookingUrl:url},'other'))).status, 403);
  assert.equal((await run(request('get',{},'other'))).status, 403);
});

test('unexpected public data, unavailable RPCs and an unconfirmed owner yield no destination', async () => {
  const auth = {getUser:async () => ({data:{user:{id:'user'}}})};
  for (const result of [{data:{url}}, {data:'javascript:void(0)'}, {error:{code:'P5030'}}, null]) {
    const db = () => ({auth, rpc:async () => result});
    const run = req => handlePremiumBooking(req, db, env, true, resolve);
    assert.deepEqual(await (await run(request('public'))).json(), {bookingUrl:null});
    assert.equal((await run(new Request(endpoint + '?' + new URLSearchParams(source)))).status, 404);
    assert.equal((await run(request('get',{},'owner'))).status, 401);
  }
});

test('destinations require an external HTTPS domain and preserve the booking page path', () => {
  for (const value of [url, 'https://www.Captain.com:443/calendar#this-week', 'https://captain.com']) assert.ok(validBookingUrl(value));
  for (const value of [null, '', '//captain.com', 'http://captain.com', 'https://127.0.0.1', 'https://[::1]',
    'https://captain.com:8443', 'https://boat.example', 'https://localhost', 'https://x.home.arpa',
    'https://a@captain.com', 'https://captain.com/\npath', 'https://captain.com\\@other.com',
    'https://captain.com/'+'x'.repeat(2048)]) assert.equal(validBookingUrl(value), false, String(value));
});

test('website is independently saved, validated, deduplicated and rechecked on guest navigation', async () => {
  const {run, owner} = fixture();
  const homepage = 'https://captain-guide.com/';
  const save = (kind, url) => run(request('save_link',{kind,url},'owner'));
  const publicPair = async () => (await run(request('public_links'))).json();
  const click = () => run(new Request(endpoint + '?' + new URLSearchParams({...source,destination:'website'})));
  assert.equal((await run(request('get_links'))).status, 401);
  assert.equal((await save('website','http://bad.example.com')).status, 400);
  assert.equal((await save('website',homepage)).status, 200);
  assert.equal((await save('booking',url)).status, 200);
  assert.deepEqual(await publicPair(), {bookingUrl:url, websiteUrl:homepage});
  assert.equal((await click()).headers.get('location'), homepage);
  assert.equal((await run(request('save',{bookingUrl:'https://CAPTAIN-GUIDE.COM:443'},'owner'))).status, 200);
  assert.equal((await publicPair()).websiteUrl, null);
  assert.equal((await click()).status, 404);
  await save('booking',null);
  assert.deepEqual(await publicPair(), {bookingUrl:null, websiteUrl:homepage});
  assert.equal((await run(request('save_link',{kind:'website',url:null,bookingUrl:null},'owner'))).status, 400);
  owner.active = false;
  assert.equal((await click()).status, 404);
  assert.equal((await save('website',null)).status, 403);
  owner.active = true;
  await save('website',null);
  assert.deepEqual(await publicPair(), {bookingUrl:null, websiteUrl:null});
});

test('patch 23a: a published national card binds Premium under its card id; unknown cards get no destination', async () => {
  const code = ts.transpileModule(readFileSync(new URL('../../lib/premium-booking/source.ts', import.meta.url), 'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const load = processEnv => {
    const exports = {};
    vm.runInNewContext(code, {exports, process:{env:processEnv}, require:name => ({
      '@/lib/registry':{oregonGuides:[{registration:'OG.0000001'}]},
      '@/lib/backend-launch/wa-claim-source.mjs':{washingtonClaimSource:() => undefined},
      '@/lib/wa-listed-review-version':{washingtonReviewVersion:() => undefined},
      '@/lib/national-profiles/profile-paths':{nationalProfilePaths:() => new Map([['al-sea-hunter','/alabama/al-sea-hunter']])},
    })[name]});
    return exports.premiumListingSource;
  };
  const on = load({RMG_CLAIMS_ENABLED:'true', NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true'});
  assert.equal(on('US','al-sea-hunter'), 'al-sea-hunter');
  assert.equal(on('US','zz-not-a-card'), null);
  assert.equal(on('OR','OG.0000001'), 'OG.0000001');
  assert.equal(load({RMG_CLAIMS_ENABLED:'true'})('US','al-sea-hunter'), null);
  assert.equal(load({NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true'})('US','al-sea-hunter'), null);

  const calls = [];
  const db = (_url, _key, config) => ({
    auth:{getUser:async token => ({data:{user:{id:token, email_confirmed_at:'2026-01-01'}}})},
    rpc:async (name, args) => { calls.push({name, args, bearer:config.global.headers.Authorization});
      return {data:name === 'rmg_public_premium_links_v1' ? {bookingUrl:url, websiteUrl:null} : {active:true, checkoutAvailable:false, canManageBilling:true, bookingUrl:url}}; },
  });
  const usRequest = (action, sourceId, token) => new Request(endpoint, {method:'POST', headers:{'Content-Type':'application/json',
    ...(token && {Authorization:'Bearer ' + token})}, body:JSON.stringify({action, jurisdiction:'US', sourceId})});
  const run = req => handlePremiumBooking(req, db, env, true, on);
  assert.deepEqual(await (await run(usRequest('public_links','al-sea-hunter'))).json(), {bookingUrl:url, websiteUrl:null});
  assert.equal((await run(usRequest('get','al-sea-hunter','owner'))).status, 200);
  assert.deepEqual(calls.map(c => [c.name, c.args.p_jurisdiction, c.args.p_source_id]),
    [['rmg_public_premium_links_v1','US','al-sea-hunter'], ['rmg_premium_owner_v1','US','al-sea-hunter']]);
  assert.deepEqual(await (await run(usRequest('public_links','zz-not-a-card'))).json(), {bookingUrl:null, websiteUrl:null});
  assert.equal((await run(usRequest('get','zz-not-a-card','owner'))).status, 403);
  assert.equal(calls.length, 2);
});
