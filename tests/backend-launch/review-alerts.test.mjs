import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import {deliverReviewAlerts} from '../../lib/review-alerts/delivery.mjs';

const endpoint='https://fixture.invalid/api/private/review-alerts';
const secret='synthetic-private-job-credential-00001';
const config={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:secret,RMG_REVIEW_ALERT_OWNER_EMAIL:'owner@fixture.invalid',
  RMG_REVIEW_ALERT_FROM:'fixture@auth.rateyourguide.com',RMG_REVIEW_ALERT_RESEND_API_KEY:'synthetic-provider',
  RMG_REVIEW_ALERT_DB_KEY:'c'.repeat(64),NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-public',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid'};
const request=(options={},url=endpoint)=>new Request(url,{method:'POST',headers:{Authorization:'Bearer '+secret},...options});
const review=randomUUID(),lease=randomUUID(),provider=randomUUID();
const item={review,lease,target:{state:'OR',source:'OG.9999003'},authors:[{state:'OR',source:'OG.9999001'}]};
function queue(jobs=[item],ack=true){
  const calls=[],db={rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='rmg_lease_review_alert_v1')return {data:jobs.shift()??null};
    assert.equal(name,'rmg_finish_review_alert_v1');return {data:ack};
  }};
  return {calls,open:()=>db};
}

test('secret-only production POST, empty body and one private configured address',async()=>{
  for(const [req,env,status] of [
    [request({method:'GET'}),config,405],[request({headers:{}}),config,404],
    [request(),{...config,VERCEL_ENV:'preview'},404],[request({body:JSON.stringify({to:'second@fixture.invalid'})}),config,400],
    [request({},endpoint+'?to=other'),config,400],
    ...['','one@fixture.invalid,two@fixture.invalid','one@fixture.invalid\nBcc:other@fixture.invalid','Name <owner@fixture.invalid> extra']
      .map(value=>[request(),{...config,RMG_REVIEW_ALERT_OWNER_EMAIL:value},503]),
    [request(),{...config,RMG_REVIEW_ALERT_FROM:'invalid,from@fixture.invalid'},503],
    [request(),{...config,RMG_REVIEW_ALERT_RESEND_API_KEY:''},503],
  ]){
    let called=false;
    const resp=await deliverReviewAlerts(req,env,()=>{called=true},()=>{called=true},()=>{called=true});
    assert.equal(resp.status,status);assert.equal(await resp.text(),'');assert.equal(called,false);
  }
});

test('local transport sends one plain-text message with a stable key, only to the owner',async()=>{
  const q=queue(),sent=[];
  const response=await deliverReviewAlerts(request(),config,q.open,()=>true,async(url,options)=>{
    sent.push({url,options});return Response.json({id:provider});
  });
  assert.equal(response.status,204);assert.equal(sent.length,1);
  const [{url,options}]=sent,message=JSON.parse(options.body);
  assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'error');
  assert.equal(options.headers['Idempotency-Key'],'captain-review/'+review);
  assert.deepEqual(Object.keys(message).sort(),['from','subject','text','to']);
  assert.deepEqual(message.to,[config.RMG_REVIEW_ALERT_OWNER_EMAIL]);assert.ok(message.text.includes('/admin?source=OG.9999003&review='+review));
  assert.ok(!message.text.includes(item.authors[0].source));assert.ok(!message.text.includes(lease));
  assert.deepEqual(q.calls[1].args,{p_worker_key:config.RMG_REVIEW_ALERT_DB_KEY,p_review:review,p_lease:lease,p_outcome:'sent',p_provider:provider});
});

test('accepts a zero-byte Next.js POST stream and rejects a streamed payload before leasing',async()=>{
  for (const [chunks,expected] of [[[],204],[[new Uint8Array(0)],204],[[new Uint8Array([1])],400]]) {
    const stream=new ReadableStream({start(controller){
      for(const chunk of chunks)controller.enqueue(chunk);
      controller.close();
    }});
    const q=queue([]);
    const result=await deliverReviewAlerts(request({body:stream,duplex:'half'}),config,q.open,()=>false);
    assert.equal(result.status,expected);
    assert.equal(q.calls.length,expected===204?1:0);
  }
});

test('lost provider and acknowledgement responses replay identical messages without another delivery',async()=>{
  const sink=new Map(),payloads=[];
  const transport=async (url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    const key=options.headers['Idempotency-Key'];payloads.push(options.body);
    if(!sink.has(key)){sink.set(key,provider);throw Error('Lost response');}
    return Response.json({id:sink.get(key)});
  };
  for(const [ack,expected,outcome] of [[true,503,'retry'],[false,503,'sent'],[true,204,'sent']]){
    const q=queue([{...item,lease:randomUUID()}],ack);
    const reply=await deliverReviewAlerts(request(),config,q.open,()=>true,transport);
    assert.equal(reply.status,expected);assert.equal(q.calls[1].args.p_outcome,outcome);
  }
  assert.equal(sink.size,1);assert.equal(new Set(payloads).size,1);
});

test('ineligible, expired and provider failure do not disclose recipients or review metadata to scheduler',async()=>{
  let sent=0;
  const denied=queue();
  const suppressed=await deliverReviewAlerts(request(),config,denied.open,()=>false,()=>{sent++});
  assert.equal(suppressed.status,204);assert.equal(sent,0);assert.equal(denied.calls[1].args.p_outcome,'suppressed');
  const inactive=queue([{outcome:'uncertain'}]);
  assert.equal((await deliverReviewAlerts(request(),config,inactive.open,()=>true,()=>{sent++})).status,503);assert.equal(sent,0);
  const failure=queue();
  const result=await deliverReviewAlerts(request(),config,failure.open,()=>true,async()=>Response.json({name:'rate_limit_exceeded',statusCode:429,message:'sensitive provider error'},{status:429}));
  assert.equal(result.status,503);assert.equal(await result.text(),'');assert.equal(failure.calls[1].args.p_outcome,'rejected');
});

function compiled(file,inputs={}){
  const source=readFileSync(new URL('../../'+file,import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const exports={};
  vm.runInNewContext(js,{exports,process:{env:{}},require:name=>{assert.ok(name in inputs,name);return inputs[name]}});
  return exports;
}
test('directory verification suppresses stale, retired, uncertain person, multiple affiliations and cross-list aliases',()=>{
  const key='z'.repeat(64);
  const {distinctAlertListings:accept}=compiled('lib/review-alerts/listings.ts',{
    '../guide-attributes-server':{attributesFor:()=>[]},'../guide-enrichment':{guideSearchTerms:()=>[]},
    '../directory-guide-tags':{guideTagsFor:()=>[]},
    '../registry':{oregonGuides:[
      {name:'Fixture Person',registration:'OG.9999001',sourceStatus:'ACTIVE',business:'Example boat'},
      {name:'Other Captain',registration:'OG.9999002',sourceStatus:'ACTIVE',business:'Example boat'},
      {name:'Retired Captain',registration:'OG.9999003',sourceStatus:'RETIRED',business:null}]},
    '../washington':{washingtonGuides:[
      {name:'Synthetic Alias',business:'Alias guiding',id:'wa-900'},
      {name:'Another Guide',business:'Example boat',id:'wa-901'},
      {name:'Unknown',business:null,id:'wa-902'}]},
    '../washington-reconciled':{reconciledWashingtonCaptains:[{id:'fixture-pointer',name:'Fixture Person',
      oregonRegistration:'OG.9999001',washingtonSources:[{business:'Alias guiding'}]}]},
    '../wa-listed-review-version':{washingtonReviewVersion:()=>key},
    '../national-profiles/search-server':{nationalProfilesByIds:ids=>[
      {id:'al-fixture-charters',name:'Fixture Charters',captain:'Fixture Person',state:'Alabama',stateSlug:'alabama',region:'Gulf',path:'/alabama/al-fixture-charters'},
      {id:'ak-other-charters',name:'Other Charters',captain:'Someone Else',state:'Alaska',stateSlug:'alaska',region:'South',path:'/alaska/ak-other-charters'},
    ].filter(card=>ids.includes(card.id))}
  });
  const or=i=>({state:'OR',source:'OG.999900'+i}),wa=i=>({state:'WA',source:'wa-90'+i,version:key,kind:'catalog'});
  assert.equal(accept([or(1)],wa(1)),true);assert.equal(accept([wa(1)],or(1)),true);
  assert.equal(accept([or(1)],or(2)),true);assert.equal(accept([or(1)],or(1)),false);
  assert.equal(accept([or(1)],wa(0)),false);assert.equal(accept([wa(0)],or(1)),false);
  assert.equal(accept([or(2),or(1)],wa(0)),false);assert.equal(accept([or(3)],wa(1)),false);
  assert.equal(accept([or(1)],{...wa(1),version:'old'}),false);assert.equal(accept([or(1)],wa(2)),false);
  assert.equal(accept([or(1)],wa(3)),false);
  // Patch 23b: a national card (US) resolves by card id; its captain is the person compared.
  const us=id=>({state:'US',source:id});
  assert.equal(accept([us('ak-other-charters')],or(1)),true);assert.equal(accept([or(2)],us('ak-other-charters')),true);
  assert.equal(accept([or(1)],us('al-fixture-charters')),false,'same person on an Oregon and a national listing');
  assert.equal(accept([or(2)],us('al-unknown-card')),false);assert.equal(accept([or(2)],{...us('ak-other-charters'),version:key}),false);
});
test('generic moderation links bind a valid source and review and allow Oregon suffixes',()=>{
  const {linkedModerationReview:link}=compiled('lib/moderation-link.ts');
  assert.equal(link('OG.9999001.F&F',review).profilePath,'/guides/og-9999001-f-f');
  assert.equal(link('wa-999',review).profilePath,'/washington/wa-999');
  for(const source of ['https://evil.invalid','OG.9999001#https','wa-999/other',['wa-999']])assert.equal(link(source,review),null);
  assert.equal(link('wa-999','/remove'),null);
});

test('ambiguous responses retain the original deduplication deadline and key without exposing provider output',async()=>{
  const cases=[
    [new Response('gateway error',{status:429}),'retry'],
    [Response.json({name:'validation_error',statusCode:400},{status:403}),'retry'],
    [Response.json({name:'undocumented_response'},{status:422}),'retry'],
    [Response.json({name:'invalid_idempotent_request'},{status:409}),'retry'],
    [Response.json({name:'concurrent_idempotent_requests'},{status:409}),'retry'],
    [Response.json({name:'validation_error'},{status:503}),'retry'],
    [new Response('partial response',{status:200}),'retry'],
    [Response.json({id:[provider]}),'retry'],
    [Response.json({id:'not-a-provider-receipt'}),'retry'],
    [Response.json({name:'validation_error',statusCode:403,message:'private mailbox'},{status:403}),'rejected'],
    [Response.json({name:'daily_quota_exceeded'},{status:429}),'rejected'],
  ];
  for(const [result,outcome] of cases){
    const q=queue();
    const reply=await deliverReviewAlerts(request(),config,q.open,()=>true,async(_url,options)=>{
      assert.equal(options.headers['Idempotency-Key'],'captain-review/'+review);
      return result;
    });
    assert.equal(reply.status,503);assert.equal(await reply.text(),'');
    assert.deepEqual(q.calls[1].args,{p_worker_key:config.RMG_REVIEW_ALERT_DB_KEY,p_review:review,
      p_lease:lease,p_outcome:outcome,p_provider:null});
  }
});
