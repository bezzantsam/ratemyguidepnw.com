import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.MVP_BASE_URL;
const executablePath=process.env.BROWSER_EXECUTABLE;
const discovery=process.env.RMG_TRIP_DISCOVERY_ENABLED;
const offerings=process.env.RMG_GUIDE_OFFERINGS_ENABLED;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(executablePath);
assert.match(discovery??'',/^(true|false)$/);
assert.match(offerings??'',/^(true|false)$/);
const showsDiscovery=discovery==='true';
const showsOfferings=offerings==='true';
const or={jurisdiction:'OR',sourceId:'OG.0003862',path:'/guides/og-0003862'};
const wa={jurisdiction:'WA',sourceId:'wa-030',path:'/washington/wa-030'};
const gear='forward-facing-sonar';
const publicEvidenceOperations=['public_trip_evidence','public_captain_trip_evidence'];
const otherPublicOperations={
  public_reviews:{summary:{count:0,averageQuality:null},reviews:[]},
  review_write_availability:{available:false},
  claim_availability:{available:false},
  profile_details:{details:null},
};

function fullOffering(source){
  return {jurisdiction:source.jurisdiction,sourceId:source.sourceId,publishedVersion:1,
    attribution:'captain_declared',vessels:[],offerings:[{
      id:'p1',title:source.jurisdiction+' full offering fixture',jurisdiction:source.jurisdiction,
      waterway:'Columbia River',launchArea:'Astoria',species:['Halibut'],months:[6],methodIds:[],
      gearIds:[gear],vesselId:null,duration:'half_day',bookingStyle:'call_to_confirm',
      tripFeatures:{price:{cents:24500,basis:'per_person'}},
    }]};
}

test(`directory request boundary with discovery ${discovery} and offerings ${offerings}`,{timeout:90000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();
    const requests=[],unexpected=[],pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
      if(request.method()==='GET')return route.continue();
      const body=request.postDataJSON();
      const json=data=>route.fulfill({json:data});
      requests.push({path:url.pathname,body,authorization:request.headers().authorization});
      if(url.pathname==='/api/launch'&&body.operation==='public_review_summaries'){
        return json({items:body.guides.map(guide=>({...guide,count:0,averageQuality:null}))});
      }
      if(url.pathname==='/api/launch'&&Object.hasOwn(otherPublicOperations,body.operation)){
        return json(otherPublicOperations[body.operation]);
      }
      if(url.pathname==='/api/launch'&&publicEvidenceOperations.includes(body.operation)){
        const items=body.operation==='public_captain_trip_evidence'&&body.jurisdiction==='OR'?[{
          sourceJurisdiction:'OR',sourceId:or.sourceId,trip:{jurisdiction:'OR',
            species:['Halibut'],waterwayId:null,waters:[],areas:[],methodIds:[],gearIds:[gear,'marine-radar','covered-boat'],months:[6],ports:[],boat:{brand:'Hewescraft',model:'Sea Runner'}},
        }]:body.operation==='public_trip_evidence'&&body.jurisdiction==='WA'?[{
          sourceJurisdiction:'WA',sourceId:wa.sourceId,trip:{jurisdiction:'WA',
            species:['Halibut'],waterwayId:null,waters:[],areas:[],methodIds:[],gearIds:['thermal-camera','heated-boat'],
            months:[7],ports:[],boat:{brand:'Arima',model:'19 Sea Ranger'}},
        }]:[];
        return json({items,nextCursor:null});
      }
      if(url.pathname==='/api/guide-offerings'&&body.operation==='public_profile'){
        const source=[or,wa].find(source=>source.sourceId===body.sourceId&&source.jurisdiction===body.jurisdiction);
        if(source)return json({profile:fullOffering(source)});
      }
      unexpected.push(url.pathname+':'+body.operation);
      return json({items:[],nextCursor:null});
    });

    for(const path of ['/','/guides']){
      const from=requests.length;
      const url=new URL(path,origin);
      url.searchParams.set('q',or.sourceId);
      url.searchParams.set('gear',gear);
      await page.goto(url.href,{waitUntil:'networkidle'});
      const filter=page.getByRole('combobox',{name:'Gear',exact:true,disabled:false});
      await filter.waitFor();
      assert.equal(await filter.inputValue(),gear);
      const listing=page.locator('.saved-guide-row').filter({has:page.locator(`a[href^="${or.path}"]`)});
      if(showsDiscovery&&showsOfferings){
        await listing.locator('.listing-gear dl div').filter({hasText:'Guide-listed'}).getByText(/Forward-facing sonar \(LiveScope\)/).waitFor();
      }else{
        await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
      }
      await page.getByText('Boat and additional features',{exact:true}).click();
      await page.getByRole('checkbox',{name:'Marine radar',exact:true}).check();
      await page.getByRole('checkbox',{name:'Covered boat',exact:true}).check();
      await page.getByRole('combobox',{name:'Boat make',exact:true}).selectOption('Hewescraft');
      await page.getByRole('combobox',{name:'Boat model',exact:true}).selectOption('Sea Runner');
      const parameters=new URL(page.url()).searchParams;
      assert.equal(parameters.get('features'),'marine-radar,covered-boat');
      assert.equal(parameters.get('boatMake'),'Hewescraft');
      assert.equal(parameters.get('boatModel'),'Sea Runner');
      if(showsDiscovery&&showsOfferings){
        await listing.locator('.listing-gear dd').filter({hasText:/Hewescraft Sea Runner.*Marine radar.*Covered boat/}).waitFor();
      }else{
        await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
      }
      await page.getByRole('button',{name:'Remove boat: Hewescraft Sea Runner',exact:true}).click();
      await page.getByRole('button',{name:'Remove feature: Marine radar',exact:true}).click();
      await page.getByRole('button',{name:'Remove feature: Covered boat',exact:true}).click();
      await page.getByRole('button',{name:'Remove gear: Forward-facing sonar (LiveScope)',exact:true}).click();
      await listing.getByRole('heading',{name:'Jerad Sorber',exact:true}).waitFor();
      await listing.getByText('No reviews yet',{exact:true}).waitFor();
      assert.doesNotMatch(await listing.innerText(),/full offering fixture|\$245/);
      await page.waitForLoadState('networkidle');
      const directoryRequests=requests.slice(from);
      assert.ok(directoryRequests.every(item=>item.path==='/api/launch'&&item.authorization===undefined));
      assert.ok(directoryRequests.some(item=>item.body.operation==='public_review_summaries'),
        'rating summaries remain available independently');
      for(const operation of publicEvidenceOperations){
        const items=directoryRequests.filter(item=>item.body.operation===operation);
        const expected=showsDiscovery&&(operation==='public_trip_evidence'||showsOfferings);
        assert.deepEqual([...new Set(items.map(item=>item.body.jurisdiction))].sort(),expected?['OR','WA']:[]);
        const cursorKey=operation==='public_trip_evidence'?'afterCursor':'afterSourceId';
        for(const {body} of items)assert.deepEqual(body,{operation,jurisdiction:body.jurisdiction,[cursorKey]:null,limit:100});
      }
    }

    const thermalSearch=origin+'/guides?state=Washington&gear=FLIR&features=heated-boat&boatMake=Arima&boatModel=19+Sea+Ranger';
    await page.goto(thermalSearch,{waitUntil:'networkidle'});
    assert.equal(new URL(page.url()).searchParams.get('gear'),'thermal-camera');
    if(showsDiscovery){
      await page.locator('a.guide-result[href^="/washington/wa-030"]').locator('.listing-gear dd')
        .getByText(/Arima 19 Sea Ranger.*Thermal camera.*Heated boat/).waitFor();
    }else{
      await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
    }

    for(const source of [or,wa]){
      const from=requests.length;
      await page.goto(origin+source.path,{waitUntil:'networkidle'});
      const title=page.getByRole('heading',{name:source.jurisdiction+' full offering fixture',exact:true});
      if(showsOfferings){
        await title.waitFor();
        assert.match(await page.locator('.captain-trip-card').innerText(),/\$245/);
      }else{
        assert.equal(await title.count(),0);
      }
      const profileRequests=requests.slice(from);
      assert.deepEqual(profileRequests.filter(item=>item.path==='/api/guide-offerings'),showsOfferings?[{
        path:'/api/guide-offerings',body:{operation:'public_profile',jurisdiction:source.jurisdiction,sourceId:source.sourceId},
        authorization:undefined,
      }]:[]);
      assert.ok(profileRequests.every(item=>!publicEvidenceOperations.includes(item.body.operation)));
    }
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(pageErrors,[]);
    await context.close();
  }finally{await browser.close();}
});
