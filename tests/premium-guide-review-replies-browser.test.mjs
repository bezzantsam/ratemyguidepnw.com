import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,issuer=process.env.TEST_API_URL;
for(const value of [origin,issuer])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const actor='10000000-0000-4000-8000-000000000001';
const reviewId='30000000-0000-4000-8000-000000000001';
const token=[{alg:'none'},{sub:actor,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'}]
 .map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')+'.fixture';
const session={access_token:token,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,
 user:{id:actor,email:'owner@example.invalid',aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01',
  app_metadata:{},user_metadata:{}}};
const review={id:reviewId,quality:5,intensity:null,would_book_again:null,body:'Synthetic published review.',
 published_at:'2026-11-20T12:00:00.000Z',trip_month:null,trip_responses:null,relationship_disclosure:'none'};
const profile='/guides/og-0002193';

test('normal guide review card and permalink show only the attributed reply, with paid owner edits on mobile', {timeout:90000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
 let stored=null,paid=true,failed=false;
 const missed=[],pageErrors=[];
 async function open(own,width){
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  if(own)await context.addInitScript(({origin,session})=>{
   if(location.origin===origin)localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
  },{origin,session});
  await context.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   const json=value=>route.fulfill({json:value});
   if(url.origin===issuer&&url.pathname==='/auth/v1/user'){
    const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*'};
    return route.fulfill(req.method()==='OPTIONS'?{status:204,headers}:{json:session.user,headers});
   }
   if(url.origin!==origin){missed.push(url.pathname);return route.abort();}
   if(req.method()==='GET')return route.continue();
   const input=req.postDataJSON();
   if(url.pathname==='/api/launch'){
    switch(input.operation){
     case 'public_reviews':return json({summary:{count:1,averageQuality:5},reviews:[review]});
     case 'review_detail':return json({review});
     case 'review_write_availability':return json({available:true});
     case 'claim_availability':return json({available:false});
     case 'profile_details':return json({details:null,attribution:'captain_declared'});
     case 'session':return json({authenticated:true,operator:false});
     case 'own_review_for_guide':return json({review:null});
     case 'my_submissions':return json({items:[],offset:0,limit:10});
    }
   }
   if(url.pathname==='/api/guide-premium/booking'&&input.action==='public_links'){
    assert.deepEqual(input,{action:'public_links',jurisdiction:'OR',sourceId:'OG.0002193'});
    assert.equal(req.headers().authorization,undefined);
    return json({bookingUrl:null,websiteUrl:null});
   }
   if(url.pathname==='/api/guide-offerings'&&input.operation==='public_profile')return json({items:[]});
   if(url.pathname==='/api/guide-review-replies'){
    assert.equal(input.sourceId,'OG.0002193');
    assert.equal(input.jurisdiction,'OR');
    if(input.operation==='read'){
     assert.deepEqual(input.reviewIds,[reviewId]);
     return json({canReply:own&&paid,items:stored&&paid?[{reviewId,body:stored}]:[]});
    }
    assert.equal(input.reviewId,reviewId);
    assert.equal(req.headers().authorization,'Bearer '+token);
    assert.ok(own&&paid);
    if(input.operation==='save'&&!failed){
     failed=true;return route.fulfill({status:503,json:{error:'service_unavailable'}});
    }
    stored=input.operation==='remove'?null:input.body;
    return json({reviewId,body:stored});
   }
   missed.push([url.pathname,input.operation]);return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>pageErrors.push(error.message));
  return page;
 }
 try{
  const owner=await open(true,390),card=owner.locator('#review-'+reviewId);
  await owner.goto(origin+profile);
  await card.getByRole('button',{name:'Reply as guide'}).click();
  const input=card.getByLabel('Public reply from the guide');
  const text='Thanks, <guest>. Landed 2.5 lb at 10.30, trip 12345678. Ask angler@example.com, see https://example.com.';
  await input.fill(text);
  await card.getByRole('button',{name:'Publish reply'}).click();
  await card.getByText('The reply could not be confirmed. Try again.').waitFor();
  assert.equal(await input.inputValue(),text);
  await card.getByRole('button',{name:'Publish reply'}).click();
  await card.getByText('Reply published.').waitFor();
  assert.equal(await card.locator('guest').count(),0);
  await card.getByText(text,{exact:true}).waitFor();
  assert.equal(await card.locator('a[href*="example.com"]').count(),0);
  await card.getByRole('button',{name:'Edit guide reply'}).click();
  await input.fill('Glad you came back.');
  await card.getByRole('button',{name:'Publish reply'}).click();
  await card.getByText('Glad you came back.').waitFor();
  const guest=await open(false,1366);
  await guest.goto(origin+profile+'#review-'+reviewId);
  const linked=guest.locator('#review-'+reviewId);
  await linked.getByText('Reply from the guide').waitFor();
  await linked.getByText('Glad you came back.').waitFor();
  await linked.getByText('Overall quality: 5 / 5').waitFor();
  assert.equal(await linked.getByRole('button',{name:/Reply as guide|Edit guide reply|Remove guide reply/}).count(),0);
  assert.doesNotMatch(await linked.innerText(),/owner@example|10000000/);
  await card.getByRole('button',{name:'Remove guide reply'}).click();
  await card.getByText('Reply removed.').waitFor();
  assert.equal(await card.getByText('Reply from the guide').count(),0);
  paid=false;
  await owner.reload();
  await card.getByText('Synthetic published review.').waitFor();
  assert.equal(await card.getByRole('button',{name:'Reply as guide'}).count(),0);
  assert.deepEqual(missed,[]);assert.deepEqual(pageErrors,[]);
 }finally{await browser.close();}
});
