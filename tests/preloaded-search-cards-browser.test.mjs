import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);

test('preloaded search cards show fishing and waters while preserving area and method filters', {timeout:90000}, async t=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
 try{
  for(const width of [390,1366])await t.test(width+'px',async()=>{
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
   const page=await context.newPage();
   const unexpected=[];
   page.on('pageerror',error=>unexpected.push(error.message));
   await context.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin){
     if(url.pathname==='/api/launch'&&request.postDataJSON()?.operation==='public_review_summaries'){
      const items=request.postDataJSON().guides.map(guide=>({...guide,count:0,averageQuality:null}));
      return route.fulfill({json:{items}});
     }
     if(url.pathname==='/api/launch'&&['public_trip_evidence','public_captain_trip_evidence'].includes(request.postDataJSON()?.operation)){
      return route.fulfill({json:{items:[],nextCursor:null}});
     }
     if(request.method()==='GET')return route.continue();
    }
    unexpected.push(request.method()+' '+url.pathname);
    return route.abort();
   });
   const records=[
    {name:'Donald Gresham',fishing:'Salmon · Buoy 10 salmon',waters:'Columbia River · Willamette River · Buoy 10'},
    {name:'Jeffrey Keightley',fishing:'Salmon · Bottom fishing · Buoy 10 salmon',waters:'Buoy 10'},
   ];
   for(const path of ['/','/guides']){
    await page.goto(origin+path);
    for(const record of records){
     await page.getByRole('searchbox').fill(record.name);
     const card=page.locator('a.guide-result').filter({has:page.getByRole('heading',{name:record.name,exact:true})});
     await card.getByText('No reviews yet',{exact:true}).waitFor();
     assert.equal(await card.locator('p').filter({hasText:/^Fishing /}).innerText(),'Fishing '+record.fishing);
     assert.equal(await card.locator('p').filter({hasText:/^Waters /}).innerText(),'Waters '+record.waters);
     assert.doesNotMatch(await card.innerText(),/\(method\)|operator team|source-linked|registry|imported|credentials|\+ more|Coast Range/i);
     if(path==='/guides'&&record.name==='Jeffrey Keightley'&&process.env.ARTIFACT_DIR){
      await card.screenshot({path:join(process.env.ARTIFACT_DIR,width+'-jeffrey.png')});
     }
    }
   }
   await page.goto(origin+'/guides?q=Jeffrey+Keightley&state=Oregon');
   await page.getByText('More filters and gear',{exact:true}).click();
   await page.getByRole('combobox',{name:'Area',exact:true}).selectOption('Coast Range');
   await page.getByRole('combobox',{name:/^Fishing methods/}).selectOption('Bottom fishing');
   const jeffrey=page.locator('a.guide-result').filter({hasText:'Jeffrey Keightley'});
   await jeffrey.waitFor();
   assert.equal(new URL(await jeffrey.getAttribute('href'),origin).pathname,'/guides/og-0000609');
   await page.reload();
   await jeffrey.waitFor();
   await page.locator('summary').filter({hasText:'More filters and gear'}).click();
   assert.equal(await page.getByRole('combobox',{name:'Area',exact:true}).inputValue(),'Coast Range');
   assert.equal(await page.getByRole('combobox',{name:/^Fishing methods/}).inputValue(),'Bottom fishing');
   await page.goto(origin+'/guides?q=Andrew+Perry');
   const outfitter=page.locator('a.guide-result').filter({hasText:'Andrew Perry'});
   assert.match(await outfitter.locator('p').filter({hasText:/^Outfitter trips /}).innerText(),/Bottom fishing/);
   assert.equal(await outfitter.locator('p').filter({hasText:/^Fishing .*Bottom fishing/}).count(),0);
   assert.deepEqual(unexpected,[]);
   await context.close();
  });
 }finally{await browser.close();}
});
