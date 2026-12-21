import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const profile='/guides/og-0003452';

test('searching sean oregon keeps the first match next to the focused input', {timeout:90000}, async t=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try {
  for(const viewport of [
   {width:390,height:844,mode:'phone'},
   {width:390,height:500,mode:'keyboard'},
   {width:390,height:500,mode:'visual keyboard'},
   {width:1366,height:844,mode:'desktop'},
  ]) for(const unavailable of [false,true]) await t.test(viewport.mode+(unavailable?' unavailable':' available'),async journey=>{
   const {width,height,mode}=viewport;
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
   const page=await context.newPage();
   const unexpected=[];
   page.on('pageerror',error=>unexpected.push(error.message));
   await context.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    if(request.method()==='GET'&&!url.pathname.startsWith('/api/'))return route.continue();
    const input=request.postDataJSON();
    if(process.env.TEST_PREMIUM_PILOT==='1'){
     if(url.pathname==='/api/guide-premium/booking'&&input?.action==='public_links')
      return route.fulfill({json:{bookingUrl:null,websiteUrl:null}});
    }
    if(url.pathname==='/api/launch'){
     if(['public_trip_evidence','public_captain_trip_evidence'].includes(input?.operation)){
      return unavailable?route.fulfill({status:503,json:{error:'launch_unavailable'}}):route.fulfill({json:{items:[],nextCursor:null}});
     }
     if(input?.operation==='public_review_summaries')return route.fulfill({json:{items:input.guides.map(guide=>({...guide,count:0,averageQuality:null}))}});
     if(input?.operation==='public_reviews')return route.fulfill({json:{summary:{count:0,averageQuality:null},reviews:[]}});
     if(input?.operation==='profile_details')return route.fulfill({json:{details:null,attribution:'captain_declared'}});
     if(['review_write_availability','claim_availability'].includes(input?.operation))return route.fulfill({json:{available:false}});
    }
    if(url.pathname==='/api/guide-offerings'&&input?.operation==='public_profile')return route.fulfill({json:{items:[]}});
    unexpected.push(request.method()+' '+url.pathname+' '+input?.operation);
    return route.abort();
   });
   try {
    for(const path of ['/guides','/']){
     await page.goto(origin+path);
     const input=page.getByRole('searchbox',{name:'Search by guide, business, or keyword'});
     await input.fill('sean');
     const cards=page.locator('.guide-results a.guide-result');
     const broad=await cards.getByRole('heading',{level:3}).allTextContents();
     for(const name of ['Sean Proulx','Sean Koepf','Sean Orr'])assert.ok(broad.includes(name),name);
     await input.fill('');
     await input.focus();
     const toggle=page.getByRole('button',{name:'Species, waters and departure ports'});
     if(mode==='keyboard')await page.setViewportSize({width,height});
     if(mode==='visual keyboard')await page.evaluate(height=>{
      Object.defineProperty(visualViewport,'height',{configurable:true,value:height});
      visualViewport.dispatchEvent(new Event('resize'));
     },height);
     if(height===500){
      await toggle.waitFor();
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
     }
     const start=await input.evaluate(element=>({top:element.getBoundingClientRect().top,scroll:scrollY}));
     assert.equal(start.scroll,0,'input is reachable without initial scroll');
     for(const character of 'sean oregon'){
      await page.keyboard.type(character);
      const current=await input.evaluate(element=>({
       focus:element===document.activeElement,top:element.getBoundingClientRect().top,scroll:scrollY,
      }));
      assert.ok(current.focus,'search retains keyboard focus');
      assert.equal(current.scroll,start.scroll);
      assert.equal(current.top,start.top);
     }
     assert.equal(await input.inputValue(),'sean oregon');

     const rank=await cards.getByRole('heading',{level:3}).allTextContents();
     assert.deepEqual(rank,['Sean Proulx']);
     const first=cards.first();
     assert.match(await first.innerText(),/Oregon Adventures? Guide Service/i);
     const inputBox=await input.boundingBox();
     const cardBox=await first.boundingBox();
     const gap=cardBox.y-(inputBox.y+inputBox.height);
     assert.ok(inputBox.y>=0&&gap>=0&&gap<=64,`first card is ${gap}px below the input`);
     const guideBox=await first.getByRole('heading',{name:'Sean Proulx'}).boundingBox();
     const businessBox=await first.getByText(/Oregon Adventures? Guide Service/i).boundingBox();
     for(const [label,box] of [['input',inputBox],['name',guideBox],['business',businessBox]]){
      assert.ok(box.y>=0&&box.y+box.height<=height,`${label} is visible in the ${height}px viewport ${JSON.stringify(box)}`);
     }
     if(height>500)assert.ok(cardBox.y+cardBox.height<=height,'entire first card is in view on the full viewport');
     const count=await page.locator('.results-heading').boundingBox();
     assert.ok(count.y>=cardBox.y+cardBox.height);
     if(unavailable)for(const message of [/^Angler reports are temporarily unavailable/,/^Guide-listed trips are temporarily unavailable/]){
      const notice=await page.getByText(message).boundingBox();
      assert.ok(notice.y>=cardBox.y+cardBox.height);
     }
     const point={x:businessBox.x+Math.min(36,businessBox.width/2),y:businessBox.y+businessBox.height/2};
     const clickedHref=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('a')?.href,point);
     assert.equal(new URL(clickedHref).pathname,profile);
     const advanced=page.locator('summary').filter({hasText:'More filters and gear'});
     assert.equal(await advanced.locator('..').getAttribute('open'),null);
     const toolsBox=await advanced.boundingBox();
     assert.ok(toolsBox.y+toolsBox.height<=cardBox.y,'filter controls precede the matching guide');
     journey.diagnostic(JSON.stringify({route:path,mode,feeds:unavailable?'unavailable':'empty available',
      visibleViewport:{width,height},input:inputBox,firstCard:cardBox,name:guideBox,business:businessBox,
      gap,scrollY:await page.evaluate(()=>scrollY),rank,broad,clickTarget:new URL(clickedHref).pathname}));
     await page.mouse.click(point.x,point.y);
     await page.waitForURL(url=>url.pathname===profile);
     await page.getByRole('heading',{name:'Sean Proulx',level:1}).waitFor();
     if(height===500){
      await page.goto(origin+path);
      if(mode==='visual keyboard')await page.evaluate(height=>{
       Object.defineProperty(visualViewport,'height',{configurable:true,value:height});
       visualViewport.dispatchEvent(new Event('resize'));
      },height);
      await toggle.click();
      for(const label of ['Species','Fishing water or area','Departure port or marina']){
       await page.getByRole('combobox',{name:label,exact:true}).waitFor();
      }
      assert.equal(await toggle.getAttribute('aria-expanded'),'true');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      await page.setViewportSize({width,height:844});
     }
    }
    assert.deepEqual(unexpected,[]);
   } finally {await context.close();}
  });
 } finally {await browser.close();}
});
