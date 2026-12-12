import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,authOrigin=process.env.TEST_API_URL;
for(const url of [origin,authOrigin])assert.match(url??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const key='sb-127-auth-token';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
function session(n){
 const exp=Math.floor(Date.now()/1000)+3600,user={id:id(n),email:'operator'+n+'@example.invalid',aud:'authenticated',
   role:'authenticated',email_confirmed_at:'2026-01-01',app_metadata:{},user_metadata:{}};
 const pack=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 return {access_token:pack({alg:'none'})+'.'+pack({sub:user.id,role:'authenticated',exp})+'.fixture',
   refresh_token:'fixture',expires_in:3600,expires_at:exp,token_type:'bearer',user};
}

test('designated verifier checks, publishes, links and rejects suggestions in the private admin queue',{timeout:90000},async()=>{
 const verifier=session(1),other=session(2),browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const calls=[],writes=[],errors=[];
 let rows=Array.from({length:11},(_,index)=>({id:id(index+10),name:index===0?'River & Coast':('Guide '+index),area:index===0?'Private intake area':null,
   state:'OR',website:index===0?'https://fixture.example.invalid/private-source':index===1?'javascript:alert(1)':null}));
 let unavailable=true,conflict=true,holdRead=false;
 const writeStarted=Promise.withResolvers(),finishWrite=Promise.withResolvers(),readStarted=Promise.withResolvers(),finishRead=Promise.withResolvers();
 try{
  await context.addInitScript(({origin,key,verifier})=>{
    if(location.origin===origin&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(verifier));
  },{origin,key,verifier});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),token=request.headers().authorization;
    if(url.origin===authOrigin){
      const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
      const who=token==='Bearer '+verifier.access_token?verifier:other;
      return route.fulfill({headers,json:url.pathname==='/auth/v1/user'?who.user:{status:'listed',items:[]}});
    }
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/launch'){
      const {operation}=request.postDataJSON();
      return route.fulfill({json:operation==='session'?{authenticated:true,operator:true}:{items:[],offset:0,limit:50}});
    }
    if(url.pathname!=='/api/listing-suggestions'||request.method()!=='POST')return route.continue();
    const data=request.postDataJSON();
    calls.push(data);
    if(token==='Bearer '+other.access_token)return route.fulfill({status:403,json:{error:'forbidden'}});
    assert.equal(token,'Bearer '+verifier.access_token);
    if(data.operation==='queue'){
      assert.deepEqual(Object.keys(data).sort(),['limit','offset','operation']);
      if(unavailable)return route.fulfill({status:503,json:{error:'service_unavailable'}});
      if(holdRead){holdRead=false;readStarted.resolve();await finishRead.promise;}
      return route.fulfill({json:{items:rows.slice(data.offset,data.offset+data.limit)}});
    }
    assert.equal(data.operation,'decide');writes.push(data);
    if(data.action==='publish'&&conflict){
      writeStarted.resolve();await finishWrite.promise;conflict=false;
      return route.fulfill({status:409,json:{error:'conflict'}});
    }
    rows=rows.filter(row=>row.id!==data.id);
    return route.fulfill({json:{id:data.id,status:{publish:'published',link:'linked',reject:'rejected'}[data.action]}});
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(origin+'/admin');
  const queue=page.getByRole('region',{name:'Missing guide suggestions'}),card=name=>queue.getByRole('article',{name,exact:true});
  await queue.getByRole('alert').filter({hasText:/could not be loaded/}).waitFor();
  unavailable=false;await queue.getByRole('button',{name:'Refresh suggestions'}).click();
  const first=card('River & Coast');
  await first.getByText(/Private intake area/).waitFor();
  const site=first.getByRole('link',{name:/private-source/});
  assert.equal(await site.getAttribute('rel'),'noopener noreferrer');
  assert.equal(await site.getAttribute('href'),'https://fixture.example.invalid/private-source');
  assert.equal(await card('Guide 1').getByRole('link',{name:/javascript/}).count(),0);
  const lookup=first.getByRole('link',{name:/Search the directory/});
  const opened=context.waitForEvent('page');await lookup.click();const directory=await opened;
  await directory.waitForFunction(()=>document.querySelector('input[type=search]')?.value==='River & Coast');
  assert.equal(new URL(directory.url()).pathname,'/guides');
  await directory.close();
  await queue.getByRole('button',{name:'Next suggestions'}).click();await card('Guide 10').waitFor();
  await queue.getByRole('button',{name:'Previous suggestions'}).click();await first.waitFor();
  await first.getByText('Publish a new listing',{exact:true}).click();
  await first.getByLabel('Public listing name').fill('R');
  const publish=first.getByRole('button',{name:'Publish listing',exact:true});await publish.click();
  await first.getByRole('alert').waitFor();assert.equal(writes.length,0);
  await first.getByLabel('Public listing name').fill('  Approved Guide  ');
  await first.getByLabel('Public state').selectOption('WA');await first.getByLabel('Public area').fill('  Coast  ');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await publish.evaluate(button=>{button.click();button.click();});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Publish listing')?.disabled);
  await writeStarted.promise;
  assert.equal(writes.length,1);finishWrite.resolve();
  await queue.getByText(/matching listing already exists/).waitFor();
  await publish.click();
  await queue.getByText('Listing published.',{exact:true}).waitFor();
  const expected={operation:'decide',id:id(10),action:'publish',name:'Approved Guide',state:'WA',area:'Coast'};
  assert.deepEqual(writes.slice(0,2),[expected,expected]);
  assert.equal(await first.count(),0);
  for(const [name,path] of [['Guide 1','/guides/og-0000484-bro'],['Guide 2','/washington/wa-001'],['Guide 3','/listings/'+id(501)]]){
    const row=card(name);
    await row.getByText('Link to an existing listing',{exact:true}).click();
    const field=row.getByLabel('Existing directory profile path or URL'),link=row.getByRole('button',{name:'Link existing listing'});
    await field.fill('https://unrelated.invalid'+path);await link.click();await row.getByRole('alert').waitFor();
    await field.fill(origin+path+'?returnTo=%2Fguides%3Fq%3DRiver');await link.click();
    await row.waitFor({state:'detached'});
    assert.deepEqual(writes.at(-1),{operation:'decide',id:id(10+Number(name.split(' ')[1])),action:'link',existingPath:path});
  }
  await card('Guide 4').getByRole('button',{name:'Reject suggestion'}).click();await card('Guide 4').waitFor({state:'detached'});
  assert.deepEqual(writes.at(-1),{operation:'decide',action:'reject',id:id(14)});
  holdRead=true;await queue.getByRole('button',{name:'Refresh suggestions'}).click();
  await readStarted.promise;
  const forbidden=page.waitForResponse(response=>response.url()===origin+'/api/listing-suggestions'&&response.status()===403);
  await page.evaluate(({key,other})=>{
    localStorage.setItem(key,JSON.stringify(other));const channel=new BroadcastChannel(key);
    channel.postMessage({event:'SIGNED_IN',session:other});channel.close();
  },{key,other});
  await queue.waitFor({state:'detached'});finishRead.resolve();
  await page.getByText(other.user.email,{exact:true}).waitFor();
  await page.getByRole('heading',{name:'Flagged reviews'}).waitFor();
  await forbidden;
  assert.equal(await queue.count(),0);
  assert.deepEqual(errors,[]);
 }finally{finishRead.resolve();finishWrite.resolve();await context.close();await browser.close();}
});
