import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {publicLinks} from '../lib/premium-booking/model.mjs';

const origin = process.env.TEST_BASE_URL, authOrigin = process.env.TEST_API_URL;
for (const value of [origin, authOrigin]) assert.match(value ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
const userId = '10000000-0000-4000-8000-000000000001';
const token = [{alg:'none'}, {sub:userId, exp:Math.floor(Date.now()/1000)+3600, role:'authenticated'}]
  .map(x => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.') + '.fixture';
const user = {id:userId, email:'owner@example.invalid', aud:'authenticated', role:'authenticated',
  email_confirmed_at:'2026-01-01', app_metadata:{}, user_metadata:{}};
const session = {access_token:token, token_type:'bearer', refresh_token:'fixture', expires_in:3600,
  expires_at:Math.floor(Date.now()/1000)+3600, user};
const routes = [
  {jurisdiction:'OR', sourceId:'OG.0002193', path:'/guides/og-0002193'},
  {jurisdiction:'WA', sourceId:'wa-030', path:'/washington/wa-030'}
];

test('approved owner manages Premium and anonymous visitors use only the current guide’s booking link and optional website', {timeout:120000}, async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_EXECUTABLE,
    args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  const bookings = new Map(routes.map(({sourceId}) => [sourceId, {active:false, bookingUrl:null, websiteUrl:null}]));
  const billingActions = [], errors = [];
  const providerDisabled = process.env.TEST_PREMIUM_PROVIDER_DISABLED === 'true';
  const paused = providerDisabled || process.env.TEST_PREMIUM_SALES_PAUSED === 'true';
  const expectBenefits = process.env.TEST_PREMIUM_FULL_OFFER === 'true';
  async function openPage(role, width) {
    const context = await browser.newContext({viewport:{width, height:830}, serviceWorkers:'block'});
    await context.addCookies([{name:'preview_fixture', value:'allowed', url:origin, httpOnly:true}]);
    if (role !== 'guest') await context.addInitScript(({origin, session}) => {
      if (location.origin === origin) localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
    }, {origin, session});
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      const json = value => route.fulfill({json:value});
      if (url.origin === authOrigin) return route.fulfill({json:user, headers:{
        'access-control-allow-origin':origin, 'access-control-allow-headers':'*'}});
      if (url.href === 'https://checkout.stripe.com/c/pay/local-fixture' ||
          url.href === 'https://billing.stripe.com/p/session/local-fixture') {
        return route.fulfill({contentType:'text/html', body:'<h1>Local billing fixture</h1>'});
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/launch') {
        const op = req.postDataJSON()?.operation;
        return json(({claim_availability:{available:true}, claim_status:{status:role === 'owner' ? 'approved' : 'pending'},
          review_write_availability:{available:false}, public_reviews:{count:0,averageQuality:null,reviews:[]},
          session:{authenticated:role !== 'guest',operator:false}, my_submissions:{items:[]}})[op] ?? {});
      }
      if (url.pathname === '/api/guide-premium/booking' || url.pathname === '/api/guide-premium/billing') {
        const body = req.method() === 'GET' ? Object.fromEntries(url.searchParams) : req.postDataJSON();
        const state = bookings.get(body.sourceId);
        assert.ok(routes.some(row => row.jurisdiction === body.jurisdiction && row.sourceId === body.sourceId));
        if (req.method() === 'GET') {
          assert.equal(state.active, true);
          const website = body.destination === 'website';
          assert.ok(publicLinks(state)[website ? 'websiteUrl' : 'bookingUrl']);
          return route.fulfill({contentType:'text/html',body:website ? '<h1>Local guide website</h1>' : '<h1>Local booking page</h1>'});
        }
        if (body.action === 'public_links') {
          assert.match((await req.headerValue('cookie')) ?? '', /preview_fixture=allowed/);
          assert.equal(req.headers().authorization, undefined);
          return json(publicLinks(state.active ? state : null));
        }
        assert.equal(role, 'owner');
        assert.equal(req.headers().authorization, 'Bearer '+token);
        if (body.action === 'checkout' || body.action === 'portal') {
          billingActions.push(body.action);
          return json({url:body.action === 'checkout' ? 'https://checkout.stripe.com/c/pay/local-fixture' :
            'https://billing.stripe.com/p/session/local-fixture'});
        }
        if (body.action === 'save_link') {
          assert.ok(['booking','website'].includes(body.kind));
          state[body.kind === 'booking' ? 'bookingUrl' : 'websiteUrl'] = body.url;
        }
        return json({...state, checkoutAvailable:!state.active, canManageBilling:state.active,
          repliesEnabled:true, searchEnabled:true});
      }
      if (url.pathname.startsWith('/api/')) return json({});
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12500);
    return page;
  }
  try {
    const owner = await openPage('owner',390), guest = await openPage('guest',1024);
    const pending = await openPage('pending',390);
    const url = 'https://book.captain-guide.com/trips?river=coast';
    const book = page => page.getByRole('link',{name:'Book a trip', exact:true});
    const site = page => page.getByRole('link',{name:'Guide website', exact:true});
    const homepage = 'https://captain-guide.com/';

    const premium = owner.getByRole('region',{name:'Guide Premium', exact:true});
    for (const source of routes) {
      await owner.goto(origin+source.path);
      await premium.getByText('Premium is inactive for this listing.').waitFor();
      const checkout = premium.getByRole('button',{name:'Start Premium checkout'});
      if (paused) {
        assert.equal(await checkout.count(), 0);
        assert.equal(await premium.getByRole('button',{name:'Manage billing'}).count(), 0);
        assert.equal(await premium.getByText(/\$19\.99 USD per year/).count(), 0);
      } else {
        await premium.getByText('$19.99 USD per year',{exact:true}).waitFor();
        await premium.getByText(/renews automatically unless you cancel/).waitFor();
        if (expectBenefits) {
          await premium.getByText('Reply publicly to reviews on your profile.').waitFor();
          await premium.getByText(/priority placement labeled Sponsored.*Name searches keep their usual order/).waitFor();
        }
        assert.equal(await checkout.count(), 1);
        await checkout.click();
        await owner.getByRole('heading',{name:'Local billing fixture'}).waitFor();
      }
      assert.equal(await book(guest).count(), 0);
      const claim = origin + '/claim/' + encodeURIComponent(source.sourceId) + '/checkout-return';
      await owner.goto(claim + '?premium=cancelled');
      await premium.getByText('Checkout cancelled. You can come back anytime.').waitFor();
      assert.equal(await premium.getByLabel('Booking page URL').count(), 0);
      await owner.goto(claim + '?premium=return');
      await premium.getByText('Confirming your Premium subscription…').waitFor();
      assert.equal(await premium.getByLabel('Booking page URL').count(), 0);
      assert.equal(await checkout.count(), 0);
      assert.equal(new URL(owner.url()).pathname, source.path);
      // The signed payment notification arrives after the browser returns.
      bookings.get(source.sourceId).active = true;
      await premium.getByText('Your Premium subscription is active.').waitFor();
      await premium.getByLabel('Booking page URL').fill(url);
      const website = premium.getByLabel('Guide website URL (optional)');
      await website.fill(homepage);
      await premium.getByRole('button',{name:'Save booking link'}).click();
      await premium.getByText('Booking link saved.').waitFor();
      assert.equal(await website.inputValue(), homepage);
      await premium.getByRole('button',{name:'Save website'}).click();
      await premium.getByText('Website saved.').waitFor();
      await book(owner).waitFor(); await site(owner).waitFor();
      await website.fill(url);
      await premium.getByRole('button',{name:'Save website'}).click();
      await site(owner).waitFor({state:'detached'}); await book(owner).waitFor();
      await website.fill(homepage);
      await premium.getByRole('button',{name:'Save website'}).click();
      await site(owner).waitFor();
      await guest.goto(origin+source.path);
      await book(guest).waitFor();
      assert.equal(await guest.getByRole('region',{name:'Guide Premium', exact:true}).count(), 0);
      assert.equal(await book(guest).getAttribute('href'),
        '/api/guide-premium/booking?' + new URLSearchParams({jurisdiction:source.jurisdiction,sourceId:source.sourceId}));
      await site(guest).click();
      await guest.getByRole('heading',{name:'Local guide website'}).waitFor();
      await guest.goto(origin+source.path);
      await book(guest).click();
      await guest.getByRole('heading',{name:'Local booking page'}).waitFor();
      await pending.goto(origin+source.path+'?intent=claim#claim-profile');
      await pending.getByText(/pending review/).first().waitFor();
      assert.equal(await pending.getByRole('region',{name:'Guide Premium', exact:true}).count(), 0);
      const portal = premium.getByRole('button',{name:'Manage billing'});
      if (providerDisabled) {
        assert.equal(await portal.count(), 0);
      } else {
        await portal.click();
        await owner.getByRole('heading',{name:'Local billing fixture'}).waitFor();
        await owner.goto(origin+source.path);
      }
      await premium.getByRole('button',{name:'Remove booking link'}).click();
      await premium.getByText('Booking link removed.').waitFor();
      await book(owner).waitFor({state:'detached'}); await site(owner).waitFor();
      await guest.goto(origin+source.path); await site(guest).waitFor();
      assert.equal(await book(guest).count(), 0);
      await premium.getByRole('button',{name:'Remove website'}).click();
      await premium.getByText('Website removed.').waitFor();
      await site(owner).waitFor({state:'detached'});
      const refreshed = guest.waitForResponse(res => res.url().endsWith('/api/guide-premium/booking') && res.request().method() === 'POST');
      await guest.goto(origin+source.path);
      await refreshed;
      assert.equal(await book(guest).count(), 0); assert.equal(await site(guest).count(), 0);
    }
    assert.deepEqual(billingActions,providerDisabled ? [] : paused ? ['portal','portal'] : ['checkout','portal','checkout','portal']);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
