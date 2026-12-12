import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
const discovery=process.env.TEST_TRIP_DISCOVERY!=='0';
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);

test('browse species, fishing waters and departures on phone and desktop', {timeout:120000}, async t=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try {
  for(const width of [390,1366]) await t.test(width+'px',async()=>{
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
   const page=await context.newPage();
   page.setDefaultTimeout(12000);
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await context.route('**/*',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    if(request.method()==='GET'&&!url.pathname.startsWith('/api/'))return route.continue();
    const body=request.postDataJSON();
    if(process.env.TEST_PREMIUM_PILOT==='1'){
     if(url.pathname==='/api/guide-premium/booking'&&body?.action==='public_links')
      return route.fulfill({json:{bookingUrl:null,websiteUrl:null}});
     if(url.pathname==='/api/guide-premium/placements'&&request.method()==='GET'&&url.searchParams.has('id'))
      return route.fulfill({json:{ids:[]}});
    }
    if(url.pathname==='/api/launch'){
     if(['public_trip_evidence','public_captain_trip_evidence'].includes(body?.operation))return route.fulfill({json:{items:[],nextCursor:null}});
     if(body?.operation==='public_review_summaries')return route.fulfill({json:{items:body.guides.map(guide=>({...guide,count:0,averageQuality:null}))}});
     if(body?.operation==='profile_details')return route.fulfill({json:{details:null,attribution:'captain_declared'}});
     if(body?.operation==='public_reviews')return route.fulfill({json:{summary:{count:0,averageQuality:null},reviews:[]}});
     if(['review_write_availability','claim_availability'].includes(body?.operation))return route.fulfill({json:{available:false}});
    }
    if(url.pathname==='/api/guide-offerings'&&body?.operation==='public_profile')return route.fulfill({json:{items:[]}});
    errors.push(request.method()+' '+url.pathname+' '+body?.operation);
    return route.abort();
   });
   const species=page.getByRole('combobox',{name:'Species',exact:true});
   const water=page.getByRole('combobox',{name:/^Fishing water/});
   const port=page.getByRole('combobox',{name:'Departure port or marina',exact:true});
   const text=page.getByRole('searchbox',{name:'Search by guide, business, or keyword'});
   const rod=page.locator('.guide-result[href^="/guides/og-0002193?"]');
   const advanced=page.locator('details').filter({has:page.getByText('More filters and gear',{exact:true})}).first();
   try {
    for(const path of ['/','/guides']){
     await page.goto(origin+path);
     const layout=await page.locator('.directory-panel').evaluate(panel=>
      [...panel.querySelectorAll('select,input[type=search]')].filter(control=>control.getClientRects().length).slice(0,4).map(control=>control.labels[0].firstChild.textContent.trim()));
     assert.deepEqual(layout,['Species',discovery?'Fishing water or area':'Fishing waters','Departure port or marina','Search by guide, business, or keyword']);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     assert.equal(await advanced.getAttribute('open'),null);
     const results=page.locator('.guide-results');
     const cards=results.locator('a.guide-result');
     await cards.first().waitFor();
     assert.deepEqual(await cards.getByRole('heading',{level:3}).allTextContents().then(names=>names.slice(0,2)),['Aaron Berg','Aaron Haaheim']);
     assert.equal(await results.locator(':scope > details, :scope > .search-actions, :scope > .results-heading').count(),0);
     const verifyOrder=async()=>{
      const first=await cards.first().boundingBox();
      const controls=[advanced,page.getByRole('button',{name:'Copy search link'}),page.getByRole('link',{name:'Open search in directory'}),page.getByRole('button',{name:'Clear all filters'}),page.locator('.results-heading')];
      const missingGuide=page.getByRole('link',{name:'My guide isn’t listed'});
      if(await missingGuide.count())controls.push(missingGuide);
      for(const control of controls){
       const box=await control.boundingBox();
       assert.ok(box&&first&&box.y+box.height<=first.y,'all search tools and the count precede the first guide');
      }
     };
     await verifyOrder();
     await page.getByRole('button',{name:'Next →'}).click();
     await page.waitForURL(url=>url.searchParams.get('page')==='2');
     await verifyOrder();
     await page.getByRole('button',{name:'← Previous'}).click();
     await cards.first().getByRole('heading',{name:'Aaron Berg'}).waitFor();
     await page.getByRole('button',{name:'Washington',exact:true}).click();
     assert.equal(await port.getByRole('option',{name:'Port of Kalama Marina',exact:true}).count(),1);
     assert.equal(await port.getByRole('option',{name:"Fred's Marina",exact:true}).count(),0);
     await page.getByRole('button',{name:'Oregon',exact:true}).click();
     assert.equal(await port.getByRole('option',{name:'Port of Kalama Marina',exact:true}).count(),0);
     for(const name of ["Fred's Marina",'Sportcraft Boat Ramp (Oregon City)','Chinook Landing Marine Park (Fairview)']){
      await port.selectOption({label:name});
      await page.waitForURL(url=>url.searchParams.get('port')===name);
      await page.reload();
      await page.getByRole('button',{name:'Remove departure port: '+name,exact:true}).waitFor();
      assert.equal(await port.inputValue(),name);
      assert.equal(await water.inputValue(),'All advertised waters');
     }
     await port.selectOption('');
     await species.selectOption('Coho Salmon');
     await water.selectOption({label:'Pacific Ocean'});
     assert.equal(await water.locator('option[value="Garibaldi"]').count(),0);
     await port.selectOption('Warrenton');
     await rod.waitFor();
     assert.doesNotMatch(await rod.getAttribute('href'),/intent=review/);
     const address=page.url();
     assert.match(address,/water=(?:or-pacific-ocean|Pacific\+Ocean)&port=Warrenton&species=Coho\+Salmon$/);
     await page.evaluate(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async url=>{window.browseCopiedUrl=url;}}});
     });
     await page.getByRole('button',{name:'Copy search link'}).click();
     await page.getByText('Search link copied.',{exact:true}).waitFor();
     const shared=new URL(await page.evaluate(()=>window.browseCopiedUrl));
     assert.equal(shared.pathname,'/guides');
     assert.equal(shared.search,new URL(address).search);
     await port.selectOption('Garibaldi');
     await page.getByRole('button',{name:'Remove departure port: Garibaldi'}).waitFor();
     assert.equal(await rod.count(),0);
     await page.goBack();
     await page.waitForURL(address);
     await rod.waitFor();
     await page.reload();
     await rod.waitFor();
     assert.equal(await port.inputValue(),'Warrenton');
     await rod.click();
     await page.waitForURL(url=>url.pathname==='/guides/og-0002193');
     await page.getByRole('heading',{name:'Roderick Shulley',level:1}).waitFor();
     await page.getByRole('link',{name:'← Search guides'}).click();
     await page.waitForURL(address);
     await rod.waitFor();
    }
    await page.goto(origin+'/guides');
    const suggestions=page.getByRole('group',{name:'Options for this trip'});
    assert.equal(await suggestions.count(),0);
    await species.selectOption('Coho Salmon');
    const sonar=suggestions.getByRole('checkbox',{name:/LiveScope/});
    await sonar.waitFor();
    assert.equal(await sonar.isChecked(),false);
    await sonar.check();
    await page.waitForURL(url=>url.searchParams.get('gear')==='forward-facing-sonar');
    await page.reload();
    assert.equal(await sonar.isChecked(),true);
    await sonar.uncheck();
    await water.selectOption({label:'Columbia River'});
    for(const name of ['Heated boat','Covered boat']){
     const option=suggestions.getByRole('checkbox',{name,exact:true});
     await option.waitFor();
     assert.equal(await option.isChecked(),false);
    }
    await water.selectOption({label:'Pacific Ocean'});
    const toilet=suggestions.getByRole('checkbox',{name:'Onboard toilet (head)'});
    await toilet.check();
    await page.waitForURL(url=>url.searchParams.get('gear')==='onboard-restroom');
    await page.reload();
    assert.equal(await toilet.isChecked(),true);
    assert.equal(await page.locator('summary').filter({hasText:'More filters and gear'}).locator('..').getAttribute('open'),null);
    await page.goto(origin+'/guides?state=Oregon&water=Garibaldi');
    await page.waitForURL(url=>url.searchParams.get('port')==='Garibaldi'&&!url.searchParams.has('water'));
    await rod.waitFor();
    await page.getByRole('button',{name:'Clear all filters'}).click();
    await text.fill('Rod Shulley');
    await rod.waitFor();
    await advanced.locator(':scope > summary').click();
    assert.equal(new URL(await page.getByRole('link',{name:'Open search in directory'}).getAttribute('href'),origin).searchParams.get('q'),'Rod Shulley');
    await page.getByRole('button',{name:'Remove search: Rod Shulley'}).click();
    assert.equal(await text.inputValue(),'');
    assert.equal(await text.evaluate(input=>input===document.activeElement),true);
    await page.goto(origin+'/guides?state=Washington&port=Ilwaco&species=Salmon&water=Buoy+10');
    await page.getByRole('heading',{name:'Charter offerings'}).waitFor();
    await page.getByText('Roam Yacht Charters',{exact:true}).waitFor();
    const charter=page.getByRole('region',{name:'Charter offerings'});
    assert.equal(await charter.getByRole('link').count(),0);
    await page.goto(origin+'/guides?state=Oregon&q=Bandon+halibut');
    const citation=charter.getByRole('link',{name:'Port authority listing for Prowler Charters'});
    await citation.waitFor();
    assert.equal(await citation.getAttribute('href'),'https://www.portofbandon.com/prowler-charters');
    await page.goto(origin+'/guides?gear=forward-facing-sonar');
    await page.getByRole('button',{name:/Remove gear: Forward-facing sonar/}).waitFor();
    const selectedSummary=page.locator('summary').filter({hasText:'More filters and gear'});
    assert.match(await selectedSummary.innerText(),/Forward-facing sonar/);
    assert.equal(await selectedSummary.locator('..').getAttribute('open'),null);
    await selectedSummary.click();
    assert.equal(await page.getByRole('combobox',{name:'Gear',exact:true}).inputValue(),'forward-facing-sonar');
    assert.deepEqual(errors,[]);
   } finally {await context.close();}
  });
 } finally {await browser.close();}
});
