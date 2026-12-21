import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import sharp from 'sharp';

const origin=process.env.TEST_BASE_URL,authOrigin=process.env.TEST_API_URL;
for(const value of [origin,authOrigin])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const actor='10000000-0000-4000-8000-000000000001';
const token=[{alg:'none'},{sub:actor,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'}]
  .map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fixture';
const session={access_token:token,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,
  user:{id:actor,email:'owner@example.invalid',aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01',app_metadata:{},user_metadata:{}}};
const png=await sharp({create:{width:16,height:16,channels:3,background:'#bee'}}).png().toBuffer();
const webp=await sharp(png).webp().toBuffer();
test('mobile approved owner can publish a portrait and a customer photo, consent is per image, and reporting and removal work', {timeout:90000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const photos=[],reports=[],writes=[],errors=[];
  let dropReply=false;
  page.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('sb-127-auth-token',JSON.stringify(session));},{origin,session});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    const json=value=>route.fulfill({json:value});
    if(url.origin===authOrigin)return route.fulfill({status:200,json:session.user,headers:{'access-control-allow-origin':origin,'access-control-allow-headers':'*'}});
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/launch'){
      const op=req.postDataJSON()?.operation;
      return json(({claim_availability:{available:true},claim_status:{status:'approved'},review_write_availability:{available:false},
        public_reviews:{count:0,averageQuality:null,reviews:[]},profile_details:null,own_review_for_guide:null,
        session:{authenticated:true,operator:false},my_submissions:{items:[]}})[op]??{});
    }
    if(url.pathname!=='/api/guide-photos')return route.continue();
    const id=url.searchParams.get('id'),slot=Number(url.searchParams.get('slot'));
    if(method==='GET'){
      if(!id)return json(photos);
      return photos.some(p=>p.id===id)?route.fulfill({contentType:'image/webp',body:webp}):route.fulfill({status:404});
    }
    assert.equal(req.headers().authorization,'Bearer '+token);
    if(method==='PUT'){
      assert.equal(req.headers()['x-photo-permission'],'public-v1');
      assert.equal(req.headers()['content-type'],'image/png');assert.equal(req.postDataBuffer().compare(png),0);
      const index=photos.findIndex(p=>p.slot===slot);if(index>=0)photos.splice(index,1);
      photos.push({id,slot});writes.push(slot);
      if(dropReply){dropReply=false;return route.abort('failed')}
      return json({id});
    }
    if(method==='DELETE'){photos.splice(photos.findIndex(p=>p.id===id),1);return json({id:null})}
    if(method==='POST'){reports.push({id,reason:url.searchParams.get('reason')});return json({status:'received'})}
    return route.abort();
  });
  await page.goto(origin+'/guides/og-0002193',{waitUntil:'domcontentloaded'});
  await page.getByText('Manage profile photos',{exact:true}).click();
  const editor=page.locator('#my-profile-photos'),file=editor.getByLabel('Choose a photo'),rights=editor.getByRole('checkbox');
  const publish=editor.getByRole('button',{name:'Publish photo'});
  await file.setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});assert.equal(await publish.isDisabled(),true);
  await rights.check();await publish.click();
  await page.getByRole('region',{name:'Guide-shared photos'}).getByRole('img',{name:/Portrait shared/}).waitFor();
  await editor.getByLabel('Photo type').selectOption('trip');
  await file.setInputFiles({name:'trip.png',mimeType:'image/png',buffer:png});assert.equal(await rights.isChecked(),false);
  dropReply=true;await rights.check();await publish.click();
  await editor.getByText('Photo published on your guide profile.').waitFor();
  const publicRegion=page.getByRole('region',{name:'Guide-shared photos'});
  await publicRegion.getByRole('img',{name:/Trip photo shared/}).waitFor();assert.deepEqual(writes,[0,1]);
  const trip=publicRegion.locator('figure').filter({has:page.getByRole('img',{name:/Trip photo shared/})});
  await trip.getByText('Report photo',{exact:true}).click();await trip.getByRole('combobox').selectOption('privacy');
  await trip.getByRole('button',{name:'Send photo report'}).click();await trip.getByText('Your report was received.').waitFor();
  assert.equal(reports[0].reason,'privacy');
  await editor.getByRole('button',{name:'Remove trip photo 1'}).click();await editor.getByRole('button',{name:'Confirm removal'}).click();
  await publicRegion.getByRole('img',{name:/Trip photo shared/}).waitFor({state:'detached'});
  assert.deepEqual(photos.map(p=>p.slot),[0]);assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
