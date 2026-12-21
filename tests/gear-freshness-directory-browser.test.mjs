import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.MVP_BASE_URL;
const executablePath=process.env.BROWSER_EXECUTABLE;
const discovery=process.env.RMG_TRIP_DISCOVERY_ENABLED==='true';
const offerings=process.env.RMG_GUIDE_OFFERINGS_ENABLED==='true';
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(executablePath);

const orId='OG.0003862',orPath='/guides/og-0003862';
const waId='wa-030',waPath='/washington/wa-030';
const trip=(sourceJurisdiction,sourceId,extra)=>({sourceJurisdiction,sourceId,trip:{
 jurisdiction:sourceJurisdiction,species:['Halibut'],waterwayId:null,waters:[],areas:[],
 methodIds:[],gearIds:[],months:[6],ports:[],...extra,
}});
const captainRows=[
 trip('OR',orId,{beginnerFriendly:true,boatLengthFt:24.1,gearIds:['trolling-rod-holders'],electronicsIds:['raymarine-quantum-2'],rods:[{brand:'Shimano',model:'Clarus Casting'}],reels:[{brand:'Shimano',model:'Stradic FM'}]}),
 trip('OR',orId,{beginnerFriendly:false,boatLengthFt:32,gearIds:['marine-radar','offshore-outboard-bracket'],reels:[{brand:'Okuma',model:'Aventa Float Reel'}]}),
];
const anglerRows=[
 trip('OR',orId,{beginnerFriendly:true,gearIds:['marine-autopilot'],rods:[{brand:'Daiwa'}]}),
 trip('WA',waId,{beginnerFriendly:true,boatLengthFt:16.5,species:['Steelhead'],waterwayId:'wa-kalama-river',
  waters:['Kalama River'],gearIds:['forward-facing-sonar'],rods:[{brand:'Shimano'}],reels:[{brand:'Daiwa',model:'2026 BG LT Spinning'}]}),
 trip('WA',waId,{boatLengthFt:20,electronicsIds:['garmin-livescope-plus']}),
];

async function harness(browser,width=390,captainTrips=captainRows,anglerTrips=anglerRows){
 const context=await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'});
 const page=await context.newPage();
 const requests=[],unexpected=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await context.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
  if(request.method()==='GET')return route.continue();
  const body=request.postDataJSON();
  requests.push({path:url.pathname,body,authorization:request.headers().authorization});
  const json=data=>route.fulfill({json:data});
  if(url.pathname==='/api/guide-offerings'&&body.operation==='public_profile')return json({profile:null});
  if(url.pathname==='/api/launch'){
   switch(body.operation){
    case 'public_captain_trip_evidence':
    case 'public_trip_evidence':{
     const rows=body.operation==='public_captain_trip_evidence'?captainTrips:anglerTrips;
     return json({items:rows.filter(trip=>trip.sourceJurisdiction===body.jurisdiction),nextCursor:null});
    }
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
 return {context,page,requests,unexpected,errors};
}

test('equipment bookmarks keep the narrow directory request boundary', {timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  const {context,page,requests,unexpected,errors}=await harness(browser);
  for(const path of ['/','/guides']){
   const from=requests.length;
   const query='?state=Oregon&q='+orId+'&features=trolling-rod-holders&firstTimers=1&minBoatLength=24.1&electronicsCategory=marine-radar&electronicsModel=raymarine-quantum-2';
   await page.goto(origin+path+query,{waitUntil:'networkidle'});
   assert.equal(new URL(page.url()).searchParams.get('minBoatLength'),'24.1');
   assert.equal(await page.getByRole('checkbox',{name:'Good for first-timers'}).isChecked(),true);
   if(discovery&&offerings){
    await page.locator('a.guide-result[href^="'+orPath+'"]').getByText(/24.1 ft.*Raymarine Quantum 2.*Welcomes first-timers/).waitFor();
   }else await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
   const guest=requests.slice(from);
   assert.ok(guest.every(entry=>entry.path==='/api/launch'&&entry.authorization===undefined));
   for(const operation of ['public_trip_evidence','public_captain_trip_evidence']){
    const actual=guest.filter(entry=>entry.body.operation===operation).map(entry=>entry.body.jurisdiction);
    const expected=discovery&&(operation==='public_trip_evidence'||offerings);
    assert.deepEqual([...new Set(actual)].sort(),expected?['OR','WA']:[]);
   }
  }
  await page.goto(origin+'/guides?state=Washington&firstTimers=1&minBoatLength=16.5&electronicsCategory=forward-facing-sonar');
  if(discovery){
   await page.locator('a.guide-result[href^="'+waPath+'"]').getByText(/16.5 ft.*Similar capability.*Good for first-timers/).waitFor();
  }else await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  await context.close();
 }finally{await browser.close();}
});

test('controls constrain a single trip and return to the exact homepage search', {skip:!discovery||!offerings,timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  for(const width of [390,1366]){
   const {context,page,requests,unexpected,errors}=await harness(browser,width);
   await page.goto(origin+'/?q='+orId);
   const card=page.locator('a.guide-result[href^="'+orPath+'"]');
   const summary=card.locator('.listing-gear');
   await summary.getByText(/Does not welcome first-timers/).waitFor();
   await page.getByRole('checkbox',{name:'Good for first-timers'}).check();
   const length=page.getByRole('spinbutton',{name:'Minimum boat length (ft)'});
   await length.fill('24.1');
   await length.press('Enter');
   assert.equal(new URL(page.url()).searchParams.get('minBoatLength'),'24.1');
   await page.getByRole('checkbox',{name:'Trolling rod holders'}).check();
   await page.getByRole('combobox',{name:'Electronics capability'}).selectOption('marine-radar');
   await page.getByText('Exact electronics brand or model',{exact:true}).click();
   await page.getByRole('combobox',{name:'Electronics brand'}).selectOption('Raymarine');
   await page.getByRole('searchbox',{name:'Find an electronics model'}).fill('Q24D');
   await page.getByRole('combobox',{name:'Exact electronics model'}).selectOption('raymarine-quantum-2');
   await summary.getByText(/24.1 ft.*Raymarine Quantum 2.*Welcomes first-timers/).waitFor();
   assert.doesNotMatch(await summary.innerText(),/32 ft|Angler-reported|Similar capability/);
   await page.getByRole('checkbox',{name:/Offshore outboard bracket/}).check();
   await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
   await page.getByRole('button',{name:/Remove feature: .*bracket/i}).click();
   await summary.getByText(/24.1 ft.*Raymarine Quantum 2/).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
   const exact=new URL(page.url()).search;
   const url=new URL(await card.getAttribute('href'),origin);
   assert.equal(url.pathname,orPath);assert.equal(url.hash,'#write-review');
   assert.equal(url.searchParams.get('returnTo'),'/'+exact);
   await card.click();
   await page.getByRole('link',{name:/Back to rating search/}).click();
   await summary.getByText(/24.1 ft.*Raymarine Quantum 2/).waitFor();
   assert.equal(new URL(page.url()).search,exact);
   await page.reload();
   await summary.getByText(/24.1 ft.*Raymarine Quantum 2/).waitFor();
   assert.equal(await length.inputValue(),'24.1');
   await page.goto(origin+'/guides?q=beginner+friendly');
   await summary.getByText(/Welcomes first-timers/).waitFor();
   assert.doesNotMatch(await summary.innerText(),/Does not welcome/);
   await page.getByRole('checkbox',{name:'Marine autopilot'}).check();
   await summary.getByText(/Marine autopilot.*Good for first-timers/).waitFor();
   assert.doesNotMatch(await summary.innerText(),/Guide-listed/);
   await page.goto(origin+'/guides?q='+orId+'&electronicsCategory=marine-radar');
   await summary.getByText(/32 ft.*Similar capability.*Exact model unreported/).waitFor();
   assert.equal(await summary.getByText(/Raymarine Quantum 2/).count(),1);
   assert.ok(requests.filter(entry=>entry.path==='/api/guide-offerings').every(entry=>entry.body.operation==='public_profile'));
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   await context.close();
  }
 }finally{await browser.close();}
});

test('rod and reel controls preserve evidence roles, a single trip, and the exact search return', {skip:!discovery||!offerings,timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  for(const [width,path] of [[390,'/'],[1366,'/guides']]){
   const {context,page,requests,unexpected,errors}=await harness(browser,width);
   const or=page.locator('a.guide-result[href^="'+orPath+'"]');
   const wa=page.locator('a.guide-result[href^="'+waPath+'"]');
   await page.goto(origin+path+'?q=Shimano');
   await or.getByText(/Rod: Shimano Clarus Casting.*Reel: Shimano Stradic FM/).waitFor();
   await wa.getByText(/Rod: Shimano.*Reel: Daiwa 2026 BG LT Spinning/).waitFor();
   assert.match(await or.locator('.listing-gear').innerText(),/Guide-listed/);
   assert.match(await wa.locator('.listing-gear').innerText(),/Angler-reported/);
   const search=page.getByRole('searchbox',{name:/Captain, business/});
   await search.fill('Shimano reel');
   await or.getByText(/Reel: Shimano Stradic FM/).waitFor();
   assert.equal(await wa.count(),0);
   await search.fill('Stradic FM');
   await or.getByText(/Reel: Shimano Stradic FM/).waitFor();
   await search.fill('');

   await page.getByText('Boat and additional features',{exact:true}).click();
   await page.getByText('Rods and reels',{exact:true}).click();
   await page.getByRole('searchbox',{name:'Find a rod brand or model'}).fill('Clarus Casting');
   await page.getByRole('combobox',{name:'Rod brand'}).selectOption('Shimano');
   await page.getByRole('combobox',{name:'Rod model'}).selectOption('Clarus Casting');
   assert.equal(await wa.count(),0);
   await page.getByRole('searchbox',{name:'Find a reel brand or model'}).fill('Aventa Float Reel');
   await page.getByRole('combobox',{name:'Reel brand'}).selectOption('Okuma');
   await page.getByRole('combobox',{name:'Reel model'}).selectOption('Aventa Float Reel');
   await page.getByRole('heading',{name:'No matching guides.'}).waitFor();

   await page.getByRole('searchbox',{name:'Find a reel brand or model'}).fill('Stradic FM');
   await page.getByRole('combobox',{name:'Reel brand'}).selectOption('Shimano');
   await page.getByRole('combobox',{name:'Reel model'}).selectOption('Stradic FM');
   await or.getByText(/Rod: Shimano Clarus Casting.*Reel: Shimano Stradic FM/).waitFor();
   const exact=new URL(page.url()).search;
   assert.match(exact,/rodModel=Clarus\+Casting&reelBrand=Shimano&reelModel=Stradic\+FM/);
   await page.reload();
   await or.getByText(/Rod: Shimano Clarus Casting.*Reel: Shimano Stradic FM/).waitFor();
   assert.equal(new URL(page.url()).search,exact);
   const result=new URL(await or.getAttribute('href'),origin);
   assert.equal(result.searchParams.get('returnTo'),path+exact);
   if(path==='/')assert.equal(result.hash,'#write-review');
   await or.click();
   await page.waitForURL(url=>url.pathname===orPath);
   await page.goBack();
   await or.getByText(/Rod: Shimano Clarus Casting.*Reel: Shimano Stradic FM/).waitFor();
   assert.equal(new URL(page.url()).search,exact);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   assert.ok(requests.filter(entry=>entry.path==='/api/guide-offerings').every(entry=>entry.body.operation==='public_profile'));
   await context.close();
  }
 }finally{await browser.close();}
});

test('directory quick trip filters use public evidence, combine on one trip, and restore from history', {timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 const captains=[trip('OR',orId,{beginnerFriendly:true,electronicsIds:['garmin-livescope-plus']}),
  trip('OR',orId,{beginnerFriendly:false,gearIds:['heated-boat']})];
 const anglers=[trip('WA',waId,{jurisdiction:'OR',beginnerFriendly:true,gearIds:['forward-facing-sonar','heated-boat']}),
  trip('WA',waId,{beginnerFriendly:false,electronicsIds:['garmin-striker-vivid-7sv']})];
 try{
  for(const width of [390,1366]){
   const {context,page,unexpected,errors}=await harness(browser,width,captains,anglers);
   const group=page.getByRole('group',{name:'Quick trip filters'});
   for(const path of ['/','/guides']){
    await page.goto(origin+path,{waitUntil:'networkidle'});
    if(path!=='/guides'||!discovery)assert.equal(await group.count(),0);
   }
   if(discovery){
    const first=group.getByRole('checkbox',{name:'Good for first-timers'});
    const sonar=group.getByRole('checkbox',{name:/forward-facing sonar/i});
    const heat=group.getByRole('checkbox',{name:'Heated boat'});
    const gear=page.getByRole('combobox',{name:'Gear',exact:true});
    const or=page.locator('.guide-result[href^="'+orPath+'"]'),wa=page.locator('.guide-result[href^="'+waPath+'"]');
    await first.check();await sonar.check();await heat.check();
    const url=new URL(page.url());
    assert.equal(url.searchParams.get('firstTimers'),'1');assert.equal(url.searchParams.get('gear'),'forward-facing-sonar');
    assert.equal(url.searchParams.get('features'),'heated-boat');
    assert.equal(await gear.inputValue(),'forward-facing-sonar');
    await wa.waitFor();assert.equal(await or.count(),0);
    assert.ok(await group.locator('label').evaluateAll(labels=>labels.every(label=>{
     const rect=label.getBoundingClientRect();return rect.height>=44&&rect.left>=0&&rect.right<=innerWidth;
    })));
    await heat.uncheck();if(offerings)await or.waitFor();
    await page.goBack();await heat.waitFor();assert.equal(await heat.isChecked(),true);
    await page.reload();await heat.waitFor();assert.equal(await heat.isChecked(),true);
    assert.equal(await first.isChecked(),true);assert.equal(await sonar.isChecked(),true);
    await sonar.uncheck();assert.equal(await gear.inputValue(),'');
    assert.equal(new URL(page.url()).searchParams.get('features'),'heated-boat');
    await page.goto(origin+'/guides?state=Oregon&method=LiveScope&gear=heated-boat');
    await sonar.waitFor();assert.equal(await sonar.isChecked(),true);await sonar.uncheck();
    assert.equal(new URL(page.url()).searchParams.get('method'),null);assert.equal(await gear.inputValue(),'heated-boat');
    await page.goto(origin+'/guides?electronicsCategory=forward-facing-sonar');
    await sonar.waitFor();assert.equal(await sonar.isChecked(),true);await sonar.uncheck();
    assert.equal(new URL(page.url()).searchParams.get('electronicsCategory'),null);
    await page.goto(origin+'/guides?electronicsCategory=forward-facing-sonar&electronicsModel=garmin-livescope-plus');
    await sonar.waitFor();assert.equal(await sonar.isChecked(),true);assert.equal(await sonar.isDisabled(),true);
    await heat.check();
    assert.equal(new URL(page.url()).searchParams.get('electronicsModel'),'garmin-livescope-plus');
    assert.equal(new URL(page.url()).searchParams.get('gear'),'heated-boat');
    await page.getByRole('button',{name:'Washington',exact:true}).click();await group.waitFor({state:'detached'});
    await page.getByRole('button',{name:'Oregon',exact:true}).click();await first.waitFor();assert.equal(await first.isChecked(),false);
   }
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);await context.close();
  }
 }finally{await browser.close();}
});

test('browse cards show each listed fact once and only additional details from anglers', {skip:!discovery,timeout:90000},async t=>{
 const browser=await chromium.launch({executablePath,headless:true});
 const rodId='OG.0002193',rodPath='/guides/og-0002193';
 const angler=extra=>trip('OR',rodId,{species:[],months:[],...extra});
 const rodReport=angler({beginnerFriendly:true,gearIds:['trolling-rod-holders','covered-boat','heated-boat'],
  boat:{brand:'Alumaweld',model:'Formula Vee'},boatLengthFt:28,methodIds:['trolling']});
 try {
  for(const width of [390,1366]){
   const {context,page,unexpected,errors}=await harness(browser,width,[],[rodReport]);
   const card=page.locator('a.guide-result[href^="'+rodPath+'"]');
   await page.goto(origin+'/guides?q=Rod+Shulley');
   await card.getByText(/28 ft/).waitFor();
   await card.getByText('No reviews yet',{exact:true}).waitFor();
   const visible=await card.innerText();
   for(const label of ['Good for first-timers','Covered boat','Heated boat','Buoy 10','Garibaldi','Pacific Ocean','Waters','Departure ports']){
    assert.equal(visible.split(label).length-1,1,label);
   }
   assert.match(visible,/Waters\s+Buoy 10 · Pacific Ocean/);
   assert.match(visible,/Departure ports\s+Garibaldi/);
   assert.match(visible,/Angler-reported\s+Alumaweld Formula Vee · 28 ft · Trolling rod holders/);
   assert.match(visible,/Reported by anglers:\s+Trolling/);
   assert.doesNotMatch(visible,/Fishing water ·|Departure port ·/);
   await page.getByText('1 captain listing',{exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
   t.diagnostic(width+' px: '+visible);
   for(const [query,included,absent] of [
    ['water=or-buoy-10','Buoy 10','Garibaldi'],['port=Garibaldi','Garibaldi','Buoy 10'],
   ]){
    await page.goto(origin+'/guides?q=Rod+Shulley&features=heated-boat&firstTimers=1&'+query);
    await card.getByText(new RegExp(included)).waitFor();
    assert.ok(!(await card.innerText()).includes(absent));
    assert.equal(await card.getByText('Angler-reported',{exact:true}).count(),0);
   }
   await page.goto(origin+'/guides?q=Rod+Shulley&features=heated-boat&water=or-buoy-10&port=Garibaldi');
   await page.getByText('0 captain listings',{exact:true}).waitFor();
   assert.equal(await card.count(),0);
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   await context.close();
  }
  const listedOnly=angler({beginnerFriendly:true,gearIds:['covered-boat','heated-boat'],species:['Coho Salmon'],
   waterwayId:'or-buoy-10',waters:['Buoy 10'],ports:[{state:'OR',name:'Garibaldi'}]});
  const extra=angler({beginnerFriendly:false,electronicsIds:['raymarine-quantum-2'],rods:[{brand:'Shimano',model:'Clarus Casting'}],methodIds:['trolling']});
  const wa=trip('WA',waId,{species:[],months:[],beginnerFriendly:true,gearIds:['covered-boat'],methodIds:['trolling']});
  const captain=angler({beginnerFriendly:true,gearIds:['covered-boat','heated-boat','marine-autopilot']});
  const {context,page,unexpected,errors}=await harness(browser,390,[listedOnly,captain],[listedOnly,listedOnly,extra,wa,wa]);
  const card=page.locator('a.guide-result[href^="'+rodPath+'"]');
  await page.goto(origin+'/guides?q=Rod+Shulley');
  await card.getByText(/Raymarine Quantum 2/).waitFor();
  assert.equal(await card.getByText('Angler-reported',{exact:true}).count(),1);
  assert.match(await card.innerText(),/Rod: Shimano Clarus Casting.*Did not find it first-timer friendly/);
  if(offerings){
   assert.equal(await card.getByText('Guide-listed',{exact:true}).count(),1);
   assert.match(await card.innerText(),/Guide-listed\s+Marine autopilot/);
   assert.equal(await card.getByText('Listed by the guide:',{exact:true}).count(),0);
  }
  assert.equal(await card.getByText('Reported by anglers:',{exact:true}).count(),1);
  assert.match(await card.innerText(),/Reported by anglers:\s+Trolling/);
  assert.equal((await card.innerText()).split('Coho Salmon').length-1,1);
  await page.goto(origin+'/guides?q=Rod+Shulley&water=or-buoy-10&firstTimers=1');
  await card.getByText('Listing details',{exact:true}).waitFor();
  await page.getByText('1 captain listing',{exact:true}).waitFor();
  assert.doesNotMatch(await card.innerText(),/Trip details|Gear on board|Angler-reported/);
  const waCard=page.locator('a.guide-result[href^="'+waPath+'"]');
  await page.goto(origin+'/guides?q='+waId+'&state=Washington');
  await waCard.getByText('Angler-reported',{exact:true}).waitFor();
  await page.getByText('1 captain listing',{exact:true}).waitFor();
  assert.equal(await waCard.getByText('Angler-reported',{exact:true}).count(),1);
  assert.match(await waCard.innerText(),/Covered boat · Good for first-timers/);
  assert.doesNotMatch(await waCard.innerText(),/Listing details|Buoy 10|Garibaldi/);
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  await context.close();
 }finally{await browser.close();}
});
