import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const origin=process.env.TEST_BASE_URL,issuer=process.env.TEST_API_URL;
const executablePath=process.env.BROWSER_EXECUTABLE;
for(const value of [origin,issuer])assert.match(value??'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.notEqual(origin,issuer);
assert.ok(executablePath);

const actor='10000000-0000-4000-8000-000000000001';
const reviewId='10000000-0000-4000-8000-000000000002';
const email='angler@example.invalid';
const expiration=Math.floor(Date.now()/1000)+3600;
const pack=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenFor=id=>`${pack({alg:'none'})}.${pack({sub:id,exp:expiration,role:'authenticated'})}.fixture`;
const token=tokenFor(actor);
const fixtureUser={id:actor,email,aud:'authenticated',role:'authenticated',email_confirmed_at:'2026-01-01T00:00:00Z',user_metadata:{},app_metadata:{}};
const successFragment=new URLSearchParams({access_token:token,refresh_token:'synthetic-refresh',token_type:'bearer',expires_in:'3600',expires_at:String(expiration)});
const washington='/washington/wa-021',oregon='/guides/og-0002254',held='/washington/wa-001';
const defaultOff=process.env.TEST_APP_FEATURES==='off';
const waClaimPath='/washington/wa-030';
const heldClaimPath='/washington/wa-002';
const waClaims=process.env.TEST_WA_CLAIMS;
const pendingClaimId='10000000-0000-4000-8000-000000000009';
const savedGuide={jurisdiction:'OR',sourceId:'OG.0002254'};
const publicOps=new Set(['review_write_availability','public_reviews','public_review_summaries','profile_details','claim_availability']);

test('angler auth preserves review, saved guide and Oregon claim routes', {timeout:120000},async()=>{
  const browser=await chromium.launch({executablePath,headless:true});
  const blocked=[],callbacks=[],emails=[],verifiedAccounts=[],operations=[];
  let ordinaryReview=null,waClaimStatus='none';
  async function open(viewport){
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    let cancel=false;
    const allowCors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin===issuer){
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:allowCors});
        if(url.pathname==='/auth/v1/authorize'&&req.method()==='GET'){
          assert.equal(url.searchParams.get('provider'),'google');
          const target=new URL(url.searchParams.get('redirect_to'));
          assert.equal(target.origin,origin);
          assert.equal(target.hash,'');
          callbacks.push(target.pathname+target.search);
          if(cancel) {
            target.searchParams.set('error','access_denied');
            target.searchParams.set('error_description','Fixture provider details');
          } else {
            target.hash=successFragment.toString();
          }
          return route.fulfill({status:302,headers:{location:target.href}});
        }
        if(url.pathname==='/auth/v1/user'&&req.method()==='GET'){
          assert.equal(req.headers().authorization,'Bearer '+token);
          verifiedAccounts.push(actor);
          return route.fulfill({json:fixtureUser,headers:allowCors});
        }
        if(url.pathname==='/auth/v1/otp'&&req.method()==='POST'){
          assert.equal(req.postDataJSON().email,email);
          emails.push(url.searchParams.get('redirect_to'));
          return route.fulfill({json:{},headers:allowCors});
        }
        if(url.pathname==='/rest/v1/rpc/rmg_account_saved_guides_v1'&&req.method()==='POST'){
          assert.equal(req.headers().authorization,'Bearer '+token);
          assert.deepEqual(req.postDataJSON(),{p_action:'list',p_guides:[]});
          return route.fulfill({json:{status:'listed',items:[savedGuide]},headers:allowCors});
        }
      } else if(url.origin===origin&&url.pathname==='/api/launch'){
        const input=req.postDataJSON();
        operations.push([input.operation,input.jurisdiction,input.sourceId]);
        if(!publicOps.has(input.operation))assert.equal(req.headers().authorization,'Bearer '+token);
        const wa=input.sourceId==='wa-021';
        switch(input.operation){
          case 'review_write_availability':return route.fulfill({json:{available:input.sourceId!=='wa-001'}});
          case 'public_reviews':return route.fulfill({json:{summary:{count:0,averageQuality:null},reviews:[]}});
          case 'public_review_summaries':return route.fulfill({json:{items:[]}});
          case 'profile_details':return route.fulfill({json:{details:null,attribution:'captain_declared'}});
          case 'claim_availability':return route.fulfill({json:{available:input.sourceId===savedGuide.sourceId||
            (waClaims==='on'&&input.jurisdiction==='WA'&&input.sourceId==='wa-030')}});
          case 'claim_status':return route.fulfill({json:{status:input.sourceId==='wa-030'?waClaimStatus:'none'}});
          case 'submit_claim':
            assert.equal(waClaims,'on');
            assert.deepEqual([input.jurisdiction,input.sourceId],['WA','wa-030']);
            waClaimStatus='pending';
            return route.fulfill({json:{id:pendingClaimId,status:'pending'}});
          case 'session':return route.fulfill({json:{authenticated:true,operator:false}});
          case 'own_review_for_guide':return route.fulfill({json:{review:wa?{id:reviewId,status:'pending'}:ordinaryReview}});
          case 'submit_review':
            assert.equal(input.jurisdiction,'OR');
            assert.equal(input.sourceId,savedGuide.sourceId);
            assert.equal(input.quality,4);
            assert.equal(input.body,'');
            assert.equal(input.firsthandAttested,true);
            assert.equal(input.relationship,'none');
            for(const key of ['wouldBookAgain','ratings','tripResponses'])assert.equal(Object.hasOwn(input,key),false);
            ordinaryReview={id:'10000000-0000-4000-8000-000000000005',status:'published'};
            return route.fulfill({json:ordinaryReview});
          case 'my_submissions':return route.fulfill({json:{items:[{
            id:reviewId,kind:'review',status:'pending',created_at:'2026-11-20T00:00:00Z',
            jurisdiction:'WA',source_id:'wa-021',review_id:null,
          }],offset:input.offset,limit:input.limit}});
        }
      } else if(url.origin===origin&&url.pathname==='/api/guide-offerings'){
        const input=req.postDataJSON();
        operations.push([input.operation,input.jurisdiction,input.sourceId]);
        if(input.operation==='public_profile')return route.fulfill({json:{profile:null}});
        assert.deepEqual([input.operation,input.jurisdiction,input.sourceId],['owner_get','WA','wa-030']);
        assert.equal(waClaimStatus,'approved');
        assert.equal(req.headers().authorization,'Bearer '+token);
        return route.fulfill({json:{draft:{revision:0,vessels:[],offerings:[]},proposal:null,publishedVersion:null}});
      } else if(url.origin===origin||url.protocol==='data:'||url.protocol==='blob:'){
        return route.continue();
      }
      blocked.push([req.method(),url.origin,url.pathname]);
      return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',error=>blocked.push(error.message));
    page.on('console',message=>{
      if(message.type()==='error'&&/duplicate key|same key/i.test(message.text()))blocked.push(message.text());
    });
    return {page,setCancel:value=>{cancel=value}};
  }
  try{
    const {page:phone}=await open({width:390,height:844});
    await phone.goto(origin+'/about');
    if(waClaims){
      const heldRoute=waClaims==='on'?heldClaimPath:waClaimPath;
      await phone.goto(origin+heldRoute+'?intent=claim#claim-profile');
      await phone.getByRole('heading',{level:1}).waitFor();
      if(waClaims==='off'){
        assert.equal(await phone.locator('#claim-profile').count(),0);
        assert.equal(operations.some(([op,state])=>op==='claim_availability'&&state==='WA'),false);
        assert.deepEqual(blocked,[]);
        return;
      }
      const unavailable=phone.locator('#claim-profile');
      await unavailable.getByText('Claims are unavailable for this profile.').waitFor();
      assert.equal(await unavailable.getByRole('button',{name:'Continue with Google'}).count(),0);
      assert.equal(await unavailable.getByLabel('Email').count(),0);
      await phone.goto(origin+waClaimPath);
      await phone.getByRole('link',{name:'Apply to claim this profile'}).click();
      const section=phone.locator('#claim-profile');
      await section.getByLabel('Email').fill(email);
      await section.getByRole('button',{name:'Email me a sign-in link'}).click();
      await section.getByText(/Check your email/).waitFor();
      assert.equal(emails[0],origin+waClaimPath+'?intent=claim');
      await phone.goto('about:blank');
      await phone.goto(emails[0]+'#'+successFragment);
      await section.getByLabel('Your name').waitFor();
      assert.equal(new URL(phone.url()).hash,'#claim-profile');
      assert.equal(await phone.locator('#my-trips').count(),0);
      if(!defaultOff){
        const {page:desktop,setCancel}=await open({width:1366,height:800});
        await desktop.goto(origin+waClaimPath+'?intent=claim');
        const claim=desktop.locator('#claim-profile');
        setCancel(true);
        await claim.getByRole('button',{name:'Continue with Google'}).click();
        await claim.getByText('Google sign-in was canceled. Try again or use email.').waitFor();
        assert.equal(await claim.getByLabel('Email').count(),1);
        setCancel(false);
        await claim.getByRole('button',{name:'Continue with Google'}).click();
        await claim.getByLabel('Your name').waitFor();
        assert.deepEqual(callbacks,[waClaimPath+'?intent=claim',waClaimPath+'?intent=claim']);
        assert.equal(new URL(desktop.url()).hash,'#claim-profile');
      }
      await section.getByLabel('Your name').fill('Synthetic applicant');
      await section.getByRole('textbox').last().fill('Synthetic ownership statement for the exact Washington fixture.');
      await section.getByRole('button',{name:/submit.*claim/i}).click();
      await section.getByText(/private application was submitted/).waitFor();
      assert.equal(await phone.locator('#my-trips').count(),0);
      waClaimStatus='approved';
      await section.getByRole('button',{name:'Check claim status'}).click();
      await phone.locator('#my-trips').getByRole('heading',{name:'My trips'}).waitFor();
      assert.equal(operations.filter(([op])=>op==='submit_claim').length,1);
      assert.deepEqual(blocked,[]);
      return;
    }
    const policies=phone.getByRole('navigation',{name:'Site policies'});
    await policies.getByRole('link',{name:'Privacy policy'}).click();
    await phone.getByRole('heading',{level:1,name:'Privacy policy'}).waitFor();
    await policies.getByRole('link',{name:'Terms of service'}).click();
    await phone.getByRole('heading',{level:1,name:'Terms of service'}).waitFor();
    if(defaultOff) {
      await phone.goto(origin+waClaimPath+'?intent=claim#claim-profile');
      await phone.getByRole('heading',{level:1}).waitFor();
      assert.equal(await phone.locator('#claim-profile').count(),0);
      assert.equal(operations.some(([op,state])=>op==='claim_availability'&&state==='WA'),false);
      await phone.goto(origin+oregon+'?intent=review#write-review');
      const review=phone.locator('#write-review');
      await review.getByLabel('Email').fill(email);
      assert.equal(await review.getByRole('button',{name:'Continue with Google'}).count(),0);
      await review.getByRole('button',{name:'Email me a sign-in link'}).click();
      await review.getByText(/Check your email/).waitFor();
      assert.equal(emails[0],origin+oregon+'?intent=review');
      await phone.goto('about:blank');
      await phone.goto(emails[0]+'#'+successFragment);
      await review.getByRole('radio',{name:'4 stars'}).check();
      await review.getByRole('button',{name:'Confirm and publish review'}).click();
      await review.getByText('Your review is published.').waitFor();
      await phone.goto(origin+'/saved');
      await phone.locator(`.saved-guide-row a[href="${oregon}"]`).waitFor();
      assert.deepEqual(callbacks,[]);
      assert.deepEqual(blocked,[]);
      return;
    }
    const findPath='/guides?q=Charles&state=Washington';
    await phone.goto(origin+washington+'?intent=review&returnTo='+encodeURIComponent(findPath)+'#write-review');
    const review=phone.locator('#write-review');
    await review.getByRole('button',{name:'Email me a sign-in link'}).waitFor();
    await review.getByRole('button',{name:'Continue with Google'}).click();
    await review.getByText('Your review is private and has not been published.').waitFor();
    assert.equal(callbacks[0],washington+'?intent=review');
    assert.equal(new URL(phone.url()).hash,'#write-review');
    assert.equal(new URL(phone.url()).searchParams.get('returnTo'),findPath);
    await phone.goto(origin+'/saved');
    await phone.locator(`.saved-guide-row a[href="${oregon}"]`).waitFor();

    const {page:claim,setCancel}=await open({width:1280,height:800});
    await claim.goto(origin+oregon+'?intent=claim#claim-profile');
    const claimSection=claim.locator('#claim-profile');
    setCancel(true);
    await claimSection.getByRole('button',{name:'Continue with Google'}).click();
    await claimSection.getByText('Google sign-in was canceled. Try again or use email.').waitFor();
    assert.equal(callbacks[1],oregon+'?intent=claim');
    assert.equal(new URL(claim.url()).hash,'#claim-profile');
    assert.equal(new URL(claim.url()).search,'?intent=claim');
    await claimSection.getByLabel('Email').fill(email);
    await claimSection.getByRole('button',{name:'Email me a sign-in link'}).click();
    await claimSection.getByText(/Check your email for your Rate Your Guide sign-in link/).waitFor();
    assert.equal(emails[0],origin+oregon+'?intent=claim');
    setCancel(false);
    await claimSection.getByRole('button',{name:'Continue with Google'}).click();
    await claimSection.getByLabel('Your name').waitFor();
    assert.equal(new URL(claim.url()).hash,'#claim-profile');

    const {page:desktop}=await open({width:1280,height:800});
    await desktop.goto(origin+'/saved?returnTo='+encodeURIComponent('//outside.invalid'));
    await desktop.getByRole('button',{name:'Continue with Google'}).click();
    await desktop.locator(`.saved-guide-row a[href="${oregon}"]`).waitFor();
    assert.equal(callbacks[3],'/saved');
    const savedUrl=new URL(desktop.url());
    assert.equal(savedUrl.origin+savedUrl.pathname,origin+'/saved');
    assert.equal(savedUrl.search+savedUrl.hash,'');

    const {page:oregonReview}=await open({width:390,height:844});
    await oregonReview.goto(origin+oregon+'#write-review');
    const oregonForm=oregonReview.locator('#write-review');
    await oregonForm.getByRole('button',{name:'Continue with Google'}).click();
    await oregonForm.getByRole('button',{name:'Confirm and publish review'}).waitFor();
    assert.equal(callbacks[4],oregon+'?intent=review');
    assert.equal(new URL(oregonReview.url()).hash,'#write-review');
    await oregonForm.getByRole('radio',{name:'4 stars'}).check();
    await oregonForm.getByRole('button',{name:'Confirm and publish review'}).click();
    await oregonForm.getByText('Your review is published.').waitFor();
    await oregonReview.goto(origin+'/saved');
    await oregonReview.locator(`.saved-guide-row a[href="${oregon}"]`).waitFor();

    const {page:admin}=await open({width:1280,height:800});
    await admin.goto(origin+'/admin');
    await admin.getByRole('button',{name:'Email me a sign-in link'}).waitFor();
    assert.equal(await admin.getByRole('button',{name:'Continue with Google'}).count(),0);
    await admin.goto(origin+held+'?intent=review#write-review');
    await admin.getByText('Reviews are unavailable for this guide right now.').waitFor();
    assert.equal(await admin.locator('#write-review').getByRole('button',{name:'Continue with Google'}).count(),0);
    assert.ok(verifiedAccounts.length>=3);
    assert.deepEqual(blocked,[]);
  }finally{await browser.close()}
});
