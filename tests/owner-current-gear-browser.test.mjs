import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,authOrigin=process.env.TEST_API_URL;
for(const value of [origin,authOrigin])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const sourceId='OG.0000047',owner='10000000-0000-4000-8000-000000000001';
const token=[{alg:'none'},{sub:owner,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'}]
  .map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')+'.fixture';
const session={access_token:token,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,
  user:{id:owner,email:'captain@example.invalid',aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01',app_metadata:{},user_metadata:{}}};
const boat=(id,label)=>({id,label,type:'power',covered:false,heated:false,maxAnglers:4,fishCare:[]});
const trip=(id,title,vesselId,jurisdiction)=>({id,title,vesselId,jurisdiction,waterway:'Columbia River',launchArea:'River dock',species:['Salmon'],months:[],
  gearIds:[],methodIds:[],duration:'half_day',bookingStyle:'private_boat'});
const profile={jurisdiction:'OR',sourceId,publishedVersion:7,attribution:'captain_declared',
  vessels:[boat('v1','Chinook'),boat('v2','Coho')],offerings:[trip('p1','River morning','v1','OR'),
   {...trip('p2','Evening estuary','v2','WA'),gearIds:['forward-facing-sonar'],
    tripFeatures:{electronicsIds:['garmin-livescope-plus'],beginnerFriendly:false}}]};
const historicalReview={
 id:'30000000-0000-4000-8000-000000000003',quality:5,published_at:'2026-11-20T00:00:00Z',
 body:'We used this LiveScope model on our May trip.',trip_month:'2026-05-01',trip_responses:null,
 trip_features:{electronicsIds:['garmin-livescope-plus'],beginnerFriendly:true},
};
const scope=(n)=>({offeringId:'p'+n,vesselId:'v'+n,scopeId:'20000000-0000-4000-8000-00000000000'+n,
  equipmentRevision:1,gearIds:[],electronicsIds:[],unavailableGearIds:[],unavailableElectronicsIds:[]});

test('approved owner updates published gear from My trips, preserving staged choices on a conflict', {timeout:90000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
 const width=process.env.TEST_OWNER_VIEWPORT==='desktop'?1366:390;
 const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
 const page=await context.newPage();page.setDefaultTimeout(12000);
 const inventory={publishedVersion:7,items:[scope(1),scope(2)]},writes=[],reads=[],errors=[];
 inventory.items[1].gearIds=['forward-facing-sonar'];
 inventory.items[1].electronicsIds=['garmin-livescope-plus'];
 let approved=true,paused=false;
 page.on('pageerror',error=>errors.push(error.message));
 await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('sb-127-auth-token',JSON.stringify(session));},{origin,session});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),body=req.method()==='POST'?req.postDataJSON():null;
  if(url.origin===authOrigin){
   const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
   return route.fulfill({headers,status:req.method()==='OPTIONS'?204:200,...(req.method()==='OPTIONS'?{}:{json:url.pathname==='/auth/v1/user'?session.user:{status:'listed',items:[]}})});
  }
  if(url.origin!==origin)return route.abort();
  const json=(value,status=200)=>route.fulfill({status,json:value});
  if(url.pathname==='/api/launch'){
    switch(body.operation){
      case 'claim_availability':return json({available:true});
      case 'claim_status':return json({status:approved?'approved':'none'});
      case 'review_write_availability':return json({available:false});
      case 'profile_details':return json({details:null});
      case 'public_reviews':return json({summary:{count:1,averageQuality:5},reviews:[historicalReview],limit:100});
      case 'review_detail':assert.equal(body.id,historicalReview.id);return json({review:historicalReview});
      default:return json({});
    }
  }
  if(url.pathname!=='/api/guide-offerings')return route.continue();
  assert.equal(body.sourceId,sourceId);
  assert.equal(body.jurisdiction,'OR');
  if(body.operation==='public_profile'){
    assert.deepEqual(Object.keys(body).sort(),['jurisdiction','operation','sourceId']);
    assert.equal(req.headers().authorization,undefined);
    return json({profile});
  }
  assert.equal(req.headers().authorization,'Bearer '+token);
  reads.push(body.operation);
  if(body.operation==='owner_get')return json({publishedVersion:7,draft:{revision:8,vessels:profile.vessels,
    offerings:[{...profile.offerings[0],title:'Unpublished draft title'}]},proposal:null});
  if(body.operation==='owner_equipment_get')return paused?json({error:'trip_features_unavailable'},503):json(inventory);
  assert.equal(body.operation,'owner_equipment_set');
  writes.push(body);
  const item=inventory.items[1];
  assert.equal(body.scopeId,item.scopeId);
  assert.equal(body.expectedPublishedVersion,7);
  assert.deepEqual(body.changes,[{kind:'gear',id:'forward-facing-sonar',present:false},{kind:'gear',id:'marine-radar',present:true}]);
  if(writes.length===1){item.equipmentRevision++;item.gearIds.push('downriggers');return json({error:'conflict'},409);}
  assert.equal(body.expectedEquipmentRevision,item.equipmentRevision);
  if(writes.length===2){paused=true;return json({error:'launch_unavailable'},503);}
  item.equipmentRevision++;item.gearIds=['downriggers','marine-radar'];
  item.unavailableGearIds=['forward-facing-sonar'];item.electronicsIds=[];
  profile.offerings[1]={...profile.offerings[1],gearIds:item.gearIds,tripFeatures:{beginnerFriendly:false}};
  return json(inventory);
 });
 try{
  await page.goto(origin+'/guides/og-0000047');
  await page.getByRole('link',{name:'Manage my trips'}).click();
  await page.getByRole('button',{name:'Add trip',exact:true}).click();
  await page.getByRole('textbox',{name:'Trip name'}).fill('Unsaved estuary draft');
  await page.getByText('You have unsaved changes.').waitFor();
  assert.ok(!reads.includes('owner_equipment_get'),'equipment loads only when the owner opens the action');
  paused=true;
  await page.getByRole('button',{name:'Update current gear',exact:true}).click();
  const panel=page.getByRole('region',{name:'Current published gear'});
  await panel.getByText(/Gear updates are paused/).waitFor();
  paused=false;
  await panel.getByRole('button',{name:'Retry loading gear'}).click();
  const choose=panel.getByRole('combobox',{name:'Trip and boat',exact:true});
  await choose.waitFor();
  assert.deepEqual(await choose.locator('option').allTextContents(),['River morning · Columbia River · Chinook','Evening estuary · Columbia River · Coho']);
  await choose.selectOption('p2');
  const publicTrip=page.locator('.captain-trip-card').filter({has:page.getByRole('heading',{name:'Evening estuary',exact:true})});
  await publicTrip.getByText(/^Garmin LiveScope Plus \(LVS34\)/).waitFor();
  await panel.getByRole('combobox',{name:'Equipment',exact:true}).selectOption('forward-facing-sonar');
  await panel.getByRole('button',{name:'Mark no longer aboard'}).click();
  await panel.getByRole('combobox',{name:'Equipment',exact:true}).selectOption('garmin-livescope-xr');
  await panel.getByRole('button',{name:'Mark aboard',exact:true}).click();
  await panel.getByText(/Mark Forward-facing sonar.*aboard before adding its product/).waitFor();
  assert.equal(writes.length,0);
  await panel.getByRole('combobox',{name:'Equipment',exact:true}).selectOption('marine-radar');
  await panel.getByRole('button',{name:'Mark aboard',exact:true}).click();
  await panel.getByRole('button',{name:'Save current gear'}).click();
  await panel.getByText(/Review your pending choices/).waitFor();
  await panel.getByText(/Aboard · Forward-facing sonar.*Downriggers/).waitFor();
  assert.equal(await panel.getByRole('button',{name:/^Undo /}).count(),2);
  await panel.getByRole('button',{name:'Save current gear'}).click();
  await panel.getByText(/Gear updates are paused/).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Save current gear'}).isDisabled(),true);
  const beforeRetry=reads.length;
  await panel.getByRole('button',{name:'Retry loading gear'}).click();
  await panel.getByText(/Gear updates are paused/).waitFor();
  assert.equal(reads.length,beforeRetry+1);
  assert.equal(await panel.getByRole('button',{name:/^Undo /}).count(),2);
  paused=false;
  await panel.getByRole('button',{name:'Retry loading gear'}).click();
  await panel.getByText(/Current gear reloaded/).waitFor();
  const readsBeforeSave=reads.filter(op=>op==='owner_equipment_get').length;
  await panel.getByRole('button',{name:'Save current gear'}).click();
  await panel.getByText('Current gear updated on your published trip.').waitFor();
  assert.equal(reads.filter(op=>op==='owner_equipment_get').length,readsBeforeSave+1,
   'a successful save rereads the authenticated current inventory');
  assert.equal(await page.getByRole('textbox',{name:'Trip name'}).inputValue(),'Unsaved estuary draft');
  await publicTrip.getByText(/Electronics:.*Marine radar/).waitFor();
  assert.doesNotMatch(await publicTrip.textContent(),/LiveScope/);
  await publicTrip.getByText('Welcomes first-time anglers',{exact:true}).waitFor();
  assert.equal(await publicTrip.locator('dd').filter({hasText:/^No$/}).count(),1);
  const history=page.locator('#review-'+historicalReview.id);
  await history.getByText('Trip details reported by the angler',{exact:true}).click();
  await history.getByText(/^Garmin LiveScope Plus \(LVS34\)/).waitFor();
  await history.getByText('Good for a first-time angler',{exact:true}).waitFor();
  assert.equal(await history.locator('dd').filter({hasText:/^Yes$/}).count(),1);

  await page.getByText('You have unsaved changes.').waitFor();
  assert.equal(await panel.getByRole('button',{name:/^Undo /}).count(),0);
  assert.doesNotMatch(await page.content(),new RegExp(inventory.items[1].scopeId));
  assert.equal(writes.length,3);
  assert.ok(reads.filter(op=>op==='owner_equipment_get').length>=2);
  await choose.selectOption('p1');
  await panel.getByText('Aboard · None reported',{exact:true}).waitFor();
  assert.ok(!reads.some(op=>op==='owner_save'||op==='owner_submit'));
  const before=reads.length;approved=false;
  await page.goto(origin+'/guides/og-0000047#review-'+historicalReview.id);
  await page.reload();
  await page.getByRole('link',{name:'Claim this profile'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Update current gear'}).count(),0);
  await publicTrip.getByText(/Electronics:.*Marine radar/).waitFor();
  assert.doesNotMatch(await publicTrip.textContent(),/LiveScope/);
  await history.getByText('Trip details reported by the angler',{exact:true}).click();
  await history.getByText(/^Garmin LiveScope Plus \(LVS34\)/).waitFor();
  assert.equal(reads.length,before);
  assert.deepEqual(errors,[]);
 }finally{await page.goto('about:blank');await context.close();await browser.close();}
});
