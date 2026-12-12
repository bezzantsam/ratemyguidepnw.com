import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL;
assert.match(origin??'',/^http:\/\/127\.0\.0\.1:\d+$/);
const executablePath=process.env.BROWSER_EXECUTABLE;
assert.ok(executablePath);

test('both state profiles load answered category averages only on expansion', {timeout:90000},async()=>{
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const page=await context.newPage();
  const breakdownReads=[],unexpected=[],errors=[];
  const overall={key:'quality',average:4.5,count:245};
  let failOnce=true,waAnswered=true;
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
   if(request.method()==='GET')return route.continue();
   const body=request.postDataJSON(),json=data=>route.fulfill({json:data});
   if(url.pathname==='/api/launch'){
    switch(body.operation){
     case 'review_write_availability':return json({available:body.sourceId!=='wa-001'});
     case 'profile_details':return json({details:null});
     case 'claim_availability':return json({available:false});
     case 'public_reviews':return json({summary:body.sourceId==='wa-021'?{count:0,averageQuality:null}:
      body.jurisdiction==='WA'?{count:1,averageQuality:5,wouldBookAgainResponses:waAnswered?1:0,wouldBookAgainPercent:waAnswered?0:null}:
      {count:245,averageQuality:4.5,wouldBookAgainResponses:4,wouldBookAgainPercent:75},reviews:[]});
     case 'public_review_summaries':return json({items:body.guides.map(guide=>({...guide,count:0,averageQuality:null}))});
     case 'public_rating_breakdown':{
      assert.equal(request.headers().authorization,undefined);
      breakdownReads.push(body);
      if(body.jurisdiction==='WA')return json({items:[{key:'quality',average:5,count:1}]});
      if(failOnce){failOnce=false;return route.fulfill({status:503,json:{error:'service_unavailable'}});}
      return json({items:[overall,{key:'safety',average:4.25,count:12},{key:'catch_care',average:3.5,count:2},
       {key:'kindness',average:5,count:1},{key:'intensity',average:3,count:1}]});
     }
    }
   }
   unexpected.push([url.pathname,body.operation].join(' '));return route.abort();
  });
  const panel=page.locator('details').filter({has:page.locator('summary',{hasText:'Rating breakdown'})});
  const disclosure=panel.locator('summary');
  await page.goto(origin+'/guides/og-0002193');
  await disclosure.waitFor();
  assert.equal(await panel.getAttribute('open'),null);
  assert.equal(breakdownReads.length,0);
  await disclosure.focus();await page.keyboard.press('Enter');
  await panel.getByRole('button',{name:'Retry'}).waitFor();
  const bookAgain=panel.locator('dl > div').filter({has:page.getByText('Would book again',{exact:true})});
  assert.match(await bookAgain.innerText(),/75%\s+4 responses/);
  await page.getByRole('link',{name:'4.5 / 5 · 245 reviews'}).waitFor();
  await panel.getByRole('button',{name:'Retry'}).click();
  await panel.getByText('Catch care',{exact:true}).waitFor();
  const row=label=>panel.locator('dl > div').filter({has:page.getByText(label,{exact:true})});
  assert.match(await row('Overall quality').innerText(),/4\.5 \/ 5\s+245 ratings/);
  assert.match(await row('Safety').innerText(),/4\.25 \/ 5\s+12 ratings/);
  assert.match(await row('Kindness').innerText(),/5\.0 \/ 5\s+1 rating$/);
  assert.match(await row('Trip intensity').innerText(),/Higher means more intense/);
  assert.equal(await panel.locator('dl[aria-label="Average rating by category"] dt').count(),5);
  assert.equal(await panel.getByText('Value',{exact:true}).count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await disclosure.click();await disclosure.click();
  await row('Safety').waitFor();
  assert.equal(breakdownReads.length,2);

  await page.setViewportSize({width:1366,height:850});
  await page.goto(origin+'/washington/wa-004');
  await disclosure.waitFor();
  assert.equal(await panel.getAttribute('open'),null);
  assert.equal(breakdownReads.length,2);
  await disclosure.click();
  await row('Overall quality').waitFor();
  assert.match(await row('Overall quality').innerText(),/5\.0 \/ 5\s+1 rating$/);
  assert.match(await bookAgain.innerText(),/0%\s+1 response$/);
  assert.equal(await panel.locator('dl[aria-label="Average rating by category"] dt').count(),1);
  assert.deepEqual(breakdownReads,[
   {operation:'public_rating_breakdown',jurisdiction:'OR',sourceId:'OG.0002193'},
   {operation:'public_rating_breakdown',jurisdiction:'OR',sourceId:'OG.0002193'},
   {operation:'public_rating_breakdown',jurisdiction:'WA',sourceId:'wa-004'},
  ]);
  waAnswered=false;
  await page.reload();
  await disclosure.click();
  await row('Overall quality').waitFor();
  assert.equal(await bookAgain.count(),0);
  for(const path of ['/washington/wa-021','/washington/wa-001','/guides?q=Rod+Shulley']){
   await page.goto(origin+path,{waitUntil:'networkidle'});
   assert.equal(await disclosure.count(),0);
  }
  assert.equal(breakdownReads.length,4);
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  await context.close();
 }finally{await browser.close();}
});
