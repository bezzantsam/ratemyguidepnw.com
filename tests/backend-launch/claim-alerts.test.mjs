// Patch 31: owner email for new guide claims (immediate send + scheduled backup) and one-click claim approval.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {deliverClaimAlertNow,deliverClaimAlerts,claimAlertMessage,CLAIM_ALERT_ADMIN_URL} from '../../lib/claim-alerts/delivery.mjs';
import {readFileSync} from 'node:fs';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';

const endpoint='https://fixture.invalid/api/private/claim-alerts';
const secret='synthetic-private-job-credential-00031';
const cronSecret='synthetic-vercel-cron-credential-00088';
const config={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:secret,CRON_SECRET:cronSecret,RMG_REVIEW_ALERT_OWNER_EMAIL:'owner@fixture.invalid',
  RMG_REVIEW_ALERT_FROM:'alerts@fixture.invalid',RMG_REVIEW_ALERT_RESEND_API_KEY:'synthetic-provider',
  RMG_REVIEW_ALERT_DB_KEY:'d'.repeat(64),NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-public',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid'};
const request=(options={},url=endpoint)=>new Request(url,{method:'POST',headers:{Authorization:'Bearer '+secret},...options});
const cron=(options={},url=endpoint)=>new Request(url,{method:'GET',headers:{Authorization:'Bearer '+cronSecret,'User-Agent':'vercel-cron/1.0'},...options});
const claim=randomUUID(),provider=randomUUID();
const job=(overrides={})=>({claim,lease:randomUUID(),submitted:'2026-12-09T17:30:00Z',guide:'Registry Name',
  listing:{jurisdiction:'OR',source:'OG.9999001'},claimant:'Pat Guide',business:'Pat Charters',
  evidence:'My website lists me as the captain.\nPhone matches the registry.',...overrides});
const describe=()=>({name:'Pat Guide',path:'/guides/og-9999001'});
function queue(jobs=[job()],ack=true){
  const calls=[],db={rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='rmg_lease_claim_alert_v1')return {data:jobs.shift()??null,error:null};
    assert.equal(name,'rmg_finish_claim_alert_v1');return {data:ack,error:null};
  }};
  return {calls,open:(...args)=>{calls.push({name:'open',args});return db}};
}
const finishes=q=>q.calls.filter(c=>c.name==='rmg_finish_claim_alert_v1').map(c=>c.args.p_outcome);
const accepted=async()=>Response.json({id:provider});

test('the message names the guide, claimant, business and evidence and links to the admin claims queue',()=>{
  const {subject,text}=claimAlertMessage(job(),describe);
  assert.equal(subject,'New guide claim: Pat Guide');
  for(const part of ['Claimant: Pat Guide','Business: Pat Charters','My website lists me as the captain.\nPhone matches the registry.',
    'https://rateyourguide.com/guides/og-9999001',CLAIM_ALERT_ADMIN_URL,'Dec 9, 2026'])assert.ok(text.includes(part),part);
  assert.equal(CLAIM_ALERT_ADMIN_URL,'https://rateyourguide.com/admin#claims');
  assert.ok(!/@/.test(text),'no email address in the body');
  // Header-injection and fallbacks: control characters never reach the subject; missing facts are labelled.
  const odd=claimAlertMessage(job({guide:'Bad\r\nBcc: x@y.z',claimant:null,business:'',evidence:null}),()=>{throw Error('lookup failed')});
  assert.equal(odd.subject,'New guide claim: Bad Bcc: x@y.z');assert.ok(!/[\r\n]/.test(odd.subject));
  assert.ok(odd.text.includes('Claimant: Not supplied'));assert.ok(odd.text.includes('Business: Not supplied'));
});

test('immediate send: one plain-text email to the owner with a stable idempotency key, recorded as sent',async()=>{
  const q=queue(),sent=[];
  const result=await deliverClaimAlertNow(claim,config,q.open,describe,async(url,options)=>{sent.push({url,options});return accepted()});
  assert.equal(result,'sent');assert.equal(sent.length,1);
  const [{url,options}]=sent,message=JSON.parse(options.body);
  assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'error');
  assert.equal(options.headers['Idempotency-Key'],'guide-claim/'+claim);
  assert.equal(options.headers.Authorization,'Bearer synthetic-provider');
  assert.deepEqual(Object.keys(message).sort(),['from','subject','text','to']);
  assert.deepEqual(message.to,['owner@fixture.invalid']);assert.equal(message.from,'alerts@fixture.invalid');
  const lease=q.calls.find(c=>c.name==='rmg_lease_claim_alert_v1');
  assert.deepEqual(lease.args,{p_worker_key:config.RMG_REVIEW_ALERT_DB_KEY,p_claim:claim});
  const finish=q.calls.find(c=>c.name==='rmg_finish_claim_alert_v1');
  assert.equal(finish.args.p_outcome,'sent');assert.equal(finish.args.p_provider,provider);assert.equal(finish.args.p_claim,claim);
  assert.equal(q.calls[0].args[1],'synthetic-public','the worker uses the publishable key, never a service key');
});

test('missing or malformed configuration sends nothing: immediate is skipped, the backup worker answers 503',async()=>{
  for(const change of [{RMG_REVIEW_ALERT_OWNER_EMAIL:''},{RMG_REVIEW_ALERT_OWNER_EMAIL:'a@b.c,d@e.f'},{RMG_REVIEW_ALERT_OWNER_EMAIL:'x@fixture.invalid\nBcc:y@z.io'},
    {RMG_REVIEW_ALERT_FROM:''},{RMG_REVIEW_ALERT_RESEND_API_KEY:''},{RMG_REVIEW_ALERT_DB_KEY:'short'},{NEXT_PUBLIC_SUPABASE_URL:''}]){
    let touched=false;const touch=()=>{touched=true;throw Error('must not be called')};
    assert.equal(await deliverClaimAlertNow(claim,{...config,...change},touch,describe,touch),'skipped');
    const response=await deliverClaimAlerts(request(),{...config,...change},touch,describe,touch);
    assert.equal(response.status,503);assert.equal(await response.text(),'');assert.equal(touched,false);
  }
  let touched=false;const touch=()=>{touched=true};
  assert.equal(await deliverClaimAlertNow(claim,{...config,VERCEL_ENV:'preview'},touch,describe,touch),'skipped');
  assert.equal(await deliverClaimAlertNow('not-a-uuid',config,touch,describe,touch),'skipped');
  assert.equal(touched,false);
});

test('the GitHub backup is a secret-only, empty-body production POST',async()=>{
  for(const [req,env,status] of [
    [request({method:'PUT'}),config,405],[request({method:'GET'}),config,404],[request({headers:{}}),config,404],[request({headers:{Authorization:'Bearer wrong'}}),config,404],
    [request(),{...config,VERCEL_ENV:'preview'},404],[request(),{...config,RMG_REVIEW_ALERT_JOB_SECRET:'short'},404],
    [request({body:JSON.stringify({to:'other@fixture.invalid'})}),config,400],[request({},endpoint+'?to=other'),config,400],
  ]){
    let touched=false;const touch=()=>{touched=true};
    const response=await deliverClaimAlerts(req,env,touch,describe,touch);
    assert.equal(response.status,status);assert.equal(touched,false);
  }
});

test('the Vercel Cron GET needs its own secret and fails closed with the same empty answer',async()=>{
  const {CRON_SECRET:_unset,...without}=config,long='x'.repeat(40);
  for(const [req,env,status] of [
    [cron({headers:{}}),config,404],[cron({headers:{Authorization:'Bearer wrong'}}),config,404],[cron({headers:{Authorization:cronSecret}}),config,404],
    [cron({headers:{'User-Agent':'vercel-cron/1.0','x-vercel-cron-schedule':'*/10 * * * *'}}),config,404],
    // Missing, blank or short secret: closed even to a caller who presents exactly that value.
    [cron(),without,404],[cron({headers:{Authorization:'Bearer undefined'}}),without,404],[cron({headers:{Authorization:'Bearer '}}),{...config,CRON_SECRET:''},404],
    [cron({headers:{Authorization:'Bearer '}}),{...config,CRON_SECRET:'   '},404],[cron({headers:{Authorization:'Bearer short'}}),{...config,CRON_SECRET:'short'},404],
    // Neither secret opens the other method.
    [cron({headers:{Authorization:'Bearer '+secret}}),config,404],[request({headers:{Authorization:'Bearer '+cronSecret}}),config,404],
    [cron(),{...config,CRON_SECRET:long},404],[cron(),{...config,VERCEL_ENV:'preview'},404],
    [cron({method:'HEAD'}),config,405],[cron({},endpoint+'?limit=100'),config,400],
  ]){
    let touched=false;const touch=()=>{touched=true};
    const response=await deliverClaimAlerts(req,env,touch,describe,touch,[touch]);
    assert.equal(response.status,status);assert.equal(await response.text(),'');assert.equal(touched,false);
    assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  }
});

test('the Vercel Cron GET does the same work as the POST: alerts, then the further queues',async()=>{
  const q=queue(),sent=[];let drained=0;
  const response=await deliverClaimAlerts(cron(),config,q.open,describe,async(_url,options)=>{sent.push(options.headers['Idempotency-Key']);return accepted()},
    [async()=>{drained++;return {sent:0,pending:0,failed:false}}]);
  assert.equal(response.status,204);assert.deepEqual(sent,['guide-claim/'+claim]);assert.deepEqual(finishes(q),['sent']);assert.equal(drained,1);
  assert.equal((await deliverClaimAlerts(cron(),config,queue().open,describe,async()=>{throw Error('down')})).status,503);
  // The job secret is not needed for the cron run, and the cron secret is not needed for the POST.
  assert.equal((await deliverClaimAlerts(cron(),{...config,RMG_REVIEW_ALERT_JOB_SECRET:''},queue([]).open,describe,accepted)).status,204);
  assert.equal((await deliverClaimAlerts(request(),{...config,CRON_SECRET:''},queue([]).open,describe,accepted)).status,204);
});

test('Vercel Cron and GitHub running at the same moment send each email once',async()=>{
  // One shared table with the lease rule of rmg_lease_claim_alert_v1: a leased row is not handed out again.
  const rows=Array.from({length:4},()=>({claim:randomUUID(),state:'ready',lease:null})),keys=[];
  const open=()=>({rpc:async(name,args)=>{
    await null;
    if(name==='rmg_lease_claim_alert_v1'){
      const row=rows.find(r=>r.state==='ready'&&!r.lease);if(!row)return {data:null,error:null};
      row.lease=randomUUID();return {data:job({claim:row.claim,lease:row.lease}),error:null};
    }
    const row=rows.find(r=>r.claim===args.p_claim&&r.lease===args.p_lease&&r.state==='ready');
    if(row)Object.assign(row,{state:args.p_outcome,lease:null});return {data:Boolean(row),error:null};
  }});
  const transport=async(_url,options)=>{keys.push(options.headers['Idempotency-Key']);await new Promise(r=>setTimeout(r,2));return accepted()};
  const both=await Promise.all([cron(),request(),cron()].map(r=>deliverClaimAlerts(r,config,open,describe,transport)));
  assert.deepEqual(both.map(r=>r.status),[204,204,204]);
  assert.deepEqual(keys.sort(),rows.map(r=>'guide-claim/'+r.claim).sort());assert.ok(rows.every(r=>r.state==='sent'));
});

test('the cron is configured, the route exports it, and the GitHub backup stays',()=>{
  // vercel.json here is the packaged one during a production build, so a release that drops the cron fails its build.
  const vercel=JSON.parse(readFileSync('vercel.json','utf8'));
  assert.deepEqual(vercel.crons,[{path:'/api/private/claim-alerts',schedule:'*/10 * * * *'}]);
  const route=readFileSync('app/api/private/claim-alerts/route.ts','utf8');
  assert.match(route,/export const GET = deliver;/);assert.match(route,/export const POST = deliver;/);assert.match(route,/export const dynamic = 'force-dynamic'/);
  const workflow=readFileSync('.github/workflows/private-claim-alerts.yml','utf8');
  assert.match(workflow,/--request POST/);assert.match(workflow,/RMG_REVIEW_ALERT_JOB_SECRET/);
});

test('a lost provider response is retried later with the same key and is never sent twice',async()=>{
  const inbox=new Map(),payloads=[];
  const transport=async(url,options)=>{
    const key=options.headers['Idempotency-Key'];payloads.push(options.body);
    if(!inbox.has(key)){inbox.set(key,provider);throw Error('Lost response')}
    return Response.json({id:inbox.get(key)});   // Resend replays the first acceptance for the same key.
  };
  const first=queue();
  assert.equal(await deliverClaimAlertNow(claim,config,first.open,describe,transport),'pending');
  assert.deepEqual(finishes(first),['retry']);
  const backup=queue([job()]);
  const response=await deliverClaimAlerts(request(),config,backup.open,describe,transport);
  assert.equal(response.status,204);assert.deepEqual(finishes(backup),['sent']);
  assert.equal(inbox.size,1,'one message in the provider for this claim');
  assert.equal(new Set(payloads).size,1,'the retry sends an identical message');
  // Once recorded as sent the database hands out nothing more, so nothing is sent again.
  let again=0;
  assert.equal((await deliverClaimAlerts(request(),config,queue([]).open,describe,async()=>{again++;return accepted()})).status,204);
  assert.equal(await deliverClaimAlertNow(claim,config,queue([]).open,describe,async()=>{again++;return accepted()}),'skipped');
  assert.equal(again,0);
});

test('documented provider rejections are recorded as rejected; other failures as retry; both leave the alert queued',async()=>{
  const cases=[
    [async()=>Response.json({statusCode:422,name:'validation_error',message:'x'},{status:422}),'rejected'],
    [async()=>Response.json({statusCode:429,name:'rate_limit_exceeded'},{status:429}),'rejected'],
    [async()=>Response.json({name:'internal_server_error'},{status:500}),'retry'],
    [async()=>Response.json({statusCode:422,name:'something_else'},{status:422}),'retry'],
    [async()=>Response.json({id:'not-a-uuid'}),'retry'],
    [async()=>{throw new Error('timeout')},'retry'],
  ];
  for(const [transport,outcome] of cases){
    const q=queue();
    assert.equal(await deliverClaimAlertNow(claim,config,q.open,describe,transport),'pending');
    assert.deepEqual(finishes(q),[outcome]);
    const b=queue();
    assert.equal((await deliverClaimAlerts(request(),config,b.open,describe,transport)).status,503);
    assert.deepEqual(finishes(b),[outcome]);
  }
});

test('the backup worker drains several alerts, skips decided claims, and reports database trouble as 503',async()=>{
  const second=randomUUID(),q=queue([{outcome:'suppressed'},job(),job({claim:second})]);
  const keys=[];
  const response=await deliverClaimAlerts(request(),config,q.open,describe,async(_url,options)=>{keys.push(options.headers['Idempotency-Key']);return accepted()});
  assert.equal(response.status,204);assert.deepEqual(keys,['guide-claim/'+claim,'guide-claim/'+second]);
  for(const jobs of [[{outcome:'uncertain'}],[job({lease:'bad'})]]){
    let sent=0;
    assert.equal((await deliverClaimAlerts(request(),config,queue(jobs).open,describe,async()=>{sent++;return accepted()})).status,503);
    assert.equal(sent,0);
  }
  // A lease error or an unacknowledged settlement is never reported as success.
  const failing={rpc:async()=>({data:null,error:{code:'42501'}})};
  assert.equal((await deliverClaimAlerts(request(),config,()=>failing,describe,accepted)).status,503);
  assert.equal(await deliverClaimAlertNow(claim,config,()=>failing,describe,accepted),'pending');
  const unacked=queue([job()],false);
  assert.equal((await deliverClaimAlerts(request(),config,unacked.open,describe,accepted)).status,503);
  // The immediate path only ever sends the claim it was asked about.
  let sent=0;
  assert.equal(await deliverClaimAlertNow(claim,config,queue([job({claim:second})]).open,describe,async()=>{sent++;return accepted()}),'pending');
  assert.equal(sent,0);
});

// ---- launch handler: the claim submit request triggers the alert; claims approve in one click ----
const env={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public-test',RMG_CLAIMS_ENABLED:'true'};
const launchReq=body=>new Request('https://example.invalid/api/launch',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer token'},body:JSON.stringify(body)});
function backend(rpcResult,admin=false){
  const calls=[],client={auth:{getUser:async()=>({data:{user:{id:'u',email_confirmed_at:'2026-01-01',is_anonymous:false}},error:null})},
    rpc:async(name,params)=>{calls.push([name,params]);return name==='is_site_admin'?{data:admin,error:null}:{data:rpcResult,error:null}}};
  return {calls,factory:()=>client};
}
const submit={operation:'submit_claim',jurisdiction:'OR',sourceId:'OG.9999001',claimantName:'Pat Guide',businessName:'Pat Charters',evidence:'My website lists me as the captain.'};

test('a newly committed claim calls the alert hook once; a repeat submission or a hook failure does not change the reply',async()=>{
  const id=randomUUID(),seen=[];
  let r=await handleLaunch(launchReq(submit),backend({id,status:'pending',existing:false}).factory,env,undefined,undefined,[],new Map(),{claimSubmitted:x=>seen.push(x)});
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{id,status:'pending',existing:false});assert.deepEqual(seen,[id]);
  r=await handleLaunch(launchReq(submit),backend({id,status:'pending',existing:true}).factory,env,undefined,undefined,[],new Map(),{claimSubmitted:x=>seen.push(x)});
  assert.equal(r.status,200);assert.deepEqual(seen,[id]);
  const logged=[],original=console.error;
  console.error=line=>logged.push(JSON.parse(line));
  try{
    r=await handleLaunch(launchReq(submit),backend({id,status:'pending',existing:false}).factory,env,undefined,undefined,[],new Map(),{claimSubmitted:()=>{throw Error('mail down')}});
  }finally{console.error=original}
  assert.deepEqual(logged,[{event:'claim_alert',claim:id,step:'schedule',error:'exception'}]);
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{id,status:'pending',existing:false});
  r=await handleLaunch(launchReq(submit),backend({id,status:'pending',existing:false}).factory,env);
  assert.equal(r.status,200,'no hooks is fine');
});

test('claims, reviews and edits approve with a blank note (sent as a neutral default); a blank rejection is refused',async()=>{
  const id='00000000-0000-0000-0000-000000000031';
  const b=backend({id,status:'approved'},true);
  const r=await handleLaunch(launchReq({operation:'operator_decide',kind:'claim',id,approve:true,reason:''}),b.factory,env);
  assert.equal(r.status,200);
  assert.deepEqual(b.calls.at(-1),['rmg_decide_claim_v1',{p_id:id,p_approve:true,p_reason:'Approved by site admin'}]);
  const written=backend({id,status:'approved'},true);
  await handleLaunch(launchReq({operation:'operator_decide',kind:'claim',id,approve:true,reason:'Called the guide.'}),written.factory,env);
  assert.equal(written.calls.at(-1)[1].p_reason,'Called the guide.');
  // Patch 36: pending reviews and review edits approve in one click too, through their unchanged RPCs.
  const expected={review:['rmg_decide_submission',{p_kind:'review',p_id:id,p_approve:true,p_reason:'Approved by site admin'}],
    revision:['rmg_decide_revision',{p_id:id,p_approve:true,p_reason:'Approved by site admin'}]};
  for(const kind of ['review','revision']){
    for(const blank of ['','   ']){
      const other=backend({id,status:kind==='review'?'published':'approved'},true);
      const response=await handleLaunch(launchReq({operation:'operator_decide',kind,id,approve:true,reason:blank}),other.factory,{...env,RMG_LAUNCH_ENABLED:'true'});
      assert.equal(response.status,200,kind);assert.deepEqual(other.calls.at(-1),expected[kind]);
    }
    const short=backend({id,status:'published'},true);
    await handleLaunch(launchReq({operation:'operator_decide',kind,id,approve:true,reason:'ok'}),short.factory,{...env,RMG_LAUNCH_ENABLED:'true'});
    assert.equal(short.calls.at(-1)[1].p_reason,'ok','a short written note is sent as written');
  }
  // A rejection still needs a reason in every queue; nothing reaches the database without one.
  for(const kind of ['claim','review','revision'])for(const blank of ['',' \n ']){
    const refused=backend({id,status:'rejected'},true);
    const response=await handleLaunch(launchReq({operation:'operator_decide',kind,id,approve:false,reason:blank}),refused.factory,{...env,RMG_LAUNCH_ENABLED:'true'});
    assert.equal(response.status,400,kind);assert.deepEqual(refused.calls,[]);
  }
  const preset=backend({id,status:'rejected'},true);
  await handleLaunch(launchReq({operation:'operator_decide',kind:'review',id,approve:false,reason:'Duplicate review'}),preset.factory,{...env,RMG_LAUNCH_ENABLED:'true'});
  assert.deepEqual(preset.calls.at(-1),['rmg_decide_submission',{p_kind:'review',p_id:id,p_approve:false,p_reason:'Duplicate review'}]);
  const tooLong=backend({id,status:'approved'},true);
  assert.equal((await handleLaunch(launchReq({operation:'operator_decide',kind:'claim',id,approve:true,reason:'x'.repeat(501)}),tooLong.factory,env)).status,400);
});
