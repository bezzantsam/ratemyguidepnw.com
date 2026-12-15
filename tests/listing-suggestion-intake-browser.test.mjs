import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,provider=process.env.TEST_SUPABASE_URL;
for(const value of [origin,provider])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const executablePath=process.env.BROWSER_EXECUTABLE;
assert.ok(executablePath);
const enabled=process.env.TEST_LISTING_SUGGESTIONS_ENABLED!=='false';

function fixtureSession(){
  const now=Math.floor(Date.now()/1000);
  const user={id:'20000000-0000-4000-8000-000000001234',email:'suggestion-fixture@example.invalid',
    aud:'authenticated',role:'authenticated',is_anonymous:false,app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:user.id,iat:now,exp:now+3600})+'.fixture';
  return {user,token};
}

test('real guide search, new-tab sign-in, retry and private pending confirmation', {timeout:180000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    for(const width of [375,1280]){
      const context=await browser.newContext({viewport:{width,height:800},serviceWorkers:'block'});
      try{
        const {user,token}=fixtureSession(),posts=[],otp=[],blocked=[];
        await context.route('**/*',async route=>{
          const request=route.request(),url=new URL(request.url());
          if(url.origin===provider){
            const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
            if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
            if(url.pathname==='/auth/v1/otp'){otp.push(url.searchParams.get('redirect_to'));return route.fulfill({headers,json:{}})}
            if(url.pathname==='/auth/v1/user'&&request.headers().authorization==='Bearer '+token)return route.fulfill({headers,json:user});
            blocked.push(url.pathname);return route.abort();
          }
          if(url.origin!==origin){blocked.push(url.origin);return route.abort()}
          if(url.pathname==='/api/listing-suggestions'){
            if(request.method()==='GET')return route.fulfill({json:{items:[],nextCursor:null}});
            assert.equal(request.headers().authorization,'Bearer '+token);
            posts.push(request.postDataJSON());
            if(posts.length===1)return route.abort('failed');
            if(posts.length===2)return route.fulfill({status:429,json:{error:'rate_limited'}});
            return route.fulfill({json:{id:'30000000-0000-4000-8000-000000001234',status:'pending'}});
          }
          if(url.pathname==='/api/launch'){
            const body=request.postDataJSON();
            if(body.operation==='public_review_summaries')
              return route.fulfill({json:{items:body.guides.map(guide=>({...guide,count:0,averageQuality:null}))}});
            return route.fulfill({json:{items:[],nextCursor:null}});
          }
          if(url.pathname==='/api/guide-offerings')return route.fulfill({json:{items:[],nextCursor:null}});
          return route.continue();
        });
        const page=await context.newPage();
        for(const path of ['/','/guides']){
          await page.goto(origin+path+'?q=Qzjx+Guide&state=Washington');
          await page.getByRole('heading',{name:'No matching guides.'}).waitFor();
          const button=page.getByRole('link',{name:'My guide isn’t listed'});
          if(!enabled){assert.equal(await button.count(),0);continue}
          await button.waitFor();
          assert.equal(new URL(await button.getAttribute('href'),origin).searchParams.get('state'),'WA');
          assert.equal(new URL(await button.getAttribute('href'),origin).searchParams.get('name'),'Qzjx Guide');
        }
        if(!enabled){
          assert.equal((await page.goto(origin+'/suggest-guide')).status(),404);
          continue;
        }
        await page.getByRole('link',{name:'My guide isn’t listed'}).click();
        const name=page.getByLabel('Guide or business name');
        await name.waitFor();
        assert.equal(await name.inputValue(),'Qzjx Guide');
        assert.equal(await page.getByLabel('State',{exact:true}).inputValue(),'WA');
        await name.fill('Fixture Guide Outfit');
        await page.getByLabel('Town or area (optional)').fill('Fixture Harbor');
        await page.getByLabel('Public website (optional)').fill('fixture.example.invalid');
        await page.reload();await name.waitFor();
        // Guest fields stay in this tab's memory only. A reload restores URL defaults.
        assert.equal(await name.inputValue(),'Qzjx Guide');
        assert.equal(await page.getByLabel('Town or area (optional)').inputValue(),'');
        assert.equal(await page.getByLabel('Public website (optional)').inputValue(),'');
        await name.fill('Fixture Guide Outfit');
        await page.getByLabel('Town or area (optional)').fill('Fixture Harbor');
        await page.getByLabel('Public website (optional)').fill('fixture.example.invalid');
        assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('ryg:listing-suggestion:'))),false);
        const existing=new URL(await page.getByRole('link',{name:'Check existing listings'}).getAttribute('href'),origin);
        assert.equal(existing.searchParams.get('q'),'Fixture Guide Outfit');
        assert.equal(existing.searchParams.get('state'),'Washington');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
        await page.getByLabel('Email',{exact:true}).fill(user.email);
        await page.getByRole('button',{name:'Email me a sign-in link'}).click();
        await page.getByText(/Check your email for your/).waitFor();
        assert.deepEqual(otp,[origin+'/suggest-guide']);
        assert.equal(posts.length,0);
        const callback=await context.newPage();
        await callback.goto(otp[0]+'#'+new URLSearchParams({access_token:token,refresh_token:'fixture-refresh',
          token_type:'bearer',expires_in:'3600'}));
        // Only edits made after sign-in belong to this account.
        await page.getByRole('button',{name:'Send suggestion'}).waitFor();
        assert.equal(await name.inputValue(),'Qzjx Guide');
        assert.equal(await page.getByLabel('Town or area (optional)').inputValue(),'');
        await name.fill('Fixture Guide Outfit');
        await page.getByLabel('Town or area (optional)').fill('Fixture Harbor');
        await page.getByLabel('Public website (optional)').fill('fixture.example.invalid');
        await page.waitForFunction(id=>JSON.parse(localStorage.getItem('ryg:listing-suggestion:v2:'+id)??'null')?.area==='Fixture Harbor',user.id);
        await callback.reload();
        const send=callback.getByRole('button',{name:'Send suggestion'});await send.waitFor();
        assert.equal(await callback.getByLabel('Guide or business name').inputValue(),'Fixture Guide Outfit');
        assert.equal(await callback.getByLabel('Town or area (optional)').inputValue(),'Fixture Harbor');
        assert.equal(await callback.getByLabel('Public website (optional)').inputValue(),'fixture.example.invalid');
        assert.equal(await send.evaluate(button=>button.getBoundingClientRect().height>=44),true);
        const website=callback.getByLabel('Public website (optional)');
        for(const invalid of ['ftp://fixture.example.invalid','https://user@fixture.example.invalid','https://','just words']){
          await website.fill(invalid);await send.click();
          await callback.getByRole('alert').filter({hasText:/public website address/}).waitFor();
          assert.equal(posts.length,0);
        }
        await website.fill('fixture.example.invalid');
        await send.click();await callback.getByRole('alert').filter({hasText:/couldn’t confirm/}).waitFor();
        await send.click();await callback.getByRole('alert').filter({hasText:/Too many/}).waitFor();
        assert.deepEqual(posts[0],posts[1]);
        await callback.getByLabel('Town or area (optional)').fill('Revised fixture harbor');
        await send.click();await callback.getByRole('heading',{name:'Suggestion pending'}).waitFor();
        assert.notEqual(posts[2].requestId,posts[1].requestId);
        assert.deepEqual(posts[2],{operation:'submit',requestId:posts[2].requestId,name:'Fixture Guide Outfit',state:'WA',
          area:'Revised fixture harbor',website:'https://fixture.example.invalid'});
        assert.ok(!(await callback.locator('main').innerText()).includes(user.email));
        assert.equal(await callback.evaluate(()=>localStorage.getItem('ryg:listing-suggestion:v1')),null);
        assert.equal(await callback.evaluate(id=>localStorage.getItem('ryg:listing-suggestion:v2:'+id),user.id),null);
        assert.deepEqual(blocked,[]);
      }finally{await context.close()}
    }
  }finally{await browser.close()}
});
