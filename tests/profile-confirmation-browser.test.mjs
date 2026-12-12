import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin = process.env.TEST_BASE_URL, issuer = process.env.TEST_API_URL;
for (const url of [origin,issuer]) assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
const key='sb-127-auth-token';
function account(last) {
  const user={id:'10000000-0000-4000-8000-'+last.padStart(12,'0'), email:'fixture'+last+'@example.invalid',
    role:'authenticated',aud:'authenticated',email_confirmed_at:'2026-01-01',app_metadata:{},user_metadata:{}};
  const exp=Math.floor(Date.now()/1000)+3600;
  const pack=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  return {access_token:pack({alg:'none'})+'.'+pack({sub:user.id,role:user.role,exp})+'.fixture',refresh_token:'fixture',
    expires_in:3600,expires_at:exp,token_type:'bearer',user};
}

test('only the designated verifier can confirm and undo an exact guide listing from the admin console', {timeout:90_000}, async () => {
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
  const verifier=account('1'), moderator=account('2');
  const truth=new Set(), writes=[], errors=[];
  let failRead=false, lostReceipt=false, wrongPublicShape=false;
  async function open(session) {
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    if (session) await ctx.addInitScript(({origin,key,session})=>{
      if(location.origin===origin) localStorage.setItem(key,JSON.stringify(session));
    },{origin,key,session});
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),token=req.headers().authorization;
      if(url.origin===issuer){
        const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
        return route.fulfill({headers,json:url.pathname==='/auth/v1/user'?session?.user??{}:{}});
      }
      if(url.origin!==origin)throw Error('Unexpected external request');
      if(url.pathname==='/api/launch'){
        const op=req.postDataJSON().operation;
        const fixture={session:{authenticated:!!session,operator:!!session},operator_queue:{items:[],offset:0,limit:50},
          public_review_summaries:{items:[]},public_reviews:{summary:{count:0,averageQuality:null},reviews:[]},
          review_write_availability:{available:false},claim_availability:{available:false},profile_details:{details:null,attribution:'captain_declared'}};
        return route.fulfill({json:fixture[op]??{}});
      }
      if(url.pathname!=='/api/profile-verification')return route.continue();
      if(url.searchParams.has('capability')){
        assert.equal(req.method(),'GET');assert.equal(url.search,'?capability=1');assert.equal(token,'Bearer '+session.access_token);
        return route.fulfill({json:{canVerify:session.user.id===verifier.user.id}});
      }
      if(req.method()==='GET'){
        assert.equal(token,undefined);
        if(failRead){failRead=false;return route.fulfill({status:503,json:{}});}
        const target=url.searchParams.get('jurisdiction')+':'+url.searchParams.get('sourceId');
        return route.fulfill({json:{confirmed:wrongPublicShape?'true':truth.has(target)}});
      }
      assert.equal(req.method(),'POST');assert.equal(token,'Bearer '+verifier.access_token);
      assert.equal(url.search,'');const data=req.postDataJSON();assert.deepEqual(Object.keys(data).sort(),['confirmed','jurisdiction','sourceId']);
      assert.equal(typeof data.confirmed,'boolean');writes.push(data);
      const target=data.jurisdiction+':'+data.sourceId;
      if(data.confirmed)truth.add(target);else truth.delete(target);
      if(lostReceipt){lostReceipt=false;return route.fulfill({status:503,json:{}});}
      return route.fulfill({json:{confirmed:data.confirmed}});
    });
    const page=await ctx.newPage();page.on('pageerror',error=>errors.push(error.message));
    return page;
  }
  try{
    const admin=await open(verifier),guest=await open(null),other=await open(moderator);
    async function guestCheck(path,visible) {
      const read=guest.waitForResponse(r=>r.url().includes('/api/profile-verification?'));
      await guest.goto(origin+path);await read;
      const badge=guest.getByText('Profile confirmed by Sam',{exact:true});
      if(visible){
        await badge.click();
        await guest.getByText('Sam contacted the guide directly to confirm this listing.').waitFor();
      }else{
        await guest.waitForLoadState('networkidle');assert.equal(await badge.count(),0);
      }
    }
    await guest.goto(origin+'/admin');await guest.getByText('Sign in with an authorized operator account.').waitFor();
    assert.equal(await guest.getByRole('heading',{name:'Profile confirmations'}).count(),0);
    const denied=other.waitForResponse(r=>r.url().endsWith('?capability=1'));
    await other.goto(origin+'/admin?confirmGuide=OG.0004049');await denied;
    await other.getByRole('heading',{name:'Flagged reviews'}).waitFor();
    assert.equal(await other.getByRole('heading',{name:'Profile confirmations'}).count(),0);
    await guestCheck('/guides/og-0004049',false);

    await admin.goto(origin+'/admin');
    const editor=admin.getByRole('region',{name:'Profile confirmations'});
    const field=editor.getByLabel('Guide, business, listing ID or profile URL');
    const find=editor.getByRole('button',{name:'Find profile'});
    await field.fill('https://unrelated.invalid/guides/og-0004049');
    await find.click();await editor.getByRole('alert').waitFor();
    await field.fill('Big Energy Guide Service');
    await find.click();
    const select=editor.getByLabel('Matching profiles');
    await select.selectOption('/guides/og-0004049');
    const selected=editor.getByRole('article',{name:'Selected profile'});
    const confirm=selected.getByRole('button',{name:'Confirm after direct contact'});
    await selected.getByText('No direct-contact confirmation on this profile.',{exact:true}).waitFor();
    lostReceipt=true;
    await confirm.evaluate(el=>{el.click();el.click();});
    await selected.getByRole('button',{name:'Check current status'}).click();
    const undo=selected.getByRole('button',{name:'Undo profile confirmation'});await undo.waitFor();
    assert.deepEqual(writes,[{jurisdiction:'OR',sourceId:'OG.0004049',confirmed:true}]);
    await guestCheck('/guides/og-0004049',true);
    await guestCheck('/washington/wa-144',false);
    await undo.click();await selected.getByText(/Confirmation removed/).waitFor();
    await guestCheck('/guides/og-0004049',false);
    await field.fill('https://rateyourguide.com/washington/wa-144?returnTo=%2Fguides');
    await find.click();await select.selectOption('/washington/wa-144');
    await selected.getByText('No direct-contact confirmation on this profile.',{exact:true}).waitFor();
    assert.ok(!admin.url().includes('returnTo'));
    await confirm.click();await selected.getByText(/Confirmation saved/).waitFor();
    await guestCheck('/washington/wa-144',true);
    wrongPublicShape=true;await guestCheck('/washington/wa-144',false);wrongPublicShape=false;
    await undo.click();await selected.getByText(/Confirmation removed/).waitFor();
    await guestCheck('/washington/wa-144',false);
    await field.fill('OG.0001225.F&F');await find.click();failRead=true;
    await select.selectOption('/guides/og-0001225-f-f');
    await selected.getByRole('button',{name:'Check current status'}).click();
    await selected.getByText('No direct-contact confirmation on this profile.',{exact:true}).waitFor();
    assert.deepEqual(writes.map(row=>[row.jurisdiction,row.sourceId,row.confirmed]),[
      ['OR','OG.0004049',true],['OR','OG.0004049',false],['WA','wa-144',true],['WA','wa-144',false],
    ]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
