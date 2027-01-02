import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,authOrigin=process.env.TEST_API_URL,browserPath=process.env.BROWSER_EXECUTABLE;
for(const value of [origin,authOrigin])if(!value||!/^http:\/\/127\.0\.0\.1:\d+$/.test(value))throw Error('Distinct isolated loopback servers are required');
if(origin===authOrigin||!browserPath)throw Error('Isolated browser configuration is required');
const reviewer='10000000-0000-4000-8000-000000000001',operator='20000000-0000-4000-8000-000000000002',reporter='50000000-0000-4000-8000-000000000005',reviewId='30000000-0000-4000-8000-000000000003',claimId='40000000-0000-4000-8000-000000000004',reportId='60000000-0000-4000-8000-000000000006';
const jwt=id=>`${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url')}.fixture`;
const tokens={[reviewer]:jwt(reviewer),[operator]:jwt(operator),[reporter]:jwt(reporter)};

// Detail ratings are star groups. Each star reads "4 of 5" so it is never mistaken for the overall "4 stars".
const detailStar=(root,label,score)=>root.getByRole('group',{name:label,exact:true}).getByRole('radio',{name:`${score} of 5`,exact:true});
// Restored answers are also read while their section is closed.
const detailAnswer=(root,label)=>root.getByRole('group',{name:label,exact:true,includeHidden:true}).evaluate(group=>group.querySelector('input:checked')?.value??'');
const clearDetail=(root,label)=>root.getByRole('button',{name:`Clear ${label}`,exact:true}).click();

async function openDetail(root, label) {
 const summary=root.getByText(label, {exact:true});
 if(!(await summary.evaluate(el=>el.parentElement.open)))await summary.click();
}

async function closeFixtureContext(context){
 // Keep request interception installed until every application document has stopped.
 // Closing a live auth page can otherwise release a late RPC while routes are torn down.
 for(const page of context.pages())if(!page.isClosed())await page.goto('about:blank');
 await context.close();
}
async function closeFixtureBrowser(browser){
 for(const context of browser.contexts())await closeFixtureContext(context);
 await browser.close();
}

test('reviews and edits publish automatically, while flags wait for an authorized keep or remove decision', {timeout:120000},async()=>{
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 const state={review:null,revision:null,claim:null,report:null,requests:[],blocked:[],errors:[]};
 const publicReview=()=>({id:reviewId,quality:state.review.quality,intensity:state.review.intensity,
  would_book_again:state.review.wouldBookAgain,communication:state.review.ratings?.communication??null,
  value_rating:state.review.ratings?.value??null,body:state.review.body,relationship_disclosure:state.review.relationship,
  published_at:'2026-11-20T00:00:00Z',trip_month:state.review.tripMonth?`${state.review.tripMonth}-01`:null,
  trip_responses:state.review.tripResponses??null});
 async function contextFor(actor,viewport){
  const context=await browser.newContext({viewport,serviceWorkers:'block'});
  const session={access_token:tokens[actor],refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:actor,email:'fixture@example.invalid',aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{}}};
  await context.addInitScript(({session,origin})=>{if(location.origin!==origin)return;localStorage.setItem('sb-127-auth-token',JSON.stringify(session));Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__fixtureCopied=text}}})},{session,origin});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===authOrigin){
    const allowed=['/auth/v1/user','/rest/v1/rpc/rmg_account_saved_guides_v1'];
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
    if(allowed.includes(url.pathname)&&req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(url.pathname==='/auth/v1/user'&&req.method()==='GET')return route.fulfill({status:200,headers,json:session.user});
    if(url.pathname==='/rest/v1/rpc/rmg_account_saved_guides_v1'&&req.method()==='POST'){
     assert.equal(req.headers().authorization,`Bearer ${tokens[actor]}`);
     assert.deepEqual(req.postDataJSON(),{p_action:'list',p_guides:[]});
     return route.fulfill({status:200,headers,json:{status:'listed',items:[]}});
    }
    state.blocked.push(`auth:${url.pathname}`);return route.abort();
   }
   if(url.origin===origin&&url.pathname==='/api/profile-verification')return route.fulfill({json:{confirmed:false}});
   // Website sales are not part of this journey: the claim form's offer and the console's request count may be unavailable.
   if(url.origin===origin&&url.pathname==='/api/website-requests')return route.fulfill({status:503});
   // The console's own panels (visits, trip requests, billing) are not part of this journey and may be unavailable.
   if(url.origin===origin&&url.pathname.startsWith('/api/admin-')){assert.equal(actor,operator,'only an operator opens the console panels');return route.fulfill({status:503})}
   if(url.origin===origin&&url.pathname==='/api/launch'){
    const input=req.postDataJSON(),headers=req.headers();state.requests.push({actor,operation:input.operation,input});
    if(!['public_reviews','profile_details','review_detail','review_write_availability','review_helpful_read','claim_availability'].includes(input.operation)&&headers.authorization!==`Bearer ${tokens[actor]}`)return route.fulfill({status:401,json:{error:'sign_in_required'}});
    let data;
    switch(input.operation){
     case 'public_reviews':data={summary:{count:state.review?.status==='published'?1:0,averageQuality:state.review?.status==='published'?state.review.quality:null},reviews:state.review?.status==='published'?[publicReview()]:[],limit:100};break;
     case 'review_write_availability':data={available:true};break;
     case 'review_helpful_read':data={items:input.reviewIds.map(id=>({id,count:0,voted:false,own:actor===reviewer}))};break;
     case 'own_review_for_guide':data={review:actor===reviewer&&state.review?{id:reviewId,status:state.review.status}:null};break;
     case 'profile_details':data={details:null,attribution:'captain_declared'};break;
     case 'review_detail':if(state.review?.status!=='published'||input.id!==reviewId)return route.fulfill({status:404,json:{error:'not_found'}});data={review:publicReview()};break;
     case 'session':data={authenticated:true,operator:actor===operator};break;
     case 'my_submissions':data={items:actor===reviewer?[...(state.review?[{id:reviewId,kind:'review',status:state.review.status,created_at:'2026-11-20T00:00:00Z',jurisdiction:'OR',source_id:'OG.0002254',review_id:null}]:[]),...(state.revision?[{id:state.revision.id,kind:'revision',status:state.revision.status,created_at:'2026-11-20T00:00:00Z',jurisdiction:'OR',source_id:'OG.0002254',review_id:reviewId}]:[]),...(state.claim?[{id:claimId,kind:'claim',status:'pending',created_at:'2026-11-20T00:00:00Z',jurisdiction:'OR',source_id:'OG.0002254',review_id:null}]:[])]:[],offset:input.offset,limit:input.limit};break;
     case 'submit_review':assert.equal(actor,reviewer);state.review={...input,status:'published'};data={id:reviewId,status:'published'};break;
     case 'submit_revision':
      assert.equal(actor,reviewer);assert.equal(input.reviewId,reviewId);assert.equal(state.review?.status,'published');
      state.revision={...input,id:'70000000-0000-4000-8000-000000000007',status:'approved'};
      state.review={...state.review,...input,ratings:{...state.review.ratings,...input.ratings}};
      data={id:state.revision.id,status:'approved'};break;
     case 'claim_availability':data={available:true};break;
     case 'claim_status':data={status:state.claim?'pending':'none'};break;
     case 'submit_claim':state.claim=input;data={id:claimId,status:'pending',existing:false};break;
     case 'report_review':
      assert.equal(actor,reporter);assert.equal(state.review?.status,'published');assert.equal(input.reviewId,reviewId);
      data={id:reportId,status:'submitted',existing:!!state.report};state.report={id:reportId,reason:input.reason,status:'submitted'};break;
     case 'operator_queue':
      if(actor!==operator)return route.fulfill({status:403,json:{error:'forbidden'}});
      data={items:input.kind==='report'&&state.report?.status==='submitted'?[{id:state.report.id,review_id:reviewId,guide_name:'Fixture Guide',reason:state.report.reason,review_status:state.review.status,public_review_body:state.review.status==='published'?state.review.body:null,created_at:'2026-11-20T00:00:00Z'}]:[],offset:input.offset,limit:input.limit};break;
     case 'operator_decide':throw Error('Automatic publication must not require a manual approval');
     case 'resolve_report':
      if(actor!==operator)return route.fulfill({status:403,json:{error:'forbidden'}});
      assert.equal(input.id,state.report.id);assert.ok(['keep','remove'].includes(input.action));assert.ok(input.reason.trim());
      state.report.status='resolved';if(input.action==='remove')state.review.status='removed';
      data={id:state.report.id,status:'resolved',review_id:reviewId,review_status:state.review.status};break;
     default:throw Error(`Unexpected synthetic operation: ${input.operation}`);
    }
    return route.fulfill({status:200,json:data});
   }
   if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();state.blocked.push(url.origin);return route.abort();
  });
  return context;
 }
 try{
  const context=await contextFor(reviewer,{width:1280,height:800}),page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>state.errors.push(e.message));
  // Patch 52: the rating finder page is gone; the home search result's "Rate" link opens the profile at its rating form.
  await page.goto(`${origin}/guides/og-0002254?intent=review#write-review`,{waitUntil:'networkidle'});
  const ratingProfile=url=>url.pathname==='/guides/og-0002254'&&url.searchParams.get('intent')==='review'&&url.hash==='#write-review';
  await page.waitForURL(ratingProfile);
  await page.getByText('No published reviews yet.').waitFor();
  await page.getByText('Fished with this guide? Be the first to share your experience.').waitFor();
  await page.getByRole('radio',{name:'5 stars'}).check();
  await page.getByText('Add details (optional)',{exact:true}).click();
  await page.getByLabel('Would you book again? (optional)').selectOption('yes');
  await openDetail(page,'Guide and catch ratings');await detailStar(page,'Organization',3).check();
  await page.getByLabel('How many fish did your group land?',{exact:false}).fill('0');
  await openDetail(page,'Guide and catch ratings');await page.getByText('More ratings (optional)',{exact:true}).click();
  await detailStar(page,'Communication',4).check();await detailStar(page,'Value',3).check();
  await page.getByLabel('Your experience').fill('A good firsthand trip.');
  await page.getByText('Tell us more',{exact:true}).click();await page.getByLabel('Trip month (optional)').fill('2026-07');
  await page.getByRole('button',{name:'Confirm and submit review'}).click();
  // No reload, moderator, or queue action is needed to see the submitted review and aggregate.
  await page.locator('#reviews').getByText('A good firsthand trip.',{exact:true}).waitFor();
  await page.getByRole('link',{name:'5.0 / 5 · 1 review'}).waitFor();
  assert.equal(state.review.status,'published');assert.equal(state.requests.some(r=>r.operation==='operator_decide'),false);
  const reviewStatus=page.getByRole('link',{name:'View your review status'});await reviewStatus.waitFor();assert.equal(await reviewStatus.getAttribute('href'),'#your-submissions');
  assert.equal(state.review.intensity,null);assert.equal(state.review.wouldBookAgain,true);assert.equal(state.review.ratingVersion,1);assert.deepEqual(state.review.ratings,{communication:4,value:3});
  assert.equal(state.review.sourceId,'OG.0002254');assert.equal(state.review.tripMonth,'2026-07');
  const claimSection=page.locator('#claim-profile');await claimSection.getByRole('link',{name:'Claim this profile',exact:true}).click();
  await claimSection.getByRole('heading',{name:'Do you have a website?'}).waitFor();await claimSection.getByRole('button',{name:'Next',exact:true}).click();
  await claimSection.getByLabel('Your name').fill('Fixture Captain');assert.equal(state.claim,null,'the first step must not send the claim');
  await claimSection.getByLabel('Anything else that shows it’s you').fill('I operate the guide business shown on this listing.');
  await claimSection.getByRole('button',{name:'Submit claim request'}).click();await claimSection.getByText('Your claim request is pending review. Your evidence is private.').waitFor();
  assert.equal(state.claim!==null,true,'claim requests retain their existing separate approval flow');
  await page.getByText('Sharing options',{exact:true}).click();await page.getByRole('button',{name:'Copy review request link'}).click();assert.equal(await page.evaluate(()=>window.__fixtureCopied),'https://rateyourguide.com/guides/og-0002254?intent=review#write-review');

  const reporting=await contextFor(reporter,{width:390,height:844}),reportPage=await reporting.newPage();reportPage.on('pageerror',e=>state.errors.push(e.message));
  await reportPage.goto(`${origin}/admin`,{waitUntil:'domcontentloaded'});
  await reportPage.getByText('This account does not have operator access. Sign out, then use your authorized moderator email.').waitFor();
  assert.equal(await reportPage.getByRole('button',{name:'Remove review',exact:true}).count(),0);
  assert.equal(state.requests.some(r=>r.actor===reporter&&r.operation==='operator_queue'),false);
  await reportPage.goto(`${origin}/guides/og-0002254`,{waitUntil:'domcontentloaded'});
  const ratingSummary=reportPage.getByRole('link',{name:'5.0 / 5 · 1 review'});await ratingSummary.waitFor();
  for(const item of [ratingSummary,reportPage.locator('.guide-rate'),reportPage.getByRole('button',{name:'Share profile'})]){
    const box=await item.boundingBox();assert.ok(box&&box.y>=0&&box.y+box.height<=844,'rating and actions fit on the first mobile screen');
  }
  await ratingSummary.click();await reportPage.waitForURL(url=>url.hash==='#reviews');
  await reportPage.getByRole('button',{name:'Report review'}).click();await reportPage.getByLabel('What’s wrong with this review?').selectOption('other');await reportPage.getByRole('button',{name:'Send report'}).click();await reportPage.getByText('Report sent. We’ll review it.').waitFor();
  assert.equal(state.review.status,'published','a flag alone must not hide a review or change its score');
  await reportPage.locator('#reviews').getByText('A good firsthand trip.',{exact:true}).waitFor();
  const admin=await contextFor(operator,{width:1280,height:800}),queue=await admin.newPage();queue.on('pageerror',e=>state.errors.push(e.message));await queue.goto(`${origin}/admin`,{waitUntil:'domcontentloaded'});
  await queue.getByRole('heading',{name:'Flagged reviews',exact:true}).waitFor();
  assert.equal(await queue.locator('#queue-flagged-reviews').getAttribute('aria-pressed'),'true','admin opens directly on flags');
  await queue.getByText('Review report · Fixture Guide').waitFor();
  await queue.getByLabel('Private decision note').fill('The flag does not identify a reason to remove this review.');
  await queue.getByRole('button',{name:'Keep review and dismiss flag',exact:true}).click();
  await queue.getByText('Flag dismissed. The review remains published.').waitFor();
  assert.equal(state.review.status,'published');assert.equal(state.report.status,'resolved');
  await reportPage.waitForLoadState('networkidle');await closeFixtureContext(reporting);

  await page.getByRole('button',{name:'Copy review link'}).click();assert.equal(await page.evaluate(()=>window.__fixtureCopied),`https://rateyourguide.com/guides/og-0002254#review-${reviewId}`);
  await page.setViewportSize({width:390,height:844});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#reviews').getByText('A good firsthand trip.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Edit your review'}).click();
  const editor=page.locator('form').filter({has:page.getByRole('heading',{name:'Edit your review'})});
  await openDetail(editor,'Guide and catch ratings');await editor.getByText('More ratings (optional)',{exact:true}).click();assert.equal(await detailAnswer(editor,'Communication'),'4');assert.equal(await editor.getByLabel('Would you book again? (optional)').inputValue(),'yes');
  assert.equal(await detailAnswer(editor,'Organization'),'3');await clearDetail(editor,'Organization');
  assert.equal(await editor.getByLabel('How many fish did your group land?',{exact:false}).inputValue(),'0');await clearDetail(editor,'Value');
  await editor.getByRole('radio',{name:'4 stars'}).check();await editor.getByLabel('Your experience').fill('A good firsthand trip with a corrected detail.');
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Edit your review'}).click();await editor.getByLabel('Your experience').waitFor();
  assert.equal(await editor.getByLabel('Your experience').inputValue(),'A good firsthand trip with a corrected detail.');assert.equal(await editor.getByRole('radio',{name:'4 stars'}).isChecked(),true);
  await openDetail(editor,'Guide and catch ratings');await editor.getByText('More ratings (optional)',{exact:true}).click();assert.equal(await detailAnswer(editor,'Value'),'');assert.equal(await detailAnswer(editor,'Organization'),'');await editor.getByText(/By submitting, I confirm I personally took this trip/).waitFor();
  await editor.getByRole('button',{name:'Confirm and submit changes',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Review edit: approved'}).getByText('Your changes have been published.',{exact:true}).waitFor();
  await page.locator('#reviews').getByText('A good firsthand trip with a corrected detail.',{exact:true}).waitFor();await page.getByRole('link',{name:'4.0 / 5 · 1 review'}).waitFor();
  assert.equal(state.revision.status,'approved');assert.deepEqual(state.revision.ratings,{value:null});assert.equal(Object.hasOwn(state.revision,'wouldBookAgain'),false);assert.deepEqual(state.revision.tripResponses.answers.organization,{state:'not_applicable'});assert.equal(state.revision.tripResponses.answers.fish_landed.value,0);
  assert.equal(state.review.body,'A good firsthand trip with a corrected detail.');assert.equal(state.requests.some(r=>r.operation==='operator_decide'),false);
  assert.equal(await page.evaluate(()=>Object.entries(localStorage).some(([key,value])=>key.startsWith('rmg:review-draft:v1:')&&value.includes('A good firsthand trip with a corrected detail.'))),false);
  if(process.env.BROWSER_SCREENSHOT_DIR){mkdirSync(process.env.BROWSER_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:join(process.env.BROWSER_SCREENSHOT_DIR,'synthetic-launch-mobile.png'),fullPage:true})}

  // A later independent flag arrives in the synthetic queue. Only an explicit removal changes visibility.
  state.report={id:'80000000-0000-4000-8000-000000000008',reason:'harassment_or_private_info',status:'submitted'};
  await queue.getByRole('button',{name:'Refresh queue',exact:true}).click();await queue.getByText('Review report · Fixture Guide').waitFor();
  await queue.getByLabel('Private decision note').fill('The flagged review includes identifying details requiring removal.');
  await queue.getByRole('button',{name:'Remove review',exact:true}).click();await queue.getByText('Review removed from public view. Flag resolved.').waitFor();
  assert.equal(state.review.status,'removed');assert.equal(state.report.status,'resolved');
  await page.reload({waitUntil:'domcontentloaded'});await page.getByText('No published reviews yet.',{exact:true}).waitFor();
  assert.equal(await page.locator('#reviews').getByText('A good firsthand trip with a corrected detail.',{exact:true}).count(),0);
  assert.deepEqual(state.requests.filter(r=>r.operation==='resolve_report').map(r=>r.input.action),['keep','remove']);
  await Promise.all([page.waitForLoadState('networkidle'),queue.waitForLoadState('networkidle')]);
  assert.deepEqual(state.blocked,[]);assert.deepEqual(state.errors,[]);await closeFixtureContext(admin);await closeFixtureContext(context);
 }finally{await closeFixtureBrowser(browser)}
});

test('phone review drafts survive interruption, reload and auth refresh without crossing account or guide boundaries', {timeout:120000},async()=>{
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 const pageErrors=[],blocked=[],attempts=[];
 const stored=new Map();
 let failStatus=false;
 const options={viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'};
 const context=await browser.newContext(options);
 const sessions=Object.fromEntries([reviewer,reporter].map(id=>[id,{
  access_token:tokens[id],refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,
  expires_at:Math.floor(Date.now()/1000)+3600,
  user:{id,email:'fixture@example.invalid',aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{}},
 }]));
 await context.addInitScript(({sessions,reviewer,origin})=>{
  if(location.origin!==origin||localStorage.getItem('review-fixture-primed'))return;
  localStorage.setItem('review-fixture-primed','true');
  localStorage.setItem('sb-127-auth-token',JSON.stringify(sessions[reviewer]));
 },{sessions,reviewer,origin});
 const first='OG.0002254',second='OG.0002193';
 let rejectedLookupCount=0;
 const previousRejection={id:'70000000-0000-4000-8000-000000000007',status:'rejected'};
 stored.set(reviewer+':'+first,previousRejection);
 const guidePath=id=>'/guides/'+id.toLowerCase().replace('.','-')+'?intent=review#write-review';
 const expectedText='A firsthand review that must stay in this form.';
 const error={error:'service_unavailable'};
 const json=(route,data,status=200)=>route.fulfill({status,json:data,headers:{'access-control-allow-origin':origin}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  const actor=Object.keys(sessions).find(id=>request.headers().authorization===`Bearer ${tokens[id]}`);
  if(url.origin===authOrigin){
   const allowed=['/auth/v1/user','/auth/v1/logout','/rest/v1/rpc/rmg_account_saved_guides_v1'];
   const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
   if(allowed.includes(url.pathname)&&request.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(url.pathname==='/auth/v1/user'&&request.method()==='GET')return actor?json(route,sessions[actor].user):json(route,{message:'Unauthorized'},401);
   if(url.pathname==='/auth/v1/logout'&&request.method()==='POST')return route.fulfill({status:204,headers});
   if(url.pathname==='/rest/v1/rpc/rmg_account_saved_guides_v1'&&request.method()==='POST'){
    assert.ok(actor,'only known synthetic accounts may read a shortlist');
    assert.deepEqual(request.postDataJSON(),{p_action:'list',p_guides:[]});
    return route.fulfill({status:200,headers,json:{status:'listed',items:[]}});
   }
  }
  if(url.origin===origin&&url.pathname==='/api/profile-verification')return json(route,{confirmed:false});
  if(url.origin===origin && url.pathname==='/api/launch'){
   const input=request.postDataJSON();
   const key=`${actor}:${input.sourceId}`;
   switch(input.operation){
    case 'public_reviews': return json(route,{summary:{count:0,averageQuality:null},reviews:[],limit:100});
    case 'profile_details': return json(route,{details:null,attribution:'captain_declared'});
    case 'review_write_availability': return json(route,{available:true});
    case 'claim_availability': return json(route,{available:false});
    case 'claim_status': return json(route,{status:'none'});
    case 'session': return actor?json(route,{authenticated:true,operator:false}):json(route,error,401);
    case 'my_submissions': return json(route,{items:actor===reviewer?[{...previousRejection,kind:'review',created_at:'2026-11-19T00:00:00Z',jurisdiction:'OR',source_id:first,review_id:null}]:[],offset:0,limit:50});
    case 'own_review_for_guide': {
     if(failStatus){failStatus=false;return json(route,error,503);}
     const review=stored.get(key)??null;
     // Older servers return the rejected row. The current lookup returns only reviews that block a new one.
     if(review?.status==='rejected'&&++rejectedLookupCount>1)return json(route,{review:null});
     return json(route,{review});
    }
    case 'submit_review': {
     attempts.push({actor,source:input.sourceId,body:input.body});
     if(input.sourceId===first&&attempts.length===1)return json(route,error,503);
     if(stored.has(key)&&stored.get(key).status!=='rejected')return json(route,{error:'duplicate_review'},409);
     const receipt={id:reviewId,status:'published'};
     stored.set(key,receipt);
     return input.sourceId===second?json(route,error,503):json(route,receipt);
    }
    default: throw Error(`Unexpected review fixture call: ${input.operation}`);
   }
  }
  if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin);return route.abort();
 });
 try{
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror',error=>pageErrors.push(error.message));
  const text=page.getByLabel('Your experience');
  const revealDetails=async()=>{const details=page.locator('details').filter({has:page.getByText('Add details (optional)',{exact:true})});if(!(await details.evaluate(el=>el.open)))await details.locator('summary').first().click();};
  const submit=page.getByRole('button',{name:'Confirm and submit review',exact:true});
  const check=page.getByRole('button',{name:'Check before retrying',exact:true});
  const draftPrefix='rmg:review-draft:v1:';
  const draftEntries=()=>page.evaluate(prefix=>Object.entries(localStorage).filter(([key])=>key.startsWith(prefix)),draftPrefix);
  const saved=page.getByText('Draft saved on this device.',{exact:true});
  const discard=page.getByRole('button',{name:'Discard draft',exact:true});
  async function authEvent(event,actor){
   await page.evaluate(({event,session})=>{
    const key='sb-127-auth-token';
    if(session)localStorage.setItem(key,JSON.stringify(session));else localStorage.removeItem(key);
    const channel=new BroadcastChannel(key);
    channel.postMessage({event,session});channel.close();
   },{event,session:actor?sessions[actor]:null});
  }
  const responseFor=operation=>page.waitForResponse(response=>{
   const request=response.request();
   return new URL(response.url()).pathname==='/api/launch'&&request.method()==='POST'&&request.postDataJSON().operation===operation;
  });
  async function fill(id,body){
   await page.goto(origin+guidePath(id),{waitUntil:'domcontentloaded'});
   await revealDetails();await text.fill(body);
   await page.getByRole('radio',{name:'5 stars'}).check();await page.getByLabel('Would you book again? (optional)').selectOption('no');
  }
  // This is still an unfinished draft: no submit or explicit save has occurred.
  await fill(first,expectedText);
  await openDetail(page,'Guide and catch ratings');await detailStar(page,'Safety',4).check();
  await openDetail(page,'Guide and catch ratings');await detailStar(page,'Organization',3).check();
  await page.getByLabel('How many fish did your group land?',{exact:false}).fill('0');
  await openDetail(page,'Guide and catch ratings');await page.getByText('More ratings (optional)',{exact:true}).click();
  await detailStar(page,'Communication',2).check();
  await page.getByText('Tell us more',{exact:true}).click();
  await page.getByLabel('Trip month (optional)').fill('2026-07');
  await page.getByLabel('Trip intensity (optional)').selectOption('3');
  await page.getByLabel('Was a dog present?',{exact:true}).selectOption('value:no');
  await page.getByLabel('What duration did you agree on, in minutes?',{exact:true}).selectOption('value');
  // Persist an incomplete optional answer as typed, without submission validation erasing it.
  await page.reload({waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),expectedText);
  assert.equal(await page.getByRole('radio',{name:'5 stars'}).isChecked(),true);
  assert.equal(await page.getByLabel('Would you book again? (optional)').inputValue(),'no');
  assert.equal(await page.getByLabel('Your relationship to this guide or business').count(),0);
  await page.getByText(/By submitting, I confirm I personally took this trip/).waitFor();
  assert.equal(await detailAnswer(page,'Safety'),'4');
  assert.equal(await detailAnswer(page,'Organization'),'3');
  assert.equal(await page.getByLabel('How many fish did your group land?',{exact:false}).inputValue(),'0');
  await openDetail(page,'Guide and catch ratings');await page.getByText('More ratings (optional)',{exact:true}).click();
  assert.equal(await detailAnswer(page,'Communication'),'2');
  await page.getByText('Tell us more',{exact:true}).click();
  assert.equal(await page.getByLabel('Trip month (optional)').inputValue(),'2026-07');
  assert.equal(await page.getByLabel('Trip intensity (optional)').inputValue(),'3');
  assert.equal(await page.getByLabel('Was a dog present?',{exact:true}).inputValue(),'value:no');
  assert.equal(await page.getByLabel('What duration did you agree on, in minutes?',{exact:true}).inputValue(),'value');
  assert.equal(await page.getByLabel('Minutes',{exact:true}).inputValue(),'');
  await page.getByLabel('What duration did you agree on, in minutes?',{exact:true}).selectOption('');
  await page.locator('#your-submissions').getByText('rejected',{exact:true}).waitFor();
  assert.equal(attempts.length,0,'an earlier rejection keeps the fresh draft editable on reload');

  // Simulate browser lifecycle notifications and Supabase's same-account refocus notifications.
  // Real iOS process eviction is represented separately by a complete page reload above.
  await text.focus();
  await text.evaluate(element=>{
   window.__reviewDraftNode=element;element.setSelectionRange(4,10);
   window.__reviewDraftRemovals=0;
   new MutationObserver(()=>{if(!element.isConnected)window.__reviewDraftRemovals++}).observe(document.body,{childList:true,subtree:true});
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false}));
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new Event('focus'));
  });
  await authEvent('SIGNED_IN',reviewer);
  await authEvent('TOKEN_REFRESHED',reviewer);
  await page.waitForTimeout(200);
  assert.equal(await text.inputValue(),expectedText);
  assert.deepEqual(await text.evaluate(element=>({sameNode:element===window.__reviewDraftNode,focused:element===document.activeElement,selection:[element.selectionStart,element.selectionEnd],removals:window.__reviewDraftRemovals})),{sameNode:true,focused:true,selection:[4,10],removals:0});
  await saved.waitFor();
  assert.equal((await draftEntries()).length,1);
  await submit.click();
  await check.waitFor();
  assert.equal(await text.inputValue(),expectedText);
  assert.equal(await submit.isDisabled(),true);
  assert.equal(attempts.length,1);
  await page.reload({waitUntil:'domcontentloaded'});
  await check.waitFor();
  assert.equal(await text.inputValue(),expectedText);
  assert.equal(await submit.isDisabled(),true,'reload must retain the uncertain-submission retry guard');
  assert.equal(attempts.length,1);
  failStatus=true;
  await Promise.all([responseFor('own_review_for_guide'),check.click()]);
  await page.getByText('We couldn’t check your review. Your draft is still here.').waitFor();
  assert.equal(await submit.isDisabled(),true);
  assert.equal(await text.inputValue(),expectedText);
  await check.click();
  await page.getByText('You can submit your draft again.',{exact:true}).waitFor();
  assert.equal(attempts.length,1);
  await submit.click();
  await page.locator('#your-submissions').getByText('Your review is published.').waitFor();
  assert.deepEqual(attempts.slice(0,2),[0,1].map(()=>({actor:reviewer,source:first,body:expectedText})));
  assert.deepEqual(await draftEntries(),[],'a confirmed receipt clears the saved draft');
  assert.equal(await page.locator('#your-submissions').getByText('rejected',{exact:true}).count(),1,'the earlier rejection appears once beside the active review');
  assert.equal(await submit.count(),0,'a published replacement keeps its usual edit flow');

  await fill(second,'A review saved before its response arrived.');
  await submit.click();
  await check.click();
  await page.locator('#your-submissions').getByText('Your review is published.').waitFor();
  assert.equal(attempts.length,3);
  assert.equal(await submit.count(),0);
  assert.deepEqual(await draftEntries(),[],'receipt recovery also clears the saved draft');

  const other='/guides/og-0000544?intent=review#write-review';
  const privateText='Private unsent text for this account and guide.';
  await page.goto(origin+other,{waitUntil:'domcontentloaded'});
  await revealDetails();await text.fill(privateText);
  await page.goto(origin+'/guides/og-0003225?intent=review#write-review',{waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),'','a different guide must not inherit a draft');
  await revealDetails();await text.fill('A separate draft for the second guide.');
  await page.goto(origin+other,{waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),privateText,'returning to the original guide restores only its draft');
  assert.equal((await draftEntries()).length,2);
  await authEvent('SIGNED_IN',reporter);
  await page.waitForTimeout(200);
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),'','another signed-in account must not see the original account draft');
  const replacement='A draft belonging to the second account.';
  await revealDetails();await text.fill(replacement);
  await page.reload({waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),replacement);
  await discard.click();
  assert.equal(await text.inputValue(),'');
  await page.reload({waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),'','discarded content must not return on reload');
  await revealDetails();await text.fill('This draft must disappear when its account signs out.');
  await page.locator('#write-review').getByRole('button',{name:'Sign out',exact:true}).click();
  await page.locator('#write-review').getByRole('button',{name:'Email me a sign-in link'}).waitFor();
  assert.equal(await text.count(),0);
  assert.ok(!(await draftEntries()).some(([,value])=>value.includes('This draft must disappear')));
  await authEvent('SIGNED_IN',reporter);
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),'');

  // Invalid stored JSON must not crash the form or be shown as a recovered draft.
  await revealDetails();await text.fill('Temporary draft used to locate its scoped storage key.');
  const entry=(await draftEntries()).find(([,value])=>value.includes('Temporary draft used to locate'));
  assert.ok(entry);
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await page.evaluate(key=>localStorage.setItem(key,'{invalid json'),entry[0]);
  await page.goto(origin+other,{waitUntil:'domcontentloaded'});
  await revealDetails();await text.waitFor();
  assert.equal(await text.inputValue(),'');

  // Storage failure leaves the current form editable and never falsely reports a saved draft.
  await page.evaluate(prefix=>{
   const setItem=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
    if(this===localStorage&&key.startsWith(prefix))throw new DOMException('Synthetic storage limit','QuotaExceededError');
    return setItem.call(this,key,value);
   };
  },draftPrefix);
  await revealDetails();await text.fill('Still editable when browser storage is unavailable.');
  assert.equal(await text.inputValue(),'Still editable when browser storage is unavailable.');
  await page.getByText('This browser cannot save your draft. Keep this page open to avoid losing it.',{exact:true}).waitFor();
  assert.equal(await saved.count(),0);
  assert.equal(attempts.length,3);
  assert.deepEqual(blocked,[]);
  assert.deepEqual(pageErrors,[]);
 }finally{
  await closeFixtureBrowser(browser);
 }
});

test('a booking pause preserves the marked request across reload and renews it after edits or discard', {
 timeout:90000,skip:process.env.RMG_TRIP_FEATURES_ENABLED!=='true'||process.env.RMG_INSTANT_REVIEWS_ENABLED!=='true',
},async()=>{
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 const user={id:reviewer,email:'reviewer@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
 const session={access_token:tokens[reviewer],refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user};
 const requests=[];
 let published,paused=true;
 try{
  await context.addInitScript(({origin,session})=>{
   if(location.origin===origin)localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
  },{origin,session});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
   const json=(value,status=200)=>route.fulfill({json:value,status,headers});
   if(url.origin===authOrigin){
    const savedGuides='/rest/v1/rpc/rmg_account_saved_guides_v1';
    if(['/auth/v1/user',savedGuides].includes(url.pathname)&&req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(url.pathname==='/auth/v1/user'&&req.method()==='GET')return json(user);
    if(url.pathname===savedGuides&&req.method()==='POST'){
     assert.equal(req.headers().authorization,'Bearer '+tokens[reviewer]);
     assert.deepEqual(req.postDataJSON(),{p_action:'list',p_guides:[]});
     return json({status:'listed',items:[]});
    }
    return route.abort();
   }
   if(url.origin===origin&&req.method()==='GET')return route.continue();
   if(url.origin!==origin||url.pathname!=='/api/launch')return route.abort();
   const input=req.postDataJSON();
   switch(input.operation){
    case 'review_write_availability':return json({available:true});
    case 'profile_details':return json({details:null});
    case 'claim_availability':return json({available:false});
    case 'claim_status':return json({status:'none'});
    case 'session':return json({authenticated:true,operator:false});
    case 'my_submissions':return json({offset:0,limit:50,items:[]});
    case 'own_review_for_guide':return json({review:published?{id:reviewId,status:'published'}:null});
    case 'public_reviews':return json({summary:{count:published?1:0,averageQuality:published?.quality??null},reviews:published?[published]:[]});
    case 'review_detail':return json({review:published});
    case 'submit_review':
    case 'submit_revision':
     assert.equal(req.headers().authorization,'Bearer '+tokens[reviewer]);
     requests.push(req.postData());
     if(paused)return json({error:'trip_features_unavailable'},503);
     published={id:reviewId,status:'published',quality:input.quality,intensity:null,body:null,published_at:'2026-01-01T00:00:00Z',
      relationship_disclosure:'none',would_book_again:null,trip_month:null,trip_responses:null,trip_features:input.tripFeatures??null};
     return json({id:reviewId,status:'published',...(input.operation==='submit_revision'?{revisionId:reportId}:{})});
    default:throw Error('Unexpected launch operation: '+input.operation);
   }
  });
  const page=await context.newPage();
  await page.goto(origin+'/guides/og-0002254?intent=review#write-review',{waitUntil:'domcontentloaded'});
  const form=page.locator('form').filter({has:page.getByRole('heading',{name:/^(Rate your trip|Edit your review)$/})});
  const send=form.getByRole('button',{name:/^Confirm and publish (review|changes)$/});
  const alert=form.getByRole('alert').filter({hasText:'Trip feature changes are temporarily unavailable'});
  const equipment=form.getByText(/^(?:Boat, electronics and fishing details|(?:Equipment|Fishing methods, gear), ports, prices and catch)$/);
  async function publish(operation='submit_review'){
   const response=page.waitForResponse(r=>r.url()===origin+'/api/launch'&&r.request().postDataJSON().operation===operation);
   await send.click();await response;
   if(paused)await alert.waitFor();
   return JSON.parse(requests.at(-1));
  }
  await form.getByRole('radio',{name:'4 stars'}).check();
  await form.getByText('Add details (optional)',{exact:true}).click();
  await equipment.click();
  await form.getByLabel('Did your group catch its limit?').selectOption('yes');
  const original=await publish();
  assert.equal(original.publish,true);assert.match(original.requestId,/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i);
  assert.deepEqual(original.tripFeatures,{limitReached:'yes'});
  assert.deepEqual(await publish(),original,'an immediate unchanged booking retry must be byte-equivalent');
  await page.reload({waitUntil:'domcontentloaded'});
  assert.deepEqual(await publish(),original,'a restored booking retry must send the same marked payload and UUID');
  assert.equal(requests[1],requests[0]);assert.equal(requests[2],requests[0]);
  const catchLimit=form.getByLabel('Did your group catch its limit?');
  if(!await catchLimit.isVisible()){
   if(!await equipment.isVisible())await form.getByText('Add details (optional)',{exact:true}).click();
   await equipment.click();
  }
  await catchLimit.selectOption('no');
  const changed=await publish();
  assert.notEqual(changed.requestId,original.requestId);
  assert.deepEqual({...changed,requestId:original.requestId},{...original,tripFeatures:{limitReached:'no'}});
  await form.getByRole('button',{name:'Discard saved trip feature changes'}).click();
  paused=false;
  const discarded=await publish();
  assert.notEqual(discarded.requestId,changed.requestId);
  const {tripFeatures,...withoutBooking}=changed;
  assert.deepEqual({...discarded,requestId:changed.requestId},withoutBooking);
  await page.getByText('Your review is published.',{exact:true}).waitFor();
  const edit=page.getByRole('button',{name:'Edit your review',exact:true});
  await edit.click();
  await equipment.click();
  await form.getByLabel('Did your group catch its limit?').selectOption('no');
  paused=true;
  const revision=await publish('submit_revision');
  assert.deepEqual(revision.tripFeatures,{limitReached:'no'});
  await page.reload({waitUntil:'domcontentloaded'});
  await edit.click();
  paused=false;
  assert.deepEqual(await publish('submit_revision'),revision,'a restored unchanged edit uses its original UUID when booking reopens');
  assert.equal(requests.at(-1),requests.at(-2),'the restored revision POST body is byte-identical');
  await page.getByText('Your changes have been published.',{exact:true}).waitFor();
 }finally{await closeFixtureBrowser(browser)}
});
