import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);

test('paid matches appear once at the top and ordinary identity lookup keeps its order',{timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try{
  for(const width of [390,1366]){
   const context=await browser.newContext({viewport:{width,height:840},serviceWorkers:'block'});
   await context.addCookies([{name:'preview_fixture',value:'allowed',url:origin,httpOnly:true}]);
   try{
    const page=await context.newPage();
    let paidId,fail=false,requests=0;
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());
     if(url.origin!==origin)return route.abort();
     if(url.pathname==='/api/guide-premium/placements'){
      requests++;
      assert.match((await route.request().headerValue('cookie'))??'',/preview_fixture=allowed/);
      assert.equal(await route.request().headerValue('authorization'),null);
      const eligible=url.searchParams.getAll('id');
      return route.fulfill({status:fail?503:200,json:{ids:eligible.includes(paidId)?[paidId]:[]}});
     }
     if(url.pathname==='/api/launch')return route.fulfill({json:{items:[],nextCursor:null}});
     if(url.pathname.startsWith('/api/'))return route.fulfill({json:{}});
     return route.continue();
    });
    const selection=page.getByRole('combobox',{name:'Species',exact:true});
    const cards=page.locator('.guide-result');
    await page.goto(origin+'/guides');
    await selection.selectOption('Halibut');
    await page.waitForResponse(r=>r.url().includes('/api/guide-premium/placements'));
    const organic=await cards.evaluateAll(els=>els.map(el=>({path:new URL(el.href).pathname,name:el.querySelector('h3').textContent})));
    assert.ok(organic.length>=2);
    let candidate=organic.slice(1).find(row=>/^\/guides\/og-\d{7}$/.test(row.path));
    assert.ok(candidate);
    paidId=candidate.path.split('/').pop().replace('og-','OG.');
    await page.reload();
    await cards.first().getByText('Sponsored',{exact:true}).waitFor();
    assert.equal(await cards.first().locator('h3').textContent(),candidate.name);
    const tools=page.locator('summary').filter({hasText:'More filters and gear'});
    const controls=await tools.boundingBox();
    const firstCard=await cards.first().boundingBox();
    assert.ok(controls&&firstCard&&controls.y+controls.height<=firstCard.y,'sponsored results follow the filters');
    assert.equal(await page.locator('.guide-results .search-actions').count(),0);
    assert.equal(await cards.getByText('Sponsored',{exact:true}).count(),1);
    assert.equal(await cards.filter({has:page.getByRole('heading',{name:candidate.name,exact:true})}).count(),1);
    fail=true;
    await page.reload();
    await page.waitForResponse(r=>r.url().includes('/api/guide-premium/placements'));
    assert.equal(await cards.first().locator('h3').textContent(),organic[0].name);
    assert.equal(await cards.getByText('Sponsored',{exact:true}).count(),0);
    const before=requests;
    await page.goto(origin+'/guides?q=Sean+Oregon');
    await cards.first().getByText('Sean Proulx',{exact:true}).waitFor();
    assert.equal(requests,before);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  }
 }finally{await browser.close();}
});
