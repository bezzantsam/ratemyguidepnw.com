import * as ratingBreakdown from '../lib/backend-launch/rating-breakdown.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as featureModel from '../lib/trip-features/model.mjs';
import * as reviewSpecies from '../lib/guide-offerings/review-species.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function compile(path,imports={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};vm.runInNewContext(code,{exports,fetch:()=>{throw Error('unexpected network')},require:name=>imports[name]});return exports;
}
const model=compile('components/launch/submission-model.ts');
const trip=compile('components/launch/trip-responses.ts',{'../../lib/guide-offerings/review-species.mjs':reviewSpecies});
const {createLaunchClient}=compile('lib/launch-client.ts',{'./backend-launch/rating-breakdown.mjs':ratingBreakdown,'./trip-features/waters.mjs':waterCatalog,'./trip-features/model.mjs':featureModel,'@/components/launch/submission-model':model,'@/components/launch/trip-responses':trip});
const id='10000000-0000-4000-8000-000000000001';
const source={jurisdiction:'OR',sourceId:'OG.0002254'};
const draft={quality:4,intensity:3,wouldBookAgain:false,body:'A firsthand account of the trip and guide. '.repeat(3),firsthand:true,relationship:'none',tripMonth:null};
const response=(data,ok=true)=>({ok,json:async()=>data});
const errorCode=code=>error=>error?.code===code;

test('ordinary publication uses the database receipt and keeps claim and rollback states distinct',async()=>{
  let next={id,status:'published'};
  const requests=[];
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    requests.push(JSON.parse(init.body));
    return response(next);
  }});
  assert.equal((await client.submitReview(source,{...draft,body:'',wouldBookAgain:null,ratingVersion:1})).status,'published');
  assert.equal(requests[0].body,'');
  assert.equal(Object.hasOwn(requests[0],'wouldBookAgain'),false);
  next={id,status:'pending'};
  assert.equal((await client.submitReview(source,draft)).status,'pending');
  const claim={claimantName:'Fixture',businessName:'',evidence:'Fixture source for a private request.'};
  assert.equal((await client.submitClaim(source,claim)).status,'pending');
  next={id,status:'approved'};
  assert.equal((await client.submitRevision(id,draft)).status,'approved');
  await assert.rejects(client.submitClaim(source,claim),errorCode('service_unavailable'));
  await assert.rejects(client.submitReview(source,draft),errorCode('service_unavailable'));
  next={id,status:'published'};
  await assert.rejects(client.submitRevision(id,draft),errorCode('service_unavailable'));
});

test('instant writes require exact published receipts and preserve the replay request ID',async()=>{
  const wa={jurisdiction:'WA',sourceId:'wa-002'};
  const requestId='10000000-0000-4000-8000-000000000010';
  const revisionId='10000000-0000-4000-8000-000000000011';
  let next={id,status:'published'};
  const captured=[];
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    captured.push(JSON.parse(init.body));
    return response(next);
  }});
  const stars={...draft,body:'',wouldBookAgain:null,ratingVersion:1};
  assert.equal((await client.submitReview(wa,stars,requestId)).status,'published');
  assert.equal(captured[0].publish,true);
  assert.equal(captured[0].sourceId,wa.sourceId);
  assert.equal(captured[0].requestId,requestId);
  next={id,status:'pending'};
  await assert.rejects(client.submitReview(wa,stars,requestId),errorCode('service_unavailable'));
  next={id,status:'published',revisionId};
  const publishedEdit=await client.submitRevision(id,stars,requestId);
  assert.equal(publishedEdit.status,'approved');
  assert.equal(publishedEdit.id,revisionId);
  assert.equal(captured[2].requestId,requestId);
  for(const malformed of [{id:revisionId,status:'published',revisionId},{id,status:'published'},{id,status:'approved',revisionId}]){
    next=malformed;
    await assert.rejects(client.submitRevision(id,stars,requestId),errorCode('service_unavailable'));
  }
  next={id,status:'published'};
  assert.equal((await client.publishPendingReview(wa,id,requestId)).id,id);
  assert.deepEqual(captured.at(-1),{operation:'publish_pending_review',...wa,reviewId:id,requestId,firsthandAttested:true});
  next={id:revisionId,status:'published'};
  await assert.rejects(client.publishPendingReview(wa,id,requestId),errorCode('service_unavailable'));
});

test('disabled client fails before token access or network requests',async()=>{
  let calls=0;const client=createLaunchClient({getAccessToken:async()=>{calls++;return 'token'},fetcher:async()=>{calls++;return response({})}});
  await assert.rejects(client.session(),errorCode('service_unavailable'));
  assert.equal(calls,0);
});

test('rating-only submits and explicit revision clears retain rating, consent and auth',async()=>{
  const requests=[];
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    requests.push({payload:JSON.parse(init.body),auth:init.headers.Authorization});
    return response({id,status:'pending'});
  }});
  await client.submitReview(source,{...draft,body:undefined,ratingVersion:1});
  await client.submitReview({jurisdiction:'WA',sourceId:'wa-021'},{...draft,body:' \t\n ',ratingVersion:1});
  await client.submitRevision(id,{...draft,body:'',ratingVersion:1});
  for(const {payload,auth} of requests) {
    assert.equal(auth,'Bearer token');
    assert.equal(payload.body,payload.operation==='submit_revision'?null:'');
    assert.equal(payload.quality,4);
    assert.equal(payload.wouldBookAgain,false);
    assert.equal(payload.firsthandAttested,true);
    assert.equal(payload.relationship,'none');
  }
  assert.deepEqual(requests.map(({payload})=>payload.operation),['submit_review','submit_review','submit_revision']);
  for(const invalid of [{quality:0},{firsthand:false},{relationship:null},{wouldBookAgain:'no'}]) {
    await assert.rejects(client.submitReview(source,{...draft,body:'',ratingVersion:1,...invalid}),errorCode('invalid_input'));
  }
  assert.equal(requests.length,3);
  await client.submitRevision(id,{...draft,body:undefined,ratingVersion:1});
  assert.equal(Object.hasOwn(requests[3].payload,'body'),false);
  await client.submitRevision(id,{...draft,body:' \t\n ',ratingVersion:1});
  assert.equal(requests[4].payload.body,null);
});

test('rating-only public list, linked detail and edit read back without fabricated text',async()=>{
  const row={id,quality:4,intensity:null,would_book_again:false,body:null,relationship_disclosure:'none',
    published_at:'2026-11-17T00:00:00Z',trip_month:null,trip_responses:null};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async(_url,init)=>{
    return response(JSON.parse(init.body).operation==='public_reviews'?
      {summary:{count:1,averageQuality:4},reviews:[row]}:{review:row});
  }});
  assert.equal((await client.publicReviews(source)).reviews[0].body,'');
  assert.equal((await client.publicReview(source,id)).quality,4);
  assert.equal((await client.reviewDetail(source,id)).body,'');
});

test('submission sends explicit fields with a bearer token and retains a real pending ID',async()=>{
  let request;
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'test-token',fetcher:async(url,init)=>{request={url,init};return response({id,status:'pending'})}});
  const result=await client.submitReview(source,draft);
  assert.equal(result.id,id);assert.equal(result.status,'pending');
  assert.equal(request.url,'/api/launch');assert.equal(request.init.headers.Authorization,'Bearer test-token');
  assert.equal(request.init.cache,'no-store');assert.equal(request.init.redirect,'error');
  const body=JSON.parse(request.init.body);
  assert.equal(body.operation,'submit_review');assert.equal(body.sourceId,source.sourceId);assert.equal(body.jurisdiction,'OR');
  assert.equal(body.firsthandAttested,true);assert.equal(body.wouldBookAgain,false);assert.equal(body.relationship,'none');
  assert.equal(body.tripMonth,null);assert.equal('userId' in body,false);assert.equal('status' in body,false);
});

test('basic review transmits skipped intensity and rebooking as null, not invented values',async()=>{
  let payload;const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{payload=JSON.parse(init.body);return response({id,status:'pending'})}});
  await client.submitReview(source,{...draft,body:'Good trip.',intensity:null,wouldBookAgain:null});
  assert.equal(payload.intensity,null);assert.equal(payload.wouldBookAgain,null);assert.equal(payload.body,'Good trip.');
});

test('write readiness and own-review lookup distinguish unavailable, empty and persisted states',async()=>{
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response(value)});
  assert.equal(await create({available:true}).reviewWriteAvailability(source),true);
  assert.equal(await create({available:false}).reviewWriteAvailability(source),false);
  await assert.rejects(create({}).reviewWriteAvailability(source),errorCode('service_unavailable'));
  assert.equal(await create({review:null}).ownReviewForGuide(source),null);
  assert.equal((await create({review:{id,status:'published'}}).ownReviewForGuide(source)).id,id);
  await assert.rejects(create({review:{id,status:'approved'}}).ownReviewForGuide(source),errorCode('service_unavailable'));
});

test('optional trip month reaches the agreed endpoint without an invented day',async()=>{
  let payload;const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{payload=JSON.parse(init.body);return response({id,status:'pending'})}});
  await client.submitReview(source,{...draft,tripMonth:'2026-11'});assert.equal(payload.tripMonth,'2026-11');
  await assert.rejects(client.submitReview(source,{...draft,tripMonth:'0000-11'}),errorCode('invalid_input'));
});

test('versioned trip answers reach the draft endpoint without changing false or not applicable',async()=>{
  let payload;const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{payload=JSON.parse(init.body);return response({id,status:'pending'})}});
  const tripResponses={version:1,answers:{dog_present:{state:'answered',value:false},children_present:{state:'not_applicable'}}};
  await client.submitReview(source,{...draft,tripResponses});
  assert.deepEqual(payload.tripResponses,tripResponses);
});

test('malformed success, unknown errors and wrong-owner status fail closed',async()=>{
  const create=data=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response(data)});
  await assert.rejects(create({status:'pending'}).submitReview(source,draft),errorCode('service_unavailable'));
  await assert.rejects(create({id:'20000000-0000-4000-8000-000000000002',status:'pending'}).ownStatus('review',id),errorCode('service_unavailable'));
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({error:'raw database error'},false)});
  await assert.rejects(client.session(),errorCode('service_unavailable'));
  const limited=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({error:'rate_limited'},false)});
  await assert.rejects(limited.session(),errorCode('rate_limited'));
});

test('own status preserves only states valid for that submission type',async()=>{
  for(const [kind,status] of [['review','removed'],['review','published'],['claim','denied'],['claim','approved']]) {
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({id,status})});
    const result=await client.ownStatus(kind,id);assert.equal(result.status,status);
  }
  const wrong=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({id,status:'approved'})});
  await assert.rejects(wrong.ownStatus('review',id),errorCode('service_unavailable'));
});

test('own submission discovery accepts only valid actor-scoped receipts and preserves source identity',async()=>{
  const row={id,kind:'review',status:'published',created_at:'2026-11-17T00:00:00Z',jurisdiction:'OR',source_id:'OG.0002254',review_id:null};
  const create=items=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({items,offset:0,limit:50})});
  const [item]=await create([row]).mySubmissions();
  assert.equal(item.status,'published');assert.equal(item.sourceId,'OG.0002254');
  assert.equal(item.identities[0].sourceId,'OG.0002254');
  const [cross]=await create([{...row,identities:[{jurisdiction:'OR',source_id:'OG.0002254'},{jurisdiction:'WA',source_id:'wa-123'}]}]).mySubmissions();
  assert.equal(cross.identities[1].sourceId,'wa-123');
  await assert.rejects(create([{...row,identities:[{jurisdiction:'OR',source_id:'OG.0002254'},{jurisdiction:'OR',source_id:'OG.0002254'}]}]).mySubmissions(),errorCode('service_unavailable'));
  await assert.rejects(create([{...row,identities:[{jurisdiction:'OR',source_id:'OG.0002254'},{jurisdiction:'OR',source_id:'OG.0000047'}]}]).mySubmissions(),errorCode('service_unavailable'));
  await assert.rejects(create([{...row,identities:[{jurisdiction:'WA',source_id:'wa-123'}]}]).mySubmissions(),errorCode('service_unavailable'));
  await assert.rejects(create([{...row,status:'approved'}]).mySubmissions(),errorCode('service_unavailable'));
  await assert.rejects(create([{...row,jurisdiction:null}]).mySubmissions(),errorCode('service_unavailable'));
});

test('review revisions send explicit user answers and require a persisted pending receipt',async()=>{
  let payload;const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{payload=JSON.parse(init.body);return response({id,status:'pending'})}});
  assert.equal((await client.submitRevision(id,draft)).status,'pending');
  assert.equal(payload.operation,'submit_revision');assert.equal(payload.reviewId,id);assert.equal(payload.wouldBookAgain,false);
  assert.equal('sourceId' in payload,false);
});

test('review edit loads only the requested public review and retains supported optional answers',async()=>{
  const review={id,quality:4,intensity:3,would_book_again:false,body:draft.body,relationship_disclosure:'none',published_at:'2026-11-17T00:00:00Z',trip_month:'2026-07-01',trip_responses:{version:1,answers:{dog_present:{state:'answered',value:false}}}};
  const create=r=>createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({review:r})});
  const initial=await create(review).reviewDetail(source,id);
  assert.equal(initial.firsthand,false);assert.equal(initial.tripResponses.answers.dog_present.value,false);assert.equal(initial.tripMonth,'2026-07');
  await assert.rejects(create({...review,id:'20000000-0000-4000-8000-000000000002'}).reviewDetail(source,id),errorCode('service_unavailable'));
  await assert.rejects(create({...review,trip_responses:{version:4,answers:{}}}).reviewDetail(source,id),errorCode('service_unavailable'));
});

test('a shared review must match its requested ID and be a published dated result',async()=>{
  const review={id,quality:4,body:'A published review.',published_at:'2026-11-17T00:00:00Z',trip_responses:null};
  const create=r=>createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({review:r})});
  assert.equal((await create(review).publicReview(source,id)).id,id);
  await assert.rejects(create({...review,status:'pending'}).publicReview(source,id),errorCode('service_unavailable'));
  await assert.rejects(create({...review,id:'20000000-0000-4000-8000-000000000002'}).publicReview(source,id),errorCode('service_unavailable'));
});

test('owner declaration readback is attributed and save requires a real receipt',async()=>{
  let payload;const details={boat:'Drift boat',gear:'',yearsExperience:0,expertise:'',species:''};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{payload=JSON.parse(init.body);return payload.operation==='profile_details'?response({details:{boat:'Drift boat',gear:null,years_experience:0,expertise:null,targeted_species:null},attribution:'captain_declared'}):response({status:'saved'})}});
  assert.equal((await client.profileDetails(source)).yearsExperience,0);
  await client.editDetails(source,details);assert.equal(payload.operation,'edit_details');assert.equal(payload.yearsExperience,0);
  const bad=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({status:'unknown'})});
  await assert.rejects(bad.editDetails(source,details),errorCode('service_unavailable'));
});

test('claim and owner fields enforce the retained database limits before sending',async()=>{
  let calls=0;const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>{calls++;return response({id,status:'pending'})}});
  await assert.rejects(client.submitClaim(source,{claimantName:'A Guide',businessName:'',evidence:'x'.repeat(1201)}),errorCode('invalid_input'));
  const base={boat:'',gear:'',yearsExperience:null,expertise:'',species:''};
  for(const changes of [{boat:'x'.repeat(251)},{gear:'x'.repeat(501)},{expertise:'x'.repeat(501)},{species:'x'.repeat(351)},{yearsExperience:81}])await assert.rejects(client.editDetails(source,{...base,...changes}),errorCode('invalid_input'));
  assert.equal(calls,0);
  await client.submitClaim(source,{claimantName:'A Guide',businessName:'',evidence:'x'.repeat(1200)});assert.equal(calls,1);
});

test('operator queue requires authorization and does not approve a revision without guide identity',async()=>{
  let tokenRequested=false;
  const row={id,review_id:id,body:'An edited trip report.',quality:4,relationship_disclosure:'none',trip_responses:null,created_at:'2026-11-17T00:00:00Z'};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>{tokenRequested=true;return 'token'},fetcher:async()=>response({items:[row],offset:0,limit:50})});
  const [item]=await client.operatorQueue('revision');
  assert.equal(tokenRequested,true);assert.equal(item.reviewId,id);assert.equal(item.canApprove,false);
});

test('moderator guide links are limited to bare Washington profiles',async()=>{
  const row={id,review_id:id,guide_name:'Fixture guide',reason:'other',review_status:'published',
    public_review_body:'Fixture review',created_at:'2026-11-17T00:00:00Z'};
  for(const path of ['/washington/wa-021','//untrusted.example','/washington/wa-021?intent=review','/washington/wa-021\n']){
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',
      fetcher:async()=>response({items:[{...row,guide_profile_path:path}],offset:0,limit:50})});
    const [item]=await client.operatorQueue('report');
    assert.equal(item.guideProfilePath,path==='/washington/wa-021'?path:undefined);
    assert.equal(item.guideName,'Fixture guide');
  }
});

test('moderators see review and revision trip values and cannot approve missing values',async()=>{
  const row={id,guide_name:'Fixture guide',is_own_submission:false,body:'A firsthand trip.',quality:4,intensity:3,would_book_again:false,trip_month:'2026-07-01',relationship_disclosure:'none',trip_responses:null,firsthand_attested:true,created_at:'2026-11-17T00:00:00Z'};
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({items:[value],offset:0,limit:50})});
  const review=(await create(row).operatorQueue('review'))[0];
  assert.equal(review.ownSubmission,false);
  for(const flag of [true,undefined,'false']){
    const [item]=await create({...row,is_own_submission:flag}).operatorQueue('review');
    assert.equal(item.ownSubmission,flag===true?true:null);
    assert.equal(item.canApprove,false);
  }
  assert.equal(review.canApprove,true);assert.match(review.description,/Trip month: 2026-07/);assert.match(review.description,/Trip intensity: 3 \/ 5/);assert.match(review.description,/Would book again: No/);
  const skipped=(await create({...row,intensity:null,would_book_again:null,trip_month:null}).operatorQueue('review'))[0];
  assert.match(skipped.description,/Trip intensity: Not answered/);assert.match(skipped.description,/Would book again: Not answered/);assert.match(skipped.description,/Trip month: Not supplied/);
  for(const key of ['intensity','would_book_again','trip_month','trip_responses']){const incomplete={...row};delete incomplete[key];const item=(await create(incomplete).operatorQueue('review'))[0];assert.equal(item.canApprove,false,`missing ${key} must disable approval`)}
  const ratingOnly=(await create({...row,body:null}).operatorQueue('review'))[0];
  assert.equal(ratingOnly.canApprove,true);
  assert.match(ratingOnly.description,/No write-up provided/);
  const revision={...row,review_id:id,trip_month_specified:false};
  const clearing=(await create({...revision,body:null}).operatorQueue('revision'))[0];
  assert.equal(clearing.canApprove,true);
  assert.match(clearing.description,/No write-up provided/);
  assert.match((await create(revision).operatorQueue('revision'))[0].description,/Trip month: Unchanged/);
  assert.match((await create({...revision,trip_month_specified:true,trip_month:null}).operatorQueue('revision'))[0].description,/Trip month: Cleared/);
});

test('moderator actions reject generic or mismatched receipts rather than inventing an outcome',async()=>{
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response(value)});
  await assert.rejects(create({status:'decided'}).operatorDecide('review',id,true,'Manual evidence has been reviewed.'),errorCode('service_unavailable'));
  await assert.rejects(create({id,status:'rejected'}).operatorDecide('review',id,true,'Manual evidence has been reviewed.'),errorCode('service_unavailable'));
  assert.equal((await create({id,status:'published'}).operatorDecide('review',id,true,'Manual evidence has been reviewed.')).status,'published');
});

test('reports require a persisted receipt, retain prior-report status and never accept an invalid reason',async()=>{
  let calls=0,payload;const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{calls++;payload=JSON.parse(init.body);return response(value)}});
  const client=create({id,status:'submitted',existing:true});
  assert.equal((await client.reportReview(source,id,'other')).existing,true);assert.equal(payload.operation,'report_review');assert.equal(payload.reviewId,id);
  await assert.rejects(client.reportReview(source,id,'invented'),errorCode('invalid_input'));assert.equal(calls,1);
  for(const value of [{id,status:'submitted'},{id,status:'pending',existing:false},{id:'bad',status:'submitted',existing:false}])await assert.rejects(create(value).reportReview(source,id,'other'),errorCode('service_unavailable'));
  assert.equal((await create({id,status:'resolved',review_id:id,review_status:'published'}).resolveReport(id,'Checked the flagged review.')).status,'resolved');
  await assert.rejects(create({id,status:'submitted'}).resolveReport(id,'Checked the flagged review.'),errorCode('service_unavailable'));
});

test('flag decisions send a private note and explicit keep/remove action and verify the actual review state',async()=>{
  const reviewId='20000000-0000-4000-8000-000000000002';
  const note='Checked the flag against the published firsthand review.';
  let payload,calls=0;
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    calls++;payload=JSON.parse(init.body);return response(value);
  }});
  const kept=await create({id,status:'resolved',review_id:reviewId,review_status:'published'}).resolveReport(id,note);
  assert.equal(kept.reviewId,reviewId);assert.equal(kept.reviewStatus,'published');
  assert.equal(payload.operation,'resolve_report');assert.equal(payload.action,'keep');assert.equal(payload.reason,note);
  const removed=await create({id,status:'resolved',review_id:reviewId,review_status:'removed'}).resolveReport(id,note,'remove');
  assert.equal(removed.reviewStatus,'removed');assert.equal(payload.action,'remove');
  assert.equal((await create({id,status:'resolved',review_id:reviewId,review_status:'removed'}).resolveReport(id,note,'keep')).reviewStatus,'removed','keep must not imply republication of a removed review');
  for(const value of [
    {id,status:'resolved'},
    {id,status:'resolved',review_id:'bad',review_status:'published'},
    {id:reviewId,status:'resolved',review_id:reviewId,review_status:'published'},
    {id,status:'submitted',review_id:reviewId,review_status:'published'},
    {id,status:'resolved',review_id:reviewId,review_status:'approved'},
  ])await assert.rejects(create(value).resolveReport(id,note),errorCode('service_unavailable'));
  await assert.rejects(create({id,status:'resolved',review_id:reviewId,review_status:'published'}).resolveReport(id,note,'remove'),errorCode('service_unavailable'));
  assert.equal((await create({id,status:'resolved',review_id:reviewId,review_status:'published'}).resolveReport(id,'','keep')).reviewStatus,'published','dismissal may omit a note; removal may not');
  const before=calls;
  for(const [reason,action] of [['','remove'],['x'.repeat(501),'remove'],[note,'approve']])await assert.rejects(create({}).resolveReport(id,reason,action),errorCode('invalid_input'));
  assert.equal(calls,before,'invalid decisions must not reach the endpoint');
  const unauthenticated=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>{throw Error('unauthenticated network call')}});
  await assert.rejects(unauthenticated.resolveReport(id,note,'remove'),errorCode('sign_in_required'));
  const ordinary=createLaunchClient({enabled:true,getAccessToken:async()=> 'ordinary-token',fetcher:async()=>({ok:false,status:403,json:async()=>({error:'forbidden'})})});
  await assert.rejects(ordinary.resolveReport(id,note,'remove'),errorCode('forbidden'));
});

test('report queue never exposes hidden review text and duplicate requires a confirmed 409',async()=>{
  const row={id,review_id:id,reason:'other',review_status:'removed',public_review_body:null,guide_name:'Guide',created_at:'2026-11-17T00:00:00Z'};
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>response({items:[value],offset:0,limit:50})});
  assert.match((await create(row).operatorQueue('report'))[0].description,/not public/);
  await assert.rejects(create({...row,public_review_body:'private draft'}).operatorQueue('report'),errorCode('service_unavailable'));
  for(const [status,expected] of [[409,'duplicate_review'],[503,'service_unavailable']]){
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async()=>({ok:false,status,json:async()=>({error:'duplicate_review'})})});
    await assert.rejects(client.submitReview(source,draft),errorCode(expected));
  }
});

test('public results distinguish a valid empty set from an error and never attach auth',async()=>{
  let authRequested=false,headers;
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>{authRequested=true;return 'token'},fetcher:async(_url,init)=>{headers=init.headers;return response({summary:{count:0,averageQuality:null},reviews:[]})}});
  const result=await client.publicReviews(source);
  assert.equal(result.count,0);assert.equal(result.averageQuality,null);assert.equal(result.reviews.length,0);
  assert.equal(authRequested,false);assert.equal(headers.Authorization,undefined);
  const missing=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({error:'not_found'},false)});
  await assert.rejects(missing.publicReviews(source),errorCode('not_found'));
  const invalid=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({summary:{count:1,averageQuality:5},reviews:[{id,quality:5,body:'a review',published_at:null}]})});
  await assert.rejects(invalid.publicReviews(source),errorCode('service_unavailable'));
});

test('public results retain the full aggregate and only accept a published dated record',async()=>{
  const review={id,quality:5,body:'A published account of a trip.',published_at:'2026-11-17T00:00:00Z'};
  const create=value=>createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response(value)});
  const good=await create({summary:{count:5,averageQuality:4.2},reviews:[review]}).publicReviews(source);
  assert.equal(good.count,5);assert.equal(good.averageQuality,4.2);assert.equal(good.reviews[0].id,id);
  for(const bad of [{...review,status:'pending'},{...review,published_at:'not-a-date'}]) {
    await assert.rejects(create({summary:{count:1,averageQuality:5},reviews:[bad]}).publicReviews(source),errorCode('service_unavailable'));
  }
});

test('booking feedback uses the full answered count and omits missing or invalid summaries',async()=>{
  const read=async(percent,responses)=>{
    const client=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({
      summary:{count:10,averageQuality:4.2,wouldBookAgainPercent:percent,wouldBookAgainResponses:responses},reviews:[]
    })});
    return (await client.publicReviews(source)).bookAgain;
  };
  for(const [percent,responses] of [[0,1],[66.67,3],[100,10]]){
    const summary=await read(percent,responses);
    assert.equal(summary.percent,percent);
    assert.equal(summary.responses,responses);
  }
  for(const [percent,responses] of [[undefined,undefined],[null,0],[0,0],[100,11],[100,1.5],['100',1],[-1,1],[101,1]]){
    assert.equal(await read(percent,responses),undefined);
  }
});

test('public review details retain explicit negatives and not applicable responses',async()=>{
  const review={id,quality:5,body:'A published account.',published_at:'2026-11-17T00:00:00Z',trip_responses:{version:1,answers:{dog_present:{state:'answered',value:false},children_present:{state:'not_applicable'}}}};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({summary:{count:1,averageQuality:5},reviews:[review]})});
  const [result]=(await client.publicReviews(source)).reviews;
  assert.ok(result.tripDetails.some(line=>line.includes('Was a dog present? No')));
  assert.ok(result.tripDetails.some(line=>line.includes('Were children on the trip? Not applicable')));
});


test('v1 ratings serialize sparse new and revision fields including false and intentional clears',async()=>{
  let payload;
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    payload=JSON.parse(init.body);return response({id,status:'pending'});
  }});
  await client.submitReview(source,{...draft,ratingVersion:1,ratings:{effort:5,value:2}});
  assert.equal(payload.ratingVersion,1);assert.equal(payload.wouldBookAgain,false);
  assert.deepEqual(payload.ratings,{effort:5,value:2});
  await client.submitReview(source,{...draft,ratingVersion:1,wouldBookAgain:null,body:undefined,intensity:null});
  assert.equal(payload.ratingVersion,1);
  assert.equal(Object.hasOwn(payload,'wouldBookAgain'),false);
  assert.equal(payload.quality,draft.quality);
  assert.equal(payload.firsthandAttested,true);
  assert.equal(payload.relationship,'none');
  await assert.rejects(client.submitReview(source,{...draft,ratingVersion:1,ratings:{safety:null}}),errorCode('invalid_input'));
  await client.submitRevision(id,{...draft,ratingVersion:1,wouldBookAgain:null,ratings:{value:null,safety:4}});
  assert.equal(Object.hasOwn(payload,'wouldBookAgain'),false);
  assert.deepEqual(payload.ratings,{value:null,safety:4});
});

test('readback binds typed legacy dimensions and explicit No to the published review and edit draft',async()=>{
  const review={id,quality:4,intensity:null,would_book_again:false,communication:3,value_rating:5,safety:null,
    body:draft.body,relationship_disclosure:'none',published_at:'2026-11-17T00:00:00Z',trip_month:null,trip_responses:null};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async()=>response({review})});
  const published=await client.publicReview(source,id);
  const edit=await client.reviewDetail(source,id);
  assert.equal(published.wouldBookAgain,false);
  assert.deepEqual(JSON.parse(JSON.stringify(published.ratings)),{communication:3,value:5});
  assert.deepEqual(JSON.parse(JSON.stringify(edit.ratings)),{communication:3,value:5});
  review.would_book_again=null;
  assert.equal((await client.publicReview(source,id)).wouldBookAgain,undefined);
  assert.equal((await client.reviewDetail(source,id)).wouldBookAgain,null);
  review.communication=0;
  await assert.rejects(client.reviewDetail(source,id),errorCode('service_unavailable'));
});

test('Washington claim approval needs exact listing, verified ownership and an independent moderator',async()=>{
  const fixture={id,guide_name:'Synthetic guide',source_id:'wa-144',jurisdiction:'WA',
    guide_profile_path:'/washington/wa-144',claimant_name:'Fixture claimant',
    public_evidence:'Synthetic evidence statement for moderation.',created_at:'2026-11-19T00:00:00Z',
    is_own_submission:false,ownership_verified:true};
  const queue=async fields=>{
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'fixture-moderator',
      fetcher:async()=>response({items:[{...fixture,...fields}],offset:0,limit:50})});
    return (await client.operatorQueue('claim'))[0];
  };
  const match=await queue({});
  assert.equal(match.guideProfilePath,'/washington/wa-144');
  assert.match(match.description,/Washington listing: wa-144/);
  assert.equal(match.canApprove,true);
  for(const is_own_submission of [true,null,undefined,'false']){
    assert.equal((await queue({is_own_submission})).canApprove,false);
  }
  for(const ownership_verified of [false,null,undefined,'true']){
    const unproved=await queue({ownership_verified});
    assert.equal(unproved.canApprove,false);
    assert.equal(unproved.guideProfilePath,'/washington/wa-144');
    assert.match(unproved.description,/Ownership proof has not been verified/);
  }
  for(const fields of [{guide_profile_path:'/washington/wa-145'},{jurisdiction:undefined}]){
    const unbound=await queue(fields);
    assert.equal(unbound.canApprove,false);
    assert.equal(unbound.guideProfilePath,undefined);
  }
  const oregon=await queue({jurisdiction:'OR',source_id:'OG.0002254',guide_profile_path:undefined,is_own_submission:undefined,ownership_verified:undefined});
  assert.match(oregon.description,/Oregon listing: OG.0002254/);
  assert.equal(oregon.canApprove,true);
});

test('operator queue shows exact optional rating labels for reviews and effective revisions',async()=>{
  const row={id,review_id:id,guide_name:'Synthetic guide',guide_profile_path:'/washington/wa-144',
    body:'Synthetic firsthand trip.',quality:4,intensity:null,would_book_again:false,
    trip_month:null,trip_month_specified:false,relationship_disclosure:'none',trip_responses:null,
    firsthand_attested:true,is_own_submission:false,created_at:'2026-11-19T00:00:00Z'};
  const queue=async(kind,fields)=>{
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'fixture-token',
      fetcher:async()=>response({items:[{...row,...fields}],offset:0,limit:50})});
    return (await client.operatorQueue(kind))[0];
  };
  const full={communication:1,professionalism:2,safety:3,equipment:4,knowledge:5,effort:4,value_rating:2};
  const expected=['Communication: 1 / 5','Professionalism: 2 / 5','Safety: 3 / 5',
    'Equipment: 4 / 5','Knowledge: 5 / 5','Effort: 4 / 5','Value: 2 / 5'];
  for(const kind of ['review','revision']){
    const complete=await queue(kind,full);
    for(const line of expected)assert.ok(complete.description.includes(line),line);
    assert.equal(complete.guideProfilePath,'/washington/wa-144');
    assert.equal(complete.canApprove,true);
    const sparse=await queue(kind,{safety:5,communication:null});
    assert.match(sparse.description,/Safety: 5 \/ 5/);
    assert.doesNotMatch(sparse.description,/Communication:|Value:|Individual ratings unavailable/);
    assert.equal(sparse.canApprove,true);
    const legacy=await queue(kind,{});
    assert.doesNotMatch(legacy.description,/Communication:|Safety:|Individual ratings unavailable/);
    assert.equal(legacy.canApprove,true);
    const malformed=await queue(kind,{communication:0,safety:'5',value_rating:5});
    assert.match(malformed.description,/Individual ratings unavailable/);
    assert.doesNotMatch(malformed.description,/Communication:|Safety:|Value:/);
    assert.equal(malformed.canApprove,false);
  }
});

test('published list and canonical detail split in survey answers without changing summary or legacy details',async()=>{
  const review={id,quality:4,body:draft.body,published_at:'2026-11-17T00:00:00Z',trip_responses:{version:1,
    answers:{fishiness:{state:'answered',value:2},fish_landed:{state:'answered',value:0},effort:{state:'answered',value:3}}}};
  const client=createLaunchClient({enabled:true,getAccessToken:async()=>null,fetcher:async(_url,init)=>{
    return response(JSON.parse(init.body).operation==='public_reviews'?
      {summary:{count:1,averageQuality:4},reviews:[review]}:{review});
  }});
  const list=await client.publicReviews(source);
  const detail=await client.publicReview(source,id);
  assert.equal(list.averageQuality,4);
  assert.equal(detail.quality,4);
  assert.deepEqual(JSON.parse(JSON.stringify(list.reviews[0].tripHighlights)),[
    {key:'fishiness',label:'Finding fish',answer:'2 / 5'},
    {key:'fish_landed',label:'Fish landed by the group',answer:'0'},
  ]);
  assert.deepEqual(list.reviews[0].tripHighlights,detail.tripHighlights);
  assert.deepEqual(Array.from(detail.tripDetails),['How would you rate the guide’s effort? 3 / 5']);
});

test('review and revision queues distinguish trip assessments, zero catch and unanswered detail',async()=>{
  const base={id,review_id:id,guide_name:'Synthetic guide',guide_profile_path:'/washington/wa-144',
    is_own_submission:false,body:'Synthetic firsthand trip.',quality:4,intensity:null,would_book_again:false,
    trip_month:null,trip_month_specified:false,relationship_disclosure:'none',firsthand_attested:true,
    created_at:'2026-11-19T00:00:00Z'};
  const answered=value=>({state:'answered',value});
  const details={version:1,answers:{
    kindness:answered(4),organization:answered(3),fishiness:answered(5),fish_landed:answered(0),
  }};
  async function item(kind,values){
    const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'fixture-token',
      fetcher:async()=>response({items:[{...base,...values}],offset:0,limit:50})});
    return (await client.operatorQueue(kind))[0];
  }

  for(const kind of ['review','revision']){
    const answeredRow=await item(kind,{trip_responses:details});
    assert.equal(answeredRow.guideProfilePath,'/washington/wa-144');
    const lines=answeredRow.description.split('\n');
    assert.deepEqual(lines.filter(line=>/^(Kindness|Organization|Finding fish|Fish landed by the group):/.test(line)),[
      'Kindness: 4 / 5',
      'Organization: 3 / 5',
      'Finding fish: 5 / 5',
      'Fish landed by the group: 0',
    ]);
    assert.equal(answeredRow.canApprove,true);
    const positive=await item(kind,{trip_responses:{version:1,answers:{fish_landed:answered(7)}}});
    assert.ok(positive.description.split('\n').includes('Fish landed by the group: 7'));

    const legacy=await item(kind,{trip_responses:null});
    assert.doesNotMatch(legacy.description,/Kindness|Organi[sz]|Finding fish|Fish landed/i);
    assert.equal(legacy.canApprove,true);
    const unanswered=await item(kind,{trip_responses:{version:1,answers:{
      fish_landed:{state:'not_applicable'},teaching_requested:{state:'not_applicable'},
    }}});
    assert.deepEqual(unanswered.description.split('\n').filter(line=>line.startsWith('Fish landed')),[
      'Fish landed by the group: Unanswered',
    ]);
    assert.ok(unanswered.description.split('\n').includes('Did you ask for instruction? Not applicable'));
    assert.equal(unanswered.canApprove,true);

    const invalid=await item(kind,{trip_responses:{version:1,answers:{fish_landed:answered(-1)}}});
    assert.match(invalid.description,/Trip details unavailable/);
    assert.doesNotMatch(invalid.description,/land[^\n]*-1/i);
    assert.equal(invalid.canApprove,false);
    const own=await item(kind,{trip_responses:details,is_own_submission:true});
    assert.equal(own.canApprove,false);
    const unknownOwnership=await item(kind,{trip_responses:details,is_own_submission:undefined});
    assert.equal(unknownOwnership.canApprove,false);
  }
});

test('v2 trip details survive anonymous list, linked review and edit transport',async()=>{
  const answered=value=>({state:'answered',value});
  const tripResponses={version:2,answers:{target_species:answered(['Lingcod','Rockfish']),boat_heat:answered(false),
    forward_sonar:answered('used'),forward_sonar_skill:answered(3),forward_sonar_explanation:{state:'not_applicable'}}};
  const review={id,quality:4,intensity:null,would_book_again:false,body:draft.body,relationship_disclosure:'none',
    published_at:'2026-11-17T00:00:00Z',trip_month:null,trip_responses:tripResponses};
  let submitted;
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'token',fetcher:async(_url,init)=>{
    const payload=JSON.parse(init.body);
    if(payload.operation==='submit_revision'){submitted=payload;return response({id,status:'approved'})}
    assert.equal(init.headers.Authorization,undefined);
    return response(payload.operation==='public_reviews'?{summary:{count:1,averageQuality:4},reviews:[review]}:{review});
  }});
  const detail=await client.publicReview(source,id),list=await client.publicReviews(source);
  assert.deepEqual(Array.from(detail.tripDetails),Array.from(list.reviews[0].tripDetails));
  assert.equal(detail.tripDetails.length,5);assert.match(detail.tripDetails[0],/Lingcod, Rockfish/);
  const initial=await client.reviewDetail(source,id);await client.submitRevision(id,{...initial,firsthand:true});
  assert.deepEqual(submitted.tripResponses,tripResponses);
});

test('angler features reach anonymous list, direct detail and author patch on both states',async()=>{
 const {anglerEquipmentFeatures:anglerFeatures}=await import('./angler-trip-features-fixture.mjs');
 const revision='20000000-0000-4000-8000-000000000002';
 const key=()=>globalThis.crypto.randomUUID();
 for(const guide of [source,{jurisdiction:'WA',sourceId:'wa-123'}]){
  const row={id,quality:4,intensity:null,would_book_again:null,body:null,relationship_disclosure:'none',
    published_at:'2026-11-20T20:00:00Z',trip_month:null,trip_responses:null,trip_features:anglerFeatures};
  const writes=[];
  const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'test-token',fetcher:async(_url,init)=>{
   const input=JSON.parse(init.body);
   if(input.operation.startsWith('submit_')){
    writes.push(input);return response({id,status:'published',...(input.operation==='submit_revision'?{revisionId:revision}:{})});
   }
   assert.equal(init.headers.Authorization,undefined);
   return response(input.operation==='public_reviews'?{summary:{count:1,averageQuality:4},reviews:[row]}:{review:row});
  }});
  await client.submitReview(guide,{...draft,tripFeatures:anglerFeatures},key());
  assert.deepEqual(writes[0].tripFeatures,anglerFeatures);
  const list=await client.publicReviews(guide),link=await client.publicReview(guide,id),edit=await client.reviewDetail(guide,id);
  for(const value of [list.reviews[0],link,edit])assert.deepEqual(value.tripFeatures,anglerFeatures);
  const unchanged={...draft,ratingVersion:1,wouldBookAgain:null};
  await client.submitRevision(id,unchanged,key());
  await client.submitRevision(id,{...unchanged,tripFeatures:null},key());
  const updated={...anglerFeatures,limitReached:'no',price:{cents:0,basis:'per_boat'}};
  await client.submitRevision(id,{...unchanged,tripFeatures:updated},key());
  assert.equal(Object.hasOwn(writes[1],'tripFeatures'),false);
  assert.equal(writes[2].tripFeatures,null);
  assert.deepEqual(writes[3].tripFeatures,updated);
  const invalid={...anglerFeatures,contact:'not a feature'};
  row.trip_features=invalid;
  assert.equal((await client.publicReview(guide,id)).tripFeatures,undefined);
  await assert.rejects(client.reviewDetail(guide,id),errorCode('service_unavailable'));
  await assert.rejects(client.submitReview(guide,{...draft,tripFeatures:invalid},key()),errorCode('invalid_input'));
  await assert.rejects(client.submitReview(guide,{...draft,tripFeatures:anglerFeatures}),errorCode('invalid_input'));
 }
});

test('named water and canonical species share a review, with checked water patches and independent clears',async()=>{
 const waterId='or-wilson-river',nextId='wa-quinault-river';
 const fishing={methodIds:['bottom-fishing'],gearIds:['forward-facing-sonar'],fishedMonth:9};
 const key=()=>globalThis.crypto.randomUUID(),revision=key(),requests=[];
 const targets={version:2,answers:{target_species:{state:'answered',value:['Striped bass','Halibut']},setting:{state:'answered',value:'river'}}};
 const row={id,quality:4,intensity:null,would_book_again:null,body:null,relationship_disclosure:'none',
   published_at:'2026-11-20T20:00:00Z',trip_month:null,trip_responses:targets,trip_waterway_id:waterId,trip_features:fishing};
 const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'test-token',fetcher:async(_url,init)=>{
   const input=JSON.parse(init.body);
   if(input.operation.startsWith('submit_')){
     requests.push(input);return response({id,status:'published',...(input.operation==='submit_revision'?{revisionId:revision}:{})});
   }
   assert.equal(init.headers.Authorization,undefined);
   return response(input.operation==='public_reviews'?{summary:{count:1,averageQuality:4},reviews:[row]}:{review:row});
 }});
 await client.submitReview(source,{...draft,tripWaterwayId:waterId,tripResponses:targets,tripFeatures:fishing},key());
 assert.equal(requests[0].tripWaterwayId,waterId);assert.deepEqual(requests[0].tripResponses,targets);
 const publicRow=(await client.publicReviews(source)).reviews[0];assert.deepEqual(JSON.parse(JSON.stringify(publicRow.tripPlace)),{name:'Wilson River',state:'OR',kind:'water'});
 assert.deepEqual(requests[0].tripFeatures,fishing);assert.deepEqual(publicRow.tripFeatures,fishing);
 assert.deepEqual((await client.reviewDetail(source,id)).tripFeatures,fishing);
 assert.match(publicRow.tripDetails.join(' '),/Striped bass, Halibut/);
 assert.deepEqual((await client.publicReview(source,id)).tripPlace,publicRow.tripPlace);
 assert.equal((await client.reviewDetail(source,id)).tripWaterwayId,waterId);
 for(const patch of [{},{tripWaterwayId:nextId},{tripWaterwayId:null}])await client.submitRevision(id,{...draft,...patch},key());
 assert.equal(Object.hasOwn(requests[1],'tripWaterwayId'),false);assert.equal(requests[2].tripWaterwayId,nextId);assert.equal(requests[3].tripWaterwayId,null);
 for(const raw of ['Wilson River','Cook Creek','OP','wa-non-catalog-water']){
   await assert.rejects(client.submitReview(source,{...draft,tripWaterwayId:raw},key()),errorCode('invalid_input'));
 }
 const areaId='wa-quinault-reservation';
 await client.submitRevision(id,{...draft,tripWaterwayId:areaId},key());
 assert.equal(requests.at(-1).tripWaterwayId,areaId);row.trip_waterway_id=areaId;
 const area=(await client.publicReview(source,id)).tripPlace;assert.equal(area.kind,'area');assert.match(area.name,/Quinault/i);
 row.trip_waterway_id='wa-retired-example';
 assert.equal((await client.publicReview(source,id)).tripPlace,undefined);
 assert.equal((await client.reviewDetail(source,id)).tripWaterwayId,row.trip_waterway_id);
 delete row.trip_waterway_id;
 assert.equal((await client.publicReview(source,id)).tripPlace,undefined);
});

test('the location write pause reaches the editor as a definitive response',async()=>{
 const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'synthetic',
  fetcher:async()=>Response.json({error:'trip_discovery_unavailable'},{status:503})});
 await assert.rejects(client.submitReview(source,{...draft,tripWaterwayId:'wa-olympic-peninsula'},
   globalThis.crypto.randomUUID()),errorCode('trip_discovery_unavailable'));
});

test('equipment trip edits are marked, private to the author, and support explicit unbinding',async()=>{
 const equipmentTrip={offeringId:'p1',vesselId:'v2',publishedVersion:3};
 const writes=[];
 const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'test-token',fetcher:async(_url,init)=>{
  const input=JSON.parse(init.body);
  if(input.operation==='own_review_for_guide'){
    assert.equal(init.headers.Authorization,'Bearer test-token');
    return response({review:{id,status:'published',equipmentTrip:{...equipmentTrip}}});
  }
  if(input.operation.startsWith('submit_')){
    writes.push(input);
    return response({id,status:'published',...(input.operation==='submit_revision'?{revisionId:id}:{})});
  }
  assert.equal(init.headers.Authorization,undefined);
  return response({review:{id,quality:4,intensity:null,would_book_again:null,body:null,published_at:'2026-11-20T20:00:00Z',
    relationship_disclosure:'none',trip_month:null,equipmentTrip, equipment_trip:equipmentTrip}});
 }});
 assert.deepEqual((await client.ownReviewForGuide(source)).equipmentTrip,equipmentTrip);
 assert.equal(Object.hasOwn(await client.publicReview(source,id),'equipmentTrip'),false);
 assert.equal(Object.hasOwn(await client.reviewDetail(source,id),'equipmentTrip'),false);
 const key=()=>crypto.randomUUID();
 await client.submitReview(source,{...draft,equipmentTrip},key());
 await client.submitRevision(id,{...draft,equipmentTrip:null},key());
 await client.submitRevision(id,draft,key());
 assert.deepEqual(writes[0].equipmentTrip,equipmentTrip);
 assert.equal(writes[1].equipmentTrip,null);
 assert.equal(Object.hasOwn(writes[2],'equipmentTrip'),false);
 await assert.rejects(client.submitReview(source,{...draft,equipmentTrip}),errorCode('invalid_input'));
 await assert.rejects(client.submitReview(source,{...draft,equipmentTrip:null},key()),errorCode('invalid_input'));
});


test('an anonymous review has attributed catch-care details and a reopened author edit retains v3',async()=>{
 const trip_responses={version:3,answers:{catch_iced:{state:'answered',value:'unsure'},catch_care:{state:'answered',value:5}}};
 const row={id,quality:5,intensity:null,would_book_again:null,body:null,published_at:'2026-11-20T20:00:00Z',
  relationship_disclosure:'none',trip_month:null,trip_responses};
 let write;
 const client=createLaunchClient({enabled:true,getAccessToken:async()=> 'fixture-token',fetcher:async(_url,init)=>{
  const input=JSON.parse(init.body);
  if(input.operation==='submit_revision'){write=input;return response({id,status:'published',revisionId:id});}
  assert.equal(init.headers.Authorization,undefined);
  return response({review:row});
 }});
 const review=await client.publicReview(source,id);
 assert.deepEqual(Array.from(review.tripDetails),['Did the crew put your catch on ice? Unsure','How well was your catch cared for? 5 / 5']);
 assert.equal(review.tripHighlights,undefined);
 const edit=await client.reviewDetail(source,id);
 assert.deepEqual(JSON.parse(JSON.stringify(edit.tripResponses)),trip_responses);
 await client.submitRevision(id,{...edit,firsthand:true,tripResponses:{version:3,answers:{}}},crypto.randomUUID());
 assert.deepEqual(write.tripResponses,{version:3,answers:{}});
});

test('guest category reads use the precise source, abort signal and validated aggregate envelope',async()=>{
 let payload={items:[{key:'quality',average:5,count:3}]},observed;
 const signal=new AbortController().signal;
 const api=createLaunchClient({enabled:true,getAccessToken:async()=>{throw Error('unexpected account lookup')},
  fetcher:async(url,options)=>{observed={url,options};return response(payload)}});
 assert.deepEqual(await api.publicRatingBreakdown(source,signal),payload.items);
 assert.equal(observed.url,'/api/launch');
 assert.equal(observed.options.signal,signal);
 assert.equal(observed.options.headers.Authorization,undefined);
 assert.deepEqual(JSON.parse(observed.options.body),{operation:'public_rating_breakdown',...source});
 payload={items:[]};
 assert.deepEqual(await api.publicRatingBreakdown({jurisdiction:'WA',sourceId:'wa-004'}),[]);
 payload={items:[{key:'safety',average:5,count:0}]};
 await assert.rejects(api.publicRatingBreakdown(source),errorCode('service_unavailable'));
});

test('a modern angler revision can clear its restroom answer while an older feature edit stays omitted',async()=>{
 const {validate}=await import('../lib/backend-launch/validation.mjs');
 const requestId='10000000-0000-4000-8000-000000000010';
 const revisionId='10000000-0000-4000-8000-000000000011';
 const requests=[];
 const client=createLaunchClient({enabled:true,getAccessToken:async()=>'fixture-token',fetcher:async(_url,options)=>{
  requests.push(JSON.parse(options.body));return response({id,status:'published',revisionId});
 }});
 const price={cents:42500,basis:'per_person'};
 await client.submitRevision(id,{...draft,tripFeatures:{price}},requestId);
 await client.submitRevision(id,{...draft,tripFeatures:{price},clearOnboardRestroom:true},requestId);
 assert.deepEqual(requests.map(x=>x.tripFeatures),[{price},{price,onboardRestroom:null}]);
 for(const request of requests)assert.equal(validate(request),true);
 const {reviewId,...revision}=requests[1], submission={...revision,...source,operation:'submit_review'};
 assert.equal(validate(submission),false);
 for(const answer of [true,false])assert.equal(validate({...submission,tripFeatures:{onboardRestroom:answer}}),true);
 assert.equal(validate({...submission,tripFeatures:{onboardRestroom:'yes'}}),false);
});
