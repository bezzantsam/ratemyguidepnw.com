import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin = process.env.TEST_BASE_URL;
const executablePath = process.env.BROWSER_EXECUTABLE;
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(executablePath, 'Set BROWSER_EXECUTABLE to the isolated Chromium executable.');

// Profile ratings can be enabled independently of trip discovery. Only those unrelated
// read endpoints are stubbed; the explorer, guide search and profiles use real app pages.
const reviewReads = {
  public_review_summaries: {items: []},
  public_reviews: {summary: {count: 0, averageQuality: null}, reviews: []},
  profile_details: {details: null, attribution: 'captain_declared'},
  review_write_availability: {available: false},
  claim_availability: {available: false},
};

const places = [
  {state: 'Oregon', water: 'Wilson River', guide: '/guides/og-0003348'},
  {state: 'Washington', water: 'Lake Roosevelt', guide: '/washington/wa-007'},
];

async function fitsViewport(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    `No horizontal overflow at ${page.url()}`);
}

test('home and water explorer lead to real flag-off guide results', {timeout: 180_000}, async t => {
  const browser = await chromium.launch({executablePath, headless: true});
  try {
    for (const width of [390, 1366]) {
      await t.test(`${width}px`, {timeout: 85_000}, async journey => {
        const context = await browser.newContext({viewport: {width, height: 844}, serviceWorkers: 'block'});
        try {
          const page = await context.newPage();
          const errors = [];
          const unexpectedOperations = [];
          page.on('pageerror', error => errors.push(error.message));
          await context.route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === '/api/launch' && request.method() === 'POST') {
              const {operation} = request.postDataJSON();
              if (Object.hasOwn(reviewReads, operation)) return route.fulfill({json: reviewReads[operation]});
              unexpectedOperations.push(operation);
              return route.abort();
            }
            return route.continue();
          });

          const saved = await page.goto(origin + '/saved');
          assert.equal(saved.status(), 200);
          await page.getByRole('heading', {name: 'Saved guides', exact: true}).waitFor();
          await page.goto(origin);
          const navigation = page.getByRole('navigation', {name: 'Main navigation'});
          const finder = navigation.getByRole('link', {name: 'Find your guide', exact: true});
          assert.equal(await finder.count(), 1);
          assert.equal(await finder.getAttribute('href'), '/guides');
          assert.equal(await navigation.locator('a[href="/explore"], a[href="/saved"]').count(), 0);
          assert.equal(await page.getByRole('main').getByRole('link', {name: 'Find your guide', exact: true}).getAttribute('href'), '/guides');
          assert.equal(await page.locator('footer').getByRole('link', {name: 'Find your guide', exact: true}).getAttribute('href'), '/guides');
          await finder.click();
          await page.waitForURL(origin + '/guides');
          const explorerEntry = page.getByRole('link', {name: /Explore fishing waters by state/});
          assert.equal(await explorerEntry.getAttribute('href'), '/explore');
          await explorerEntry.click();
          const heading = page.getByRole('heading', {name: 'Explore fishing waters', level: 1});
          await heading.waitFor();
          await fitsViewport(page);
          const states = page.getByRole('navigation', {name: 'Fishing state'});
          assert.equal(await states.getByRole('link', {name: 'Oregon', exact: true}).getAttribute('aria-current'), 'page');
          const search = page.getByLabel('Search waters', {exact: true});

          await search.fill('no such water 641982');
          await page.getByText(/No waters found in Oregon/i).waitFor();
          assert.equal(await page.locator('main a[href^="/guides?"][href*="water="]').count(), 0);
          await page.getByRole('button', {name: 'Clear search', exact: true}).click();
          assert.equal(await search.inputValue(), '');
          await page.getByRole('link', {name: 'Wilson River', exact: true}).waitFor();

          for (const {state, water, guide} of places) {
            const stateLink = states.getByRole('link', {name: state, exact: true});
            await stateLink.click();
            await states.locator('a[aria-current="page"]').filter({hasText: state}).waitFor();
            await search.fill(water);
            const link = page.getByRole('link', {name: water, exact: true});
            await link.waitFor({state: 'visible'});
            assert.equal(await link.count(), 1);
            await page.waitForURL(url => url.pathname === '/explore' && url.searchParams.get('q') === water);
            if (state === 'Washington') assert.equal(new URL(page.url()).searchParams.get('state'), 'WA');
            const href = new URL(await link.getAttribute('href'), origin);
            assert.equal(href.origin, origin);
            assert.equal(href.pathname, '/guides');
            assert.equal(href.searchParams.get('state'), state);
            assert.equal(href.searchParams.get('water'), water);
            await fitsViewport(page);

            await link.click();
            await page.waitForURL(url => url.pathname === '/guides' && url.searchParams.get('water') === water);
            const result = page.locator(`a.guide-result[href^="${guide}?"]`);
            await result.waitFor({state: 'visible'});
            await page.getByRole('button', {name: `Remove waterway: ${water}`, exact: true}).waitFor();
            const name = (await result.getByRole('heading').textContent()).trim();
            assert.ok(name);
            await fitsViewport(page);
            await page.reload();
            await result.waitFor({state: 'visible'});
            assert.equal(new URL(page.url()).searchParams.get('state'), state);
            await result.click();
            await page.waitForURL(url => url.pathname === guide);
            await page.getByRole('heading', {name, exact: true, level: 1}).waitFor();
            journey.diagnostic(`${state}: ${water} → ${href.pathname}${href.search} → ${guide} (${name})`);
            await page.goBack();
            await result.waitFor({state: 'visible'});
            await page.goBack();
            await heading.waitFor();
            await link.waitFor({state: 'visible'});
            assert.equal(await search.inputValue(), water);
            await page.reload();
            await link.waitFor({state: 'visible'});
            assert.equal(await stateLink.getAttribute('aria-current'), 'page');
            assert.equal(await search.inputValue(), water);
          }
          assert.deepEqual(errors, []);
          assert.deepEqual(unexpectedOperations, [], 'The flag-off journey issues no trip discovery read or mutation.');
        } finally {
          await context.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
});

test('the water explorer keeps searches entered before the page is interactive', {timeout:45000}, async t=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    for (const {code,query,initial} of [
      {code:'OR',query:'Wilson River',initial:''},
      {code:'WA',query:'Lake Roosevelt',initial:'Puget Sound'},
      {code:'WA',query:'',initial:'Puget Sound'},
    ]) await t.test(code+' '+(query||'clear a saved search'),async()=>{
      const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
      let release;
      const scripts=new Promise(resolve=>{release=resolve;});
      try {
        const page=await context.newPage();
        await context.route('**/*',async route=>{
          const request=route.request();
          if(new URL(request.url()).origin!==origin)return route.abort();
          if(request.resourceType()==='script')await scripts;
          return route.continue();
        });
        const start=new URL('/explore',origin);
        if(code==='WA')start.searchParams.set('state',code);
        if(initial)start.searchParams.set('q',initial);
        await page.goto(start.href,{waitUntil:'commit'});
        const search=page.getByRole('searchbox',{name:'Search waters'});
        await search.fill(query);
        release();
        await page.waitForURL(url=>(url.searchParams.get('q')??'')===query,{timeout:6000});
        await page.waitForFunction(({query})=>{
          const rows=document.querySelectorAll('main a[href^="/guides?"][href*="water="]');
          return query?rows.length===1&&rows[0].textContent===query:rows.length>1;
        },{query});
        await search.press('Enter');
        assert.equal(await search.inputValue(),query);
        assert.equal(await page.getByRole('button',{name:'Clear search'}).count(),query?1:0);
        assert.equal(await page.getByRole('navigation',{name:'Fishing state'}).locator('[aria-current="page"]').innerText(),code==='WA'?'Washington':'Oregon');
        await page.reload();
        assert.equal(await search.inputValue(),query);
      } finally {
        release();
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
});
