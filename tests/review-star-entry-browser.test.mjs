import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL, issuer=process.env.TEST_API_URL;
for(const value of [origin,issuer])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.notEqual(origin,issuer);
const id='c0000000-0000-4000-8000-000000000003', reviewId='a0000000-0000-4000-8000-000000000001';
const user={id,email:'angler@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:id,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600})+'.fixture';

test('select a guide, confirm stars after sign-in and submit the stars alone', {timeout:120000}, async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try {
  for(const [state,query,path] of [['Oregon','OG.0002193','/guides/og-0002193'],['Washington','Charles Stahley','/washington/wa-021']]){
   const context=await browser.newContext({viewport:{width:375,height:740},serviceWorkers:'block'});
   try{
    const writes=[],blocked=[];
    let redirect;
    await context.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());
     if(url.origin===issuer){
      const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(url.pathname==='/auth/v1/otp'){redirect=url.searchParams.get('redirect_to');return route.fulfill({headers,json:{}})}
      if(url.pathname==='/auth/v1/user')return route.fulfill({headers,json:user});
      if(url.pathname==='/rest/v1/rpc/rmg_account_saved_guides_v1')return route.fulfill({headers,json:{status:'listed',items:[]}});
      blocked.push(url.pathname);return route.abort();
     }
     if(url.origin!==origin){blocked.push(url.origin);return route.abort()}
     if(url.pathname==='/api/launch'){
      const input=req.postDataJSON();
      let data;
      switch(input.operation){
       case 'public_review_summaries':data={items:input.guides.map(source=>({...source,count:0,averageQuality:null}))};break;
       case 'public_reviews':data={summary:{count:0,averageQuality:null},reviews:[],limit:100};break;
       case 'review_write_availability':data={available:true};break;
       case 'profile_details':data={details:null,attribution:'captain_declared'};break;
       case 'session':data={authenticated:true,operator:false};break;
       case 'my_submissions':data={items:[],offset:0,limit:input.limit};break;
       case 'own_review_for_guide':data={review:writes.length?{id:reviewId,status:'published'}:null};break;
       case 'submit_review':assert.equal(req.headers().authorization,'Bearer '+token);writes.push(input);data={id:reviewId,status:'published'};break;
       case 'public_trip_evidence':case 'public_captain_trip_evidence':data={items:[],nextCursor:null};break;
       default:blocked.push(input.operation);return route.abort();
      }
      return route.fulfill({json:data});
     }
     if(url.pathname==='/api/listing-suggestions')return route.fulfill({json:{items:[],nextCursor:null}});
     return route.continue();
    });
    const page=await context.newPage();
    // Patch 52: rating starts from the home search; each result's "Rate" link opens the profile at its rating form.
    await page.goto(origin+'/search?'+new URLSearchParams({q:query}));
    await page.locator('a.scoped-rate[href^="'+path+'?"]').first().click();
    const section=page.locator('#write-review');
    const stars=section.getByRole('radio',{name:'4 stars'});
    await stars.waitFor();
    // The rating form anchor must land the stars in the user's first phone viewport.
    await page.waitForFunction(()=>{
     const bounds=document.querySelector('#write-review input[aria-label="4 stars"]')?.getBoundingClientRect();
     return bounds&&bounds.y>=0&&bounds.bottom<=window.innerHeight;
    },undefined,{timeout:5000});
    const bounds=await stars.boundingBox();
    assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=740,JSON.stringify({state,bounds}));
    await stars.check();
    await section.getByLabel('Email',{exact:true}).fill(user.email);
    await section.getByRole('button',{name:'Email me a sign-in link'}).click();
    await section.getByText(/Check your email for your/).waitFor();
    assert.equal(redirect,origin+path+'?intent=review');
    const callback=await context.newPage();
    await callback.goto(redirect+'#'+new URLSearchParams({access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:'3600'}));
    const form=callback.locator('#write-review form').filter({has:callback.getByRole('radio',{name:'4 stars'})});
    await form.waitFor();
    const confirmed=form.getByRole('radio',{name:'4 stars'});
    assert.equal(await confirmed.isChecked(),false);
    await confirmed.check();
    try{await callback.waitForFunction(()=>window.location.hash==='#write-review',undefined,{timeout:5000})}catch{
      const info=await callback.evaluate(()=>({path:location.pathname,searchKeys:[...new URLSearchParams(location.search).keys()],
        hashKeys:[...new URLSearchParams(location.hash.slice(1)).keys()],forms:document.querySelectorAll('#write-review .auth-panel').length}));
      assert.fail(JSON.stringify(info));
    }
    assert.equal(writes.length,0);
    // A stale signed-out tab cannot replace the account-scoped draft on reload.
    const starterKey=state==='Oregon'?'rmg:review-stars:OR:OG.0002193':'rmg:review-stars:WA:wa-021';
    await callback.evaluate(key=>localStorage.setItem(key,JSON.stringify({quality:'2',expiresAt:Date.now()+60000})),starterKey);
    await callback.reload();await form.waitFor();
    assert.equal(await form.getByRole('radio',{name:'4 stars'}).isChecked(),true);
    assert.equal(await callback.evaluate(key=>localStorage.getItem(key),starterKey),null);
    const more=form.getByText('Add details (optional)',{exact:true});
    assert.equal(await more.evaluate(el=>el.parentElement.open),false);
    await more.click();
    const gear=form.getByText('Boat, electronics and fishing details',{exact:true});await gear.waitFor();
    assert.equal(await gear.evaluate(el=>el.parentElement.open),false);
    const listed=form.getByText('This guide’s trips and gear (optional)',{exact:true});
    assert.equal(await listed.count(),0);
    await gear.click();await listed.waitFor();await gear.click();
    assert.equal(await form.getByRole('group',{name:'Safety',exact:true}).isVisible(),false);
    await more.click();
    await form.getByRole('button',{name:'Confirm and publish review'}).click();
    await callback.locator('#your-submissions').getByText('Your review is published.').waitFor();
    assert.equal(writes.length,1);assert.equal(writes[0].quality,4);assert.ok(writes[0].firsthandAttested);
    assert.equal(writes[0].body,'');assert.equal(writes[0].relationship,'none');
    for(const key of ['ratings','tripFeatures','tripResponses','tripWaterwayId','equipmentTrip'])assert.equal(writes[0][key],undefined,key);
    assert.deepEqual(blocked,[]);
   }finally{await context.close()}
  }
 }finally{await browser.close()}
});
