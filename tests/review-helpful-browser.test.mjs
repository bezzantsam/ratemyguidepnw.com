import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,issuer=process.env.TEST_API_URL;
for(const value of [origin,issuer])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const rid='a0000000-0000-4000-8000-000000000001', uid='c0000000-0000-4000-8000-000000000003';
const user={id:uid,email:'angler@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:uid,exp:Math.floor(Date.now()/1000)+3600})+'.fixture';

test('guest count, sign-in at the review, vote, reload, undo and failed retry on mobile and desktop',async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE});
 try{for(const width of [390,1366]){
  const ctx=await browser.newContext({viewport:{width,height:800}});
  const errors=[],writes=[];let voted=false,fail=false;
  const path='/guides/og-0002193';
  const review={id:rid,quality:5,body:'',published_at:'2026-11-25T00:00:00Z'};
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===issuer){const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*'};return route.fulfill({headers,json:url.pathname==='/auth/v1/user'?user:{}})}
   if(url.origin!==origin)throw Error('Nonlocal request');
   if(url.pathname!=='/api/launch')return route.continue();
   const x=req.postDataJSON();const auth=req.headers().authorization==='Bearer '+token;
   const row=()=>({id:rid,count:2+Number(voted),voted:auth&&voted,own:false});
   if(x.operation==='review_helpful_set'){
    assert.ok(auth);assert.equal(x.reviewId,rid);writes.push(x.helpful);
    if(fail){fail=false;return route.fulfill({status:503,json:{error:'service_unavailable'}})}
    voted=x.helpful;return route.fulfill({json:{items:[row()]}});
   }
   const replies={public_reviews:{summary:{count:1,averageQuality:5},reviews:[review],limit:100},review_detail:{review},
    review_helpful_read:{items:[row()]},review_write_availability:{available:true},profile_details:{details:null,attribution:'captain_declared'},
    session:{authenticated:true,operator:false},own_review_for_guide:{review:null},my_submissions:{items:[],offset:0,limit:20},public_rating_breakdown:{items:[]}};
   return route.fulfill({json:replies[x.operation]??{}});
  });
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(origin+path);
  const card=p.locator('#review-'+rid),button=n=>card.getByRole('button',{name:`Helpful (${n})`});
  await button(2).click();await card.getByText('Sign in to mark this review helpful.').waitFor();
  assert.equal(new URL(p.url()).hash,'#review-'+rid);assert.equal(writes.length,0);
  await p.goto(origin+path+'?review='+rid+'#'+new URLSearchParams({access_token:token,refresh_token:'fixture',token_type:'bearer',expires_in:'3600'}));
  // Wait for the standard auth check, which is independent of review loading.
  await p.locator('#write-review form').first().waitFor();
  await button(2).click();await button(3).waitFor();assert.equal(await button(3).getAttribute('aria-pressed'),'true');
  await p.reload();await button(3).waitFor();assert.equal(await button(3).getAttribute('aria-pressed'),'true');
  fail=true;await button(3).click();await card.getByText(/Couldn’t save your vote/).waitFor();
  await button(3).click();await button(2).waitFor();assert.equal(await button(2).getAttribute('aria-pressed'),'false');
  assert.deepEqual(writes,[true,false,false]);assert.deepEqual(errors,[]);await ctx.close();
 }}finally{await browser.close()}
});
