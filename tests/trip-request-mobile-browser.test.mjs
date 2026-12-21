// Phone-width browser check of the assistant panel and the trip request form (375 x 812, a real Chromium).
// Self-contained: starts a stand-in database on loopback and `next dev` with the offline mock model (the mock is
// refused in a production build, by design). No real guide, account, key or email is involved; outside production a
// request is only "held".
//   BROWSER_EXECUTABLE=<chromium> node --test tests/trip-request-mobile-browser.test.mjs
//   SHOTS=<folder> saves screenshots of each step.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';

const executablePath = process.env.BROWSER_EXECUTABLE;
if (!executablePath) throw new Error('Set BROWSER_EXECUTABLE to a Chromium binary.');
const shots = process.env.SHOTS;
const LISTING = {jurisdiction: 'US', sourceId: 'islamorada-fishing-charters-florida-keys'};
const GUIDE = 'Islamorada Fishing Charters Florida Keys';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
async function freePort() { const s = createServer(); const port = await listen(s); await new Promise(r => s.close(r)); return port; }

test('assistant panel and trip request at 375px: readable, no sideways scroll, nothing sent before Send', {timeout: 420000}, async () => {
  // The stand-in database: who accepts requests, and a record of every write the app attempts.
  const writes = [];
  const api = createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const name = new URL(req.url, 'http://x').pathname.split('/').pop();
      let reply = [];
      if (name === 'rmg_trip_request_listings_v1') reply = {listings: [LISTING]};
      else if (name === 'rmg_trip_inquiry_submit_v1') { writes.push({name, args: JSON.parse(raw)}); reply = {id: '11111111-2222-4333-8444-555555555555', created: true, status: 'received', guideEmail: 'guide@example.invalid'}; }
      else if (name === 'rmg_trip_inquiry_mark_v1') { writes.push({name, args: JSON.parse(raw)}); reply = null; }
      else if (req.method === 'POST' && req.url.includes('/rpc/')) reply = 1;
      res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(reply));
    });
  });
  const apiPort = await listen(api), appPort = await freePort();
  const origin = `http://127.0.0.1:${appPort}`, fake = `http://127.0.0.1:${apiPort}`;
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(appPort), '-H', '127.0.0.1'], {
    cwd: new URL('..', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'pipe'],
    env: {PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', GUIDE_FINDER_ENABLED: 'true', GUIDE_FINDER_ASSISTANT: 'true', GUIDE_FINDER_PROVIDER: 'mock',
      GUIDE_FINDER_IP_SALT: 'browser-test', RMG_TRIP_REQUESTS_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: fake, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_browser_test',
      SUPABASE_URL: fake, SUPABASE_SERVICE_ROLE_KEY: 'service_role_browser_test'},
  });
  let output = ''; app.stdout.on('data', d => { output += d; }); app.stderr.on('data', d => { output += d; });
  const browser = await chromium.launch({executablePath, headless: true});
  try {
    for (let i = 0; i < 120 && !/Ready in|started server/i.test(output); i += 1) await new Promise(r => setTimeout(r, 250));
    assert.match(output, /Ready in|started server/i, output.slice(-600));
    const context = await browser.newContext({viewport: {width: 375, height: 812}, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
    const outside = [], posts = [], errors = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'data:' || url.protocol === 'blob:') { if (route.request().method() === 'POST') posts.push(url.pathname); return route.continue(); }
      if (url.origin === fake) return route.fulfill({status: 200, contentType: 'application/json', body: '[]'});
      outside.push(url.origin); return route.abort();
    });
    const page = await context.newPage(); page.setDefaultTimeout(90000);
    page.on('pageerror', error => errors.push(error.message));
    let step = 0;
    const shot = async name => { if (shots) { mkdirSync(shots, {recursive: true}); await page.screenshot({path: join(shots, `${String(++step).padStart(2, '0')}-${name}.png`)}); } };
    const noSidewaysScroll = async where => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${where}: the page scrolls sideways`);
    const fitsScreen = async (locator, what) => { const box = await locator.boundingBox(); assert.ok(box && box.x >= 0 && box.x + box.width <= 375.5, `${what} is cut off: ${JSON.stringify(box)}`); return box; };

    // 1. The home page still leads with rating a guide; the Ask button is there and big enough to tap.
    await page.goto(origin, {waitUntil: 'load', timeout: 180000});
    await noSidewaysScroll('home');
    const ask = page.getByRole('button', {name: 'Ask a question about guides or Rate Your Guide'});
    const askBox = await fitsScreen(ask, 'the Ask button');
    assert.ok(askBox.width >= 44 && askBox.height >= 44, 'Ask button is at least 44px');
    await shot('home');

    // 2. The panel: ask to book, with trip details in plain words.
    await ask.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await fitsScreen(dialog, 'the panel');
    const input = dialog.getByRole('textbox').first();
    assert.ok(await input.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize) >= 16), 'the question box does not make iOS zoom');
    await input.fill('book a tarpon charter in Islamorada Florida for 4 people on July 12');
    await dialog.getByRole('button', {name: 'Send', exact: true}).click();
    const card = dialog.locator('li', {has: page.getByRole('heading', {name: GUIDE})}).first();
    await card.waitFor();
    await dialog.getByText('Why this listing').first().waitFor();
    assert.ok((await card.innerText()).includes('Its linked page lists tarpon'));
    assert.ok((await card.innerText()).includes('Takes trip requests through Rate Your Guide'));
    await fitsScreen(card, 'the listing card');
    await shot('panel-answer');

    // 3. The form opened by itself on that guide, filled with what was said. Nothing has been sent.
    const form = card.locator('[data-trip-request="form"]');
    await form.waitFor();
    await form.scrollIntoViewIfNeeded();
    assert.equal(await form.getByLabel('Dates').inputValue(), 'July 12');
    assert.equal(await form.getByLabel('Group size').inputValue(), '4');
    assert.equal(await form.getByLabel(/^Fishing for/).inputValue(), 'tarpon');
    for (const field of await form.locator('input:not([tabindex="-1"]), select, textarea, button').all()) {
      const box = await fitsScreen(field, 'a form field');
      assert.ok(box.height >= 44, `a form control is shorter than 44px: ${JSON.stringify(box)}`);
      assert.ok(await field.evaluate(el => el.tagName === 'BUTTON' || Number.parseFloat(getComputedStyle(el).fontSize) >= 16), 'form text is 16px or larger');
    }
    await shot('form-prefilled');
    assert.deepEqual(writes, [], 'nothing is stored while the visitor is still typing');

    // 4. Review without the required details: a plain message, still nothing sent.
    await form.getByRole('button', {name: 'Review request'}).click();
    await form.getByRole('alert').waitFor();
    assert.match(await form.getByRole('alert').innerText(), /Please add your experience level/);
    await form.getByLabel('Experience').selectOption('first-time');
    await form.getByLabel('Your name').fill('Dana Angler');
    await form.getByLabel('Your email').fill('dana@example.com');
    await form.getByRole('button', {name: 'Review request'}).click();

    // 5. The summary names the one guide and what will be shared. Still nothing sent.
    const review = card.locator('[data-trip-request="review"]');
    await review.waitFor();
    const summary = await review.innerText();
    for (const expected of [`Send this to ${GUIDE}?`, 'July 12', '4 people', 'First time fishing with a guide', 'Dana Angler', 'dana@example.com', 'and no one else']) assert.ok(summary.includes(expected), expected);
    await fitsScreen(review, 'the summary');
    await noSidewaysScroll('summary');
    await shot('summary');
    assert.deepEqual(writes, [], 'nothing is stored before the Send press');
    assert.ok(!posts.includes('/api/trip-requests'));

    // 6. The Send press is the permission: one request, to that guide's listing, held (this is not production).
    const send = review.getByRole('button', {name: `Send to ${GUIDE}`});
    const sendBox = await fitsScreen(send, 'the Send button');
    assert.ok(sendBox.height >= 44);
    await send.click();
    const done = card.locator('[data-trip-request="held"], [data-trip-request="sent"]');
    await done.waitFor();
    assert.equal(posts.filter(path => path === '/api/trip-requests').length, 1);
    assert.deepEqual(writes.map(write => write.name), ['rmg_trip_inquiry_submit_v1', 'rmg_trip_inquiry_mark_v1']);
    assert.deepEqual([writes[0].args.p_jurisdiction, writes[0].args.p_source_id, writes[0].args.p_customer_email], ['US', LISTING.sourceId, 'dana@example.com']);
    assert.deepEqual(writes[0].args.p_details, {dates: 'July 12', partySize: 4, experience: 'first-time', species: 'tarpon'});
    assert.equal(writes[1].args.p_status, 'held', 'a test site never emails a guide');
    assert.ok(!(await page.content()).includes('guide@example.invalid'), "the guide's address never reaches the page");
    await noSidewaysScroll('after sending');
    await shot('done');

    // 7. The full-page assistant shows the same card and button without opening the form for an ordinary question.
    await page.goto(`${origin}/guide-finder?q=${encodeURIComponent('tarpon charters in Islamorada Florida')}`, {waitUntil: 'domcontentloaded'});
    const open = page.getByRole('button', {name: `Request a trip with ${GUIDE}`});
    await open.waitFor();
    const openBox = await fitsScreen(open, 'the Request a trip button');
    assert.ok(openBox.height >= 44);
    assert.equal(await page.locator('[data-trip-request="form"]').count(), 0);
    await noSidewaysScroll('guide finder page');
    await open.scrollIntoViewIfNeeded();
    await shot('guide-finder-page');

    assert.deepEqual(errors, [], 'no script errors');
    assert.deepEqual([...new Set(outside)], [], 'no request left the test machine');
  } finally {
    await browser.close();
    app.kill('SIGTERM');
    await new Promise(resolve => api.close(resolve));
  }
});
