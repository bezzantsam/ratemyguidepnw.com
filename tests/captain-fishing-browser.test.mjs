// Isolated owner and loopback app backed by the captain-fishing SQL fixture.
// Auth and unrelated profile/review responses are synthetic. The editor read
// and save always use the real application endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
const auth=process.env.TEST_API_URL;
const owner='00000000-0000-0000-0000-000000000005';
const claim='40000000-0000-4000-8000-000000000001';
test('approved captain can save and reload private methods and gear through a real profile',{timeout:90000},async()=>{
 for(const url of [origin,auth])assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
 assert.notEqual(origin,auth);
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try {
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const session={access_token:'fixture-owner',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,
   expires_at:Math.floor(Date.now()/1000)+3600,user:{id:owner,aud:'authenticated',role:'authenticated',email:'owner@example.invalid',email_confirmed_at:'2026-01-01',app_metadata:{},user_metadata:{}}};
  await context.addInitScript(value=>localStorage.setItem('sb-127-auth-token',JSON.stringify(value)),session);
  const requests=[];
  const violations=[];
  const responses={
   session:{authenticated:true,operator:false},
   my_submissions:{items:[{kind:'claim',id:claim,status:'approved',created_at:'2026-01-01',jurisdiction:'OR',source_id:'OG.0002254',review_id:null}],offset:0,limit:50},
   profile_details:{details:null,attribution:'captain_declared'},
   public_reviews:{summary:{count:0,averageQuality:null},reviews:[],limit:100},
   review_write_availability:{available:true},own_review_for_guide:{review:null}
  };
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===auth && url.pathname==='/auth/v1/user')return route.fulfill({json:session.user,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*'}});
   if(url.origin===origin && url.pathname==='/api/launch'){
    const input=req.postDataJSON();
    if(['own_fishing_draft','save_fishing_draft'].includes(input.operation)){
     assert.equal(req.headers().authorization,'Bearer fixture-owner');
     requests.push(input.operation);
     return route.continue();
    }
    if(Object.hasOwn(responses,input.operation))return route.fulfill({json:responses[input.operation]});
    violations.push(input.operation);
    return route.abort();
   }
   if(url.origin===origin)return route.continue();
   violations.push(url.origin);
   return route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(20000);
  await page.goto(origin+'/guides/og-0002254');
  const editor=page.locator('form').filter({has:page.getByRole('heading',{name:'Your fishing methods and gear'})});
  const methods=editor.getByRole('group',{name:'Fishing methods',exact:true});
  const gear=editor.getByRole('group',{name:'Gear',exact:true});
  await methods.locator('summary').click();
  await methods.getByLabel('Trolling',{exact:true}).check();
  await methods.getByLabel('Mooching',{exact:true}).check();
  await gear.locator('summary').click();
  await gear.getByLabel('Find gear').fill('automatic pot puller');
  await gear.getByLabel('Electric pot pullers',{exact:true}).check();
  await editor.getByRole('button',{name:'Save private selections'}).click();
  await editor.getByText('Your private selections were saved.').waitFor();
  await page.reload();
  await methods.locator('summary').click();
  assert.equal(await methods.getByLabel('Mooching',{exact:true}).isChecked(),true);
  await gear.locator('summary').click();
  assert.equal(await gear.getByLabel('Electric pot pullers',{exact:true}).isChecked(),true);
  assert.equal(await gear.getByLabel('Manual pot pullers',{exact:true}).isChecked(),false);
  assert.equal(await page.getByRole('heading',{name:'Captain-declared details',exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.ok(requests.filter(op=>op==='own_fishing_draft').length>=2);
  assert.equal(requests.filter(op=>op==='save_fishing_draft').length,1);
  const publicContext=await browser.newContext();
  await publicContext.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin){violations.push(url.origin);return route.abort()}
   if(url.pathname==='/api/launch'){
    const {operation}=req.postDataJSON();
    if(['profile_details','public_reviews','review_write_availability'].includes(operation))return route.fulfill({json:responses[operation]});
    violations.push(operation);return route.abort();
   }
   return route.continue();
  });
  const visitor=await publicContext.newPage();
  await visitor.goto(origin+'/guides/og-0002254');
  await visitor.getByText('No published reviews yet.',{exact:true}).waitFor();
  assert.equal(await visitor.getByRole('heading',{name:'Your fishing methods and gear'}).count(),0);
  assert.equal(await visitor.getByLabel('Electric pot pullers',{exact:true}).count(),0);
  assert.deepEqual(violations,[]);
 } finally {await browser.close()}
});
