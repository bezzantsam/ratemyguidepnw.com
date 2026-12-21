import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.MVP_BASE_URL;
const executablePath=process.env.BROWSER_EXECUTABLE;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(executablePath);
const orId='OG.0000047';
const trip=(place,months)=>({sourceJurisdiction:'OR',sourceId:orId,trip:{
  jurisdiction:'WA',species:['Striped bass'],waterwayId:place,waters:place?['Quinault River']:[],
  areas:[],methodIds:['trolling'],gearIds:['forward-facing-sonar'],months,ports:[],
}});

test('public OR and WA contributions refresh on home and directory', {timeout:180000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();
    let available=true, observations=[], reads=0;
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',async route=>{
      const request=route.request();const url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      const json=data=>route.fulfill({json:data});
      if(url.pathname==='/api/guide-offerings')return json({items:[],nextCursor:null});
      if(url.pathname!=='/api/launch'||request.method()!=='POST')return route.continue();
      const body=request.postDataJSON();
      if(body.operation!=='public_trip_evidence')return json({items:[],nextCursor:null});
      if(body.jurisdiction==='OR')reads++;
      if(!available&&body.jurisdiction==='OR')return route.fulfill({status:503,body:'unavailable'});
      return json({items:body.jurisdiction==='OR'?observations:[],nextCursor:null});
    });
    for(const path of ['/','/guides']){
      const startReads=reads;
      available=true;observations=[trip('wa-quinault-river',[2]),trip(null,[1])];
      const query=new URLSearchParams({state:'Washington',q:orId,water:'wa-quinault-river',species:'Striped bass'});
      await page.goto(origin+path+'?'+query,{waitUntil:'domcontentloaded'});
      const result=page.locator('.saved-guide-row').filter({hasText:'Reported by anglers'});
      await result.waitFor();
      assert.equal(await result.count(),1);
      assert.match(await result.innerText(),/Quinault River/);
      assert.match(await result.innerText(),/February/);
      assert.doesNotMatch(await result.innerText(),/January/);
      if(path!=='/guides')assert.match(await result.getByRole('link').getAttribute('href'),/intent=review/);
      const select=page.getByRole('combobox',{name:'Fishing water or area'});
      assert.equal(await select.inputValue(),'wa-quinault-river');
      assert.ok(await select.locator('option[value="wa-queets-river"]').count());
      assert.ok(await select.locator('option[value="wa-olympic-peninsula"]').count());
      const gear=page.getByRole('combobox',{name:'Gear',exact:true});
      assert.equal(await gear.locator('option').count(),13);
      assert.ok(await gear.locator('option[value="forward-facing-sonar"]').count());
      assert.equal(await gear.locator('option[value="clam-guns"]').count(),0);
      observations=[trip(null,[1])];
      await page.evaluate(()=>{const channel=new BroadcastChannel('rmg:public-review-ratings:v1');channel.postMessage('*');channel.close();});
      await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
      assert.equal(await select.inputValue(),'wa-quinault-river');
      assert.equal(await page.getByRole('combobox',{name:'Species',exact:true}).inputValue(),'Striped bass');
      observations=[trip('wa-quinault-river',[2])];
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await result.waitFor();
      available=false;
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
      await page.getByText('Angler reports are temporarily unavailable for Oregon.').waitFor();
      await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
      assert.equal(await select.inputValue(),'wa-quinault-river');
      assert.match(page.url(),/species=Striped\+bass/);
      assert.ok(reads-startReads>=4,path+' reads initial evidence and three refreshes');
    }
    available=true;
    await page.goto(origin+'/guides?gear=clam-guns',{waitUntil:'domcontentloaded'});
    await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    await page.getByRole('button',{name:'Remove unavailable filter'}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('unavailable'),'1');
    assert.doesNotMatch(await page.locator('.directory-panel').innerText(),/clam guns/i);
    assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();}
});

test('approved captain and published angler evidence stay independent on bookmarked filters and Back', {timeout:90000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    let waAvailable=true,waApproved=true,anglerPublished=true,oregonReads=0,washingtonReads=0;
    let releaseLoading;
    const firstPage=new Promise(resolve=>{releaseLoading=resolve;});
    const approved=(sourceJurisdiction,sourceId)=>({sourceJurisdiction,sourceId,trip:{
      jurisdiction:'WA',species:['Halibut'],waterwayId:'wa-quinault-river',waters:['Quinault River'],
      areas:[],methodIds:[],gearIds:['forward-facing-sonar'],months:[6,7],ports:[{state:'WA',name:'Westport Marina'}],
    }});
    const observation={...trip('wa-quinault-river',[6]),trip:{...trip('wa-quinault-river',[6]).trip,species:['Halibut'],methodIds:[],gearIds:['forward-facing-sonar']}};
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      const json=data=>route.fulfill({json:data});
      assert.notEqual(url.pathname,'/api/guide-offerings');
      if(url.pathname==='/api/launch'&&request.method()==='POST'){
        const input=request.postDataJSON();
        if(input.operation==='public_captain_trip_evidence'){
          assert.deepEqual(Object.keys(input).sort(),['afterSourceId','jurisdiction','limit','operation']);
          assert.equal(request.headers().authorization,undefined);
          if(input.jurisdiction==='OR'){
            oregonReads++;
            await firstPage;
            return json({items:[approved('OR',orId)],nextCursor:null});
          }
          washingtonReads++;
          if(!waAvailable)return route.fulfill({status:503,body:'unavailable'});
          return json({items:waApproved?[approved('WA','wa-030')]:[],nextCursor:null});
        }
        if(input.operation==='public_trip_evidence'){
          assert.equal(request.headers().authorization,undefined);
          return json({items:anglerPublished&&input.jurisdiction==='OR'?[observation]:[],nextCursor:null});
        }
        return json({items:[]});
      }
      return route.continue();
    });
    const query=new URLSearchParams({state:'Washington',q:'Halibut',water:'wa-quinault-river',
      species:'Halibut',gear:'forward-facing-sonar',month:'6'});
    await page.goto(origin+'/guides?'+query,{waitUntil:'domcontentloaded'});
    await page.getByText('Loading public trip information…').waitFor();
    assert.equal(await page.getByRole('combobox',{name:'Fishing water or area'}).isDisabled(),true);
    assert.equal(new URL(page.url()).searchParams.get('q'),'Halibut');
    releaseLoading();

    const wa=page.locator('.saved-guide-row').filter({has:page.locator('a[href^="/washington/wa-030"]')});
    const or=page.locator('.saved-guide-row').filter({has:page.locator('a[href^="/guides/og-0000047"]')});
    const select=page.getByRole('combobox',{name:'Fishing water or area'});
    const signal=()=>page.evaluate(()=>{const channel=new BroadcastChannel('rmg:public-review-ratings:v1');channel.postMessage('WA:wa-030');channel.close();});
    await wa.getByText(/Listed by the guide:.*Water fished: Quinault River/).waitFor();
    await or.getByText(/Reported by anglers:.*Water fished: Quinault River/).waitFor();
    assert.match(await wa.innerText(),/Departure port: Westport.*June.*July/);
    const bookmarked=new URL(page.url()).search;
    assert.match(await wa.getByRole('link').getAttribute('href'),/returnTo=/);

    await select.selectOption('wa-queets-river');
    await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    const readsBeforeBack=washingtonReads;
    const backRefresh=page.waitForResponse(response=>response.url()===origin+'/api/launch'&&
      response.request().postDataJSON().operation==='public_captain_trip_evidence'&&response.request().postDataJSON().jurisdiction==='WA');
    await page.goBack();
    await wa.getByText(/Listed by the guide:.*Water fished: Quinault River/).waitFor();
    await backRefresh;
    assert.ok(washingtonReads>readsBeforeBack);
    assert.equal(new URL(page.url()).search,bookmarked);

    waApproved=false;
    await signal();
    await wa.getByText(/Listed by the guide/).waitFor({state:'detached'});
    await or.getByText(/Reported by anglers/).waitFor();
    anglerPublished=false;
    await signal();
    await or.getByText(/Reported by anglers/).waitFor({state:'detached'});
    await or.getByText(/Listed by the guide:.*Water fished: Quinault River/).waitFor();
    waAvailable=false;
    await signal();
    await page.getByText('Guide-listed trips are temporarily unavailable for Washington.').waitFor();
    await or.getByText(/Listed by the guide:.*Water fished: Quinault River/).waitFor();
    assert.equal(new URL(page.url()).search,bookmarked);
    assert.equal(await select.inputValue(),'wa-quinault-river');
    assert.ok(oregonReads>=5);

    waAvailable=true;waApproved=true;anglerPublished=true;
    query.delete('state');
    await page.goto(origin+'/guides?'+query,{waitUntil:'domcontentloaded'});
    await wa.getByText(/Listed by the guide:.*Water fished: Quinault River/).waitFor();
    await or.getByText(/Reported by anglers:.*Water fished: Quinault River/).waitFor();
    assert.equal(await page.getByRole('button',{name:'All guides'}).getAttribute('aria-pressed'),'true');
    assert.equal(new URL(page.url()).searchParams.get('q'),'Halibut');
    assert.deepEqual(errors,[]);
    await context.close();
  } finally {await browser.close();}
});

test('Gear sits beside search and summarizes only matching trip evidence on desktop and phone', {timeout:120000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    for(const width of [1280,390]){
      const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
      const page=await context.newPage();
      page.setDefaultTimeout(15000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      const evidence=(gearIds,month)=>({
        sourceJurisdiction:'OR',sourceId:orId,trip:{jurisdiction:'OR',species:['Halibut'],waterwayId:null,
          waters:[],areas:[],methodIds:[],gearIds,months:[month],ports:[]},
      });
      await context.route('**/*',route=>{
        const request=route.request(),url=new URL(request.url());
        if(url.origin!==origin)return route.abort();
        if(url.pathname!=='/api/launch'||request.method()!=='POST')return route.continue();
        const {operation,jurisdiction}=request.postDataJSON();
        let items=[];
        if(jurisdiction==='OR'&&operation==='public_captain_trip_evidence'){
          items=[evidence(['fishfinders'],6),evidence(['manual-downriggers','electric-downriggers'],6)];
        }else if(jurisdiction==='OR'&&operation==='public_trip_evidence'){
          items=[evidence(['clam-guns'],5),evidence([],4),evidence(['forward-facing-sonar'],7)];
        }
        return route.fulfill({json:{items,nextCursor:null}});
      });
      await page.goto(origin+'/guides',{waitUntil:'domcontentloaded'});
      const gear=page.getByRole('combobox',{name:'Gear',exact:true});
      const search=page.getByRole('searchbox');
      await search.fill(orId);
      const card=page.locator('a.guide-result[href^="/guides/og-0000047"]');
      const summary=card.locator('.listing-gear');
      await summary.getByText('Gear on board',{exact:true}).waitFor();
      assert.equal(await card.locator('.guide-rating-tile').count(),1);
      assert.deepEqual(await summary.locator('dt').allTextContents(),['Guide-listed','Guide-listed','Angler-reported']);
      assert.deepEqual(await summary.locator('dd').allTextContents(),['Fish finder','Downriggers','Forward-facing sonar (LiveScope)']);
      assert.doesNotMatch(await summary.innerText(),/skill|expert|\bused\b|clam guns/i);
      assert.equal(await gear.locator('option').count(),13);
      assert.equal(await gear.locator('option').nth(1).getAttribute('value'),'forward-facing-sonar');
      await page.getByText('e.g. LiveScope',{exact:true}).waitFor();
      const gearBox=await gear.boundingBox(),searchBox=await search.boundingBox();
      const areaBox=await page.getByRole('combobox',{name:'Area',exact:true}).boundingBox();
      assert.ok(gearBox&&searchBox&&areaBox);
      assert.ok(gearBox.y<areaBox.y&&gearBox.x>=0&&gearBox.x+gearBox.width<=width+1);
      if(width===390)assert.ok(gearBox.y>searchBox.y&&gearBox.y-searchBox.y<125);
      else assert.ok(Math.abs(gearBox.y-searchBox.y)<5&&gearBox.x>=searchBox.x+searchBox.width);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));

      await gear.selectOption('forward-facing-sonar');
      assert.equal(new URL(page.url()).searchParams.get('gear'),'forward-facing-sonar');
      assert.deepEqual(await summary.locator('dt').allTextContents(),['Angler-reported']);
      assert.match(await card.innerText(),/July/);
      assert.doesNotMatch(await card.innerText(),/Downriggers|Fish finder|June|April|May/);
      await page.getByRole('button',{name:'Remove gear: Forward-facing sonar (LiveScope)'}).click();
      assert.equal(await gear.evaluate(el=>el===document.activeElement),true);
      await search.fill('ActiveTarget');
      await summary.waitFor();
      assert.deepEqual(await summary.locator('dd').allTextContents(),['Forward-facing sonar (LiveScope)']);
      await search.fill('OG.0003862');
      const other=page.locator('a.guide-result[href^="/guides/og-0003862"]');
      await other.waitFor();
      assert.equal(await other.locator('.listing-gear').count(),0);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});

test('matched boat and electronics stay on one trip and preserve the canonical review return', {timeout:90000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const page=await context.newPage();
    const unexpected=[],errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const row=(boat,gearIds)=>({sourceJurisdiction:'OR',sourceId:orId,trip:{
      jurisdiction:'OR',species:['Halibut'],waterwayId:null,waters:[],areas:[],methodIds:[],gearIds,months:[6],ports:[],boat,
    }});
    const hewes={brand:'Hewescraft',model:'Sea Runner'};
    const duck={brand:'Duckworth',model:'18 Advantage'};
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
      if(request.method()==='GET')return route.continue();
      const body=request.postDataJSON();
      const json=data=>route.fulfill({json:data});
      if(url.pathname==='/api/guide-offerings'&&body.operation==='public_profile')return json({profile:null});
      if(url.pathname==='/api/launch'){
        switch(body.operation){
          case 'public_captain_trip_evidence':return json({items:body.jurisdiction==='OR'?
            [row(hewes,['forward-facing-sonar','covered-boat']),row(duck,['marine-radar','heated-boat'])]:[],nextCursor:null});
          case 'public_trip_evidence':return json({items:body.jurisdiction==='OR'?
            [row(hewes,['thermal-camera','gps-anchor']),row({brand:'private custom vessel',model:'private serial'},['fishfinders'])]:[],nextCursor:null});
          case 'public_review_summaries':return json({items:body.guides.map(guide=>({...guide,count:0,averageQuality:null}))});
          case 'public_reviews':return json({summary:{count:0,averageQuality:null},reviews:[]});
          case 'review_write_availability':
          case 'claim_availability':return json({available:false});
          case 'profile_details':return json({details:null});
        }
      }
      unexpected.push(url.pathname+':'+body.operation);
      return route.abort();
    });
    const start='/?state=Oregon&gear=Garmin+Force+Anchor+Lock&features=thermal-camera&boatMake=Hewescraft&boatModel=Sea+Runner';
    await page.goto(origin+start);
    const card=page.locator('a.guide-result[href^="/guides/og-0000047"]');
    const summary=card.locator('.listing-gear');
    await summary.getByText('Angler-reported',{exact:true}).waitFor();
    assert.match(await summary.innerText(),/Hewescraft Sea Runner.*GPS anchor.*Thermal camera/s);
    assert.doesNotMatch(await card.innerText(),/Guide-listed|Duckworth|private/);
    const exact=new URL(page.url()).search;
    assert.equal(new URL(page.url()).searchParams.get('gear'),'gps-anchor');
    const href=new URL(await card.getAttribute('href'),origin);
    assert.equal(href.pathname,'/guides/og-0000047');
    assert.equal(href.hash,'#write-review');
    assert.equal(href.searchParams.get('returnTo'),'/'+exact);
    await card.click();
    const back=page.getByRole('link',{name:/Back to rating search/});
    await back.click();
    await summary.getByText('Angler-reported',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).search,exact);
    await page.reload();
    await summary.getByText('Angler-reported',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).search,exact);
    await page.getByText('Boat and additional features (filtered)',{exact:true}).click();
    await page.getByRole('checkbox',{name:'Covered boat',exact:true}).check();
    await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    await page.getByRole('button',{name:'Remove feature: Covered boat',exact:true}).click();
    await summary.getByText('Angler-reported',{exact:true}).waitFor();

    const lookups=[
      ['q=ActiveTarget+2','Guide-listed',/Sea Runner.*LiveScope/],
      ['q=FLIR','Angler-reported',/Sea Runner.*Thermal camera/],
      ['q=Hewescraft+Sea+Runner','Guide-listed',/Sea Runner.*LiveScope/],
      ['gear=marine-radar&features=heated-boat','Guide-listed',/18 Advantage.*Marine radar.*Heated boat/],
      ['method=fishfinders','Angler-reported',/Fish finder/],
    ];
    for(const [query,role,expected] of lookups){
      await page.goto(origin+'/guides?'+query);
      const detail=summary.locator('dl div').filter({hasText:role}).getByText(expected);
      await detail.waitFor();
      assert.doesNotMatch(await summary.innerText(),/private custom vessel|private serial/);
    }
    await page.goto(origin+'/guides?gear=marine-radar&features=covered-boat&boatMake=Hewescraft');
    await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    await context.close();
  } finally {await browser.close();}
});
