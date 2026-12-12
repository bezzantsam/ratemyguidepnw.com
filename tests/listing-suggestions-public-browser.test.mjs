import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const origin = process.env.TEST_BASE_URL;
const issuer = new URL(process.env.TEST_SUPABASE_URL);
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(issuer.hostname,'127.0.0.1');
assert.notEqual(issuer.origin, origin);
const id = '20000000-0000-4000-8000-000000000003';
const row = {id, name:'Fixture Alder Run Guide', state:'WA', area:'Olympic Peninsula'};
const headers = {'Content-Type':'application/json'};

test('approved community listings open from the directory search and never use a registry review identity',async()=>{
  const seen = [];
  const backend = createServer(async(req,res)=>{
    const data=[];
    for await (const part of req) data.push(part);
    const args=JSON.parse(Buffer.concat(data).toString() || '{}');
    const operation=req.url.split('/').at(-1);
    if(operation==='rmg_public_suggested_listings_v1') {
      seen.push('list');
      res.writeHead(200,headers).end(JSON.stringify([{...row, website:'private-fixture.invalid'}]));
    } else if(operation==='rmg_public_suggested_listing_v1') {
      seen.push('detail');
      res.writeHead(200,headers).end(JSON.stringify(args.p_id===id?{...row,submitter:'private-fixture.invalid'}:null));
    } else res.writeHead(404,headers).end('{}');
  });
  await new Promise((resolve,reject)=>{backend.once('error',reject);backend.listen(Number(issuer.port),'127.0.0.1',resolve);});
  let browser;
  try {
    browser=await chromium.launch({headless:true, executablePath:process.env.BROWSER_EXECUTABLE});
    const context = await browser.newContext({viewport:{width:390,height:844}});
    const page = await context.newPage();
    const reviewReads=[];
    await page.route('**/api/launch',route=>{
      reviewReads.push(route.request().postData() || '');
      return route.fulfill({json:{items:[]}});
    });
    for(const finder of ['/guides']){
      await page.goto(origin+finder+'?q=Fixture+Alder+Run+Guide&state=Washington');
      const card=page.getByRole('link').filter({has:page.getByRole('heading',{name:row.name})});
      await card.waitFor();
      assert.equal(new URL(await card.getAttribute('href'),origin).hash,'');
      await card.click();
      await page.getByRole('heading',{level:1,name:row.name}).waitFor();
      assert.equal(new URL(page.url()).pathname,'/listings/'+id);
      assert.doesNotMatch(await page.locator('main').innerText(),/private-fixture\.invalid/);
      assert.equal(await page.locator('a[href*="intent=review"]').count(),0);
      const back=page.getByRole('link',{name:/Back to rating search|Search guides/});
      await back.click();
      await card.waitFor();
      assert.equal(new URL(page.url()).pathname,finder);
    }
    assert.ok(seen.includes('list') && seen.includes('detail'));
    assert.ok(reviewReads.every(body=>!body.includes(id)));
    assert.equal((await page.request.get(origin+'/listings/20000000-0000-4000-8000-000000000009')).status(),404);
    await page.goto(origin+'/guides?q=Fixture+Alder+Run+Guide&state=Oregon');
    await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:row.name}).count(),0);
  } finally {
    if(browser) await browser.close();
    await new Promise(resolve=>backend.close(resolve));
  }
});
