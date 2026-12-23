// Patch 40: claim alert diagnostics. Every attempt records why it did not send (HTTP status + Resend error name, or a
// fixed word), logs one line without secrets, is bounded in time, and is retried when a site admin opens the claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sendClaimAlert,deliverClaimAlertNow,deliverDueClaimAlerts,deliverClaimAlerts,claimAlertConfig,claimAlertConfigProblem,logClaimAlert}
  from '../../lib/claim-alerts/delivery.mjs';
import {handleClaimAlertStatus,parseClaimAlertRow,claimAlertLabel} from '../../lib/claim-alerts/status.mjs';

const env={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:'synthetic-private-job-credential-00040',
  RMG_REVIEW_ALERT_OWNER_EMAIL:'owner@fixture.invalid',RMG_REVIEW_ALERT_FROM:'alerts@fixture.invalid',
  RMG_REVIEW_ALERT_RESEND_API_KEY:'re_synthetic_provider_key',RMG_REVIEW_ALERT_DB_KEY:'d'.repeat(64),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-public',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid'};
const config=claimAlertConfig(env);
const claim=randomUUID();
// Resend's documented POST /emails success body (resend.com/docs/api-reference/emails/send-email): a UUID id.
const RESEND_EXAMPLE_ID='49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';
const job=(o={})=>({claim,lease:randomUUID(),submitted:'2026-12-09T20:29:44Z',guide:'Pat Guide',listing:null,
  claimant:'Pat Guide',business:'Pat Charters',evidence:'Evidence.',...o});
const describe=()=>({name:'Pat Guide',path:'/guides/og-9999001'});
const reply=(body,status=200)=>async()=>typeof body==='string'?new Response(body,{status}):Response.json(body,{status});
const thrown=error=>async()=>{throw error};

function queue(jobs=[job()],finishReply=()=>({data:true,error:null})){
  const calls=[],db={rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='rmg_lease_claim_alert_v1')return {data:jobs.shift()??null,error:null};
    assert.equal(name,'rmg_finish_claim_alert_v1');return finishReply(args,calls);
  }};
  return {calls,open:(...args)=>{calls.push({name:'open',args});return db}};
}
const finishes=q=>q.calls.filter(c=>c.name==='rmg_finish_claim_alert_v1').map(c=>c.args);
function captureLog(){
  const lines=[],original=console.error;
  console.error=line=>lines.push(line);
  return {lines,restore:()=>{console.error=original}};
}

test('Resend outcomes map to sent / rejected / retry with the HTTP status and error name as the reason',async()=>{
  const cases=[
    ['documented success body (UUID id)',reply({id:RESEND_EXAMPLE_ID}),{outcome:'sent',provider:RESEND_EXAMPLE_ID,status:200,error:null}],
    ['non-UUID id is not proof of acceptance',reply({id:'re_123abc'}),{outcome:'retry',provider:null,status:200,error:'bad_receipt'}],
    ['success without an id',reply({}),{outcome:'retry',provider:null,status:200,error:'bad_receipt'}],
    ['success with an unreadable body',reply('<html>ok</html>'),{outcome:'retry',provider:null,status:200,error:'bad_receipt'}],
    ['invalid API key',reply({statusCode:401,name:'validation_error',message:'API key is invalid'},401),{outcome:'rejected',provider:null,status:401,error:'validation_error'}],
    ['inactive API key',reply({statusCode:403,name:'restricted_api_key',message:'API key is not active'},403),{outcome:'rejected',provider:null,status:403,error:'restricted_api_key'}],
    ['unverified sender domain',reply({statusCode:403,name:'validation_error',message:'The fixture.invalid domain is not verified.'},403),{outcome:'rejected',provider:null,status:403,error:'validation_error'}],
    ['missing API key',reply({statusCode:401,name:'missing_api_key'},401),{outcome:'rejected',provider:null,status:401,error:'missing_api_key'}],
    ['rate limited',reply({statusCode:429,name:'rate_limit_exceeded'},429),{outcome:'rejected',provider:null,status:429,error:'rate_limit_exceeded'}],
    ['concurrent idempotent request',reply({statusCode:409,name:'concurrent_idempotent_requests'},409),{outcome:'retry',provider:null,status:409,error:'concurrent_idempotent_requests'}],
    ['provider error',reply({statusCode:500,name:'application_error'},500),{outcome:'retry',provider:null,status:500,error:'application_error'}],
    ['gateway page',reply('<html>Bad gateway</html>',502),{outcome:'retry',provider:null,status:502,error:'unreadable_error'}],
    ['undocumented name',reply({statusCode:422,name:'Something Odd'},422),{outcome:'retry',provider:null,status:422,error:'unreadable_error'}],
    ['statusCode mismatch',reply({statusCode:400,name:'validation_error'},422),{outcome:'retry',provider:null,status:422,error:'validation_error'}],
    ['timeout',thrown(new DOMException('The operation was aborted due to timeout','TimeoutError')),{outcome:'retry',provider:null,status:null,error:'timeout'}],
    ['network failure',thrown(new TypeError('fetch failed')),{outcome:'retry',provider:null,status:null,error:'network'}],
  ];
  for(const [label,transport,expected] of cases)assert.deepEqual(await sendClaimAlert(job(),config,describe,transport),expected,label);
});

test('a send that never reaches Resend says which step stopped it, and fetch is not called',async()=>{
  let called=0;const transport=async()=>{called++;return Response.json({id:RESEND_EXAMPLE_ID})};
  assert.deepEqual(await sendClaimAlert(job(),{...config,resendKey:'re_pasted_key\n'},describe,transport),
    {outcome:'retry',provider:null,status:null,error:'not_attempted:key_format'});
  assert.deepEqual(await sendClaimAlert(job(),{...config,resendKey:' re_key'},describe,transport),
    {outcome:'retry',provider:null,status:null,error:'not_attempted:key_format'});
  assert.deepEqual(await sendClaimAlert(job(),config,describe,transport,500),
    {outcome:'retry',provider:null,status:null,error:'not_attempted:budget'});
  assert.deepEqual(await sendClaimAlert(null,config,describe,transport),
    {outcome:'retry',provider:null,status:null,error:'not_attempted:message'});
  assert.equal(called,0);
});

test('a hanging provider is cut off by the send timeout and the attempt is still recorded as retry/timeout',async()=>{
  const hang=(_url,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason)));
  const q=queue(),log=captureLog();
  const started=Date.now();
  // AbortSignal.timeout timers do not hold the event loop open (a server process stays alive anyway); this one does.
  const alive=setTimeout(()=>{},10000);
  let result;
  // 4100, not 4000: 4000 is exactly the lease threshold (finish reserve 2500 + 1500), so one clock tick made the attempt skip as not_attempted:budget.
  try{result=await deliverClaimAlertNow(claim,env,q.open,describe,hang,{budgetMs:4100})}finally{log.restore();clearTimeout(alive)}
  assert.equal(result,'pending');
  assert.ok(Date.now()-started<3500,'bounded by budget minus the finish reserve');
  const [finish]=finishes(q);
  assert.equal(finish.p_outcome,'retry');assert.equal(finish.p_status,null);assert.equal(finish.p_error,'timeout');
  assert.deepEqual(log.lines.map(l=>JSON.parse(l)),[{event:'claim_alert',claim,step:'send',outcome:'retry',error:'timeout'}]);
});

test('the finish RPC receives the reason; the log line has claim, step, outcome, status and error only',async()=>{
  const q=queue(),log=captureLog();
  try{
    assert.equal(await deliverClaimAlertNow(claim,env,q.open,describe,
      reply({statusCode:401,name:'validation_error',message:'API key is invalid for owner@fixture.invalid'},401)),'pending');
  }finally{log.restore()}
  const [finish]=finishes(q);
  assert.deepEqual({...finish,p_lease:undefined},{p_worker_key:env.RMG_REVIEW_ALERT_DB_KEY,p_claim:claim,p_lease:undefined,
    p_outcome:'rejected',p_provider:null,p_status:401,p_error:'validation_error'});
  assert.equal(log.lines.length,1);
  assert.deepEqual(JSON.parse(log.lines[0]),{event:'claim_alert',claim,step:'send',outcome:'rejected',status:401,error:'validation_error'});
  for(const secret of ['owner@','alerts@','re_synthetic','d'.repeat(64),'API key is invalid','Evidence'])assert.ok(!log.lines[0].includes(secret),secret);
  // A successful send logs nothing and records status 200 with no reason.
  const ok=queue(),quiet=captureLog();
  try{assert.equal(await deliverClaimAlertNow(claim,env,ok.open,describe,reply({id:RESEND_EXAMPLE_ID})),'sent')}finally{quiet.restore()}
  assert.equal(quiet.lines.length,0);
  assert.deepEqual([finishes(ok)[0].p_outcome,finishes(ok)[0].p_provider,finishes(ok)[0].p_status,finishes(ok)[0].p_error],['sent',RESEND_EXAMPLE_ID,200,null]);
});

test('before migration 40 is applied the outcome is still recorded with the 5-argument finish',async()=>{
  const q=queue([job()],args=>'p_status' in args?{data:null,error:{code:'PGRST202'}}:{data:true,error:null});
  assert.equal(await deliverClaimAlertNow(claim,env,q.open,describe,reply({id:RESEND_EXAMPLE_ID})),'sent');
  const calls=finishes(q);
  assert.equal(calls.length,2);
  assert.deepEqual(Object.keys(calls[1]).sort(),['p_claim','p_lease','p_outcome','p_provider','p_worker_key']);
});

test('database trouble and an exhausted budget are logged by step and never send',async()=>{
  let sent=0;const transport=async()=>{sent++;return Response.json({id:RESEND_EXAMPLE_ID})};
  const log=captureLog();
  try{
    // Lease error (e.g. the worker key digest is missing): logged with the database code only.
    assert.equal(await deliverClaimAlertNow(claim,env,()=>({rpc:async()=>({data:null,error:{code:'42501',message:'Unauthorized'}})}),describe,transport),'pending');
    // Lease throws (connection timeout).
    assert.equal(await deliverClaimAlertNow(claim,env,()=>({rpc:async()=>{throw new DOMException('t','TimeoutError')}}),describe,transport),'pending');
    // Nothing due for this claim (already sent, or not yet due).
    assert.equal(await deliverClaimAlertNow(claim,env,queue([]).open,describe,transport),'skipped');
    // No time left to send and record: nothing is leased.
    const idle=queue();
    assert.equal(await deliverClaimAlertNow(claim,env,idle.open,describe,transport,{budgetMs:1000}),'pending');
    assert.equal(idle.calls.filter(c=>c.name!=='open').length,0);
    // Finish not acknowledged.
    assert.equal(await deliverClaimAlertNow(claim,env,queue([job()],()=>({data:false,error:null})).open,describe,transport),'pending');
  }finally{log.restore()}
  assert.equal(sent,1,'only the unacknowledged case reached the provider');
  assert.deepEqual(log.lines.map(l=>JSON.parse(l)),[
    {event:'claim_alert',claim,step:'lease',error:'db_42501'},
    {event:'claim_alert',claim,step:'lease',error:'db_timeout'},
    {event:'claim_alert',claim,step:'lease',error:'not_due'},
    {event:'claim_alert',claim,step:'lease',error:'not_attempted:budget'},
    {event:'claim_alert',claim,step:'finish',outcome:'sent',error:'not_acknowledged'},
  ]);
});

test('missing production settings are logged by name, never by value',async()=>{
  const log=captureLog();
  try{
    assert.equal(await deliverClaimAlertNow(claim,{...env,RMG_REVIEW_ALERT_RESEND_API_KEY:''},()=>assert.fail(),describe,()=>assert.fail()),'skipped');
    assert.equal(await deliverClaimAlertNow(claim,{...env,VERCEL_ENV:'preview'},()=>assert.fail(),describe,()=>assert.fail()),'skipped');
    assert.equal(await deliverDueClaimAlerts({...env,RMG_REVIEW_ALERT_DB_KEY:'x'},()=>assert.fail(),describe,()=>assert.fail()),null);
  }finally{log.restore()}
  assert.deepEqual(log.lines.map(l=>JSON.parse(l)),[
    {event:'claim_alert',claim,step:'config',error:'not_attempted:config',setting:'RMG_REVIEW_ALERT_RESEND_API_KEY'},
    {event:'claim_alert',step:'config',error:'not_attempted:config',setting:'RMG_REVIEW_ALERT_DB_KEY'},
  ]);
  // The problem finder agrees with the config check.
  assert.equal(claimAlertConfigProblem(env),null);
  for(const k of Object.keys(env).filter(k=>k!=='RMG_REVIEW_ALERT_JOB_SECRET')){
    const broken={...env,[k]:''};
    assert.equal(claimAlertConfig(broken),null,k);assert.equal(claimAlertConfigProblem(broken),k,k);
  }
  let threw=false;logClaimAlert({claim},()=>{threw=true;throw Error('log down')});assert.ok(threw,'a failing logger is swallowed');
});

test('the admin-load retry delivers at most 5 due alerts; the backup worker still drains 10',async()=>{
  const many=()=>Array.from({length:12},()=>job({claim:randomUUID()}));
  const admin=queue(many());let sent=0;
  const summary=await deliverDueClaimAlerts(env,admin.open,describe,async()=>{sent++;return Response.json({id:randomUUID()})});
  assert.deepEqual(summary,{sent:5,pending:0,failed:false});assert.equal(sent,5);
  assert.ok(admin.calls.filter(c=>c.name==='rmg_lease_claim_alert_v1').every(c=>c.args.p_claim===null));
  const worker=queue(many());let workerSent=0;
  const request=new Request('https://fixture.invalid/api/private/claim-alerts',{method:'POST',headers:{Authorization:'Bearer '+env.RMG_REVIEW_ALERT_JOB_SECRET}});
  assert.equal((await deliverClaimAlerts(request,env,worker.open,describe,async()=>{workerSent++;return Response.json({id:randomUUID()})})).status,204);
  assert.equal(workerSent,10);
});

// ---- status endpoint for the admin claim cards ----
const statusReq=(body,headers={'content-type':'application/json',authorization:'Bearer user-token'})=>
  new Request('https://example.invalid/api/private/claim-alerts/status',{method:'POST',headers,body:JSON.stringify(body)});
function statusDb(result){
  const seen=[];
  return {seen,factory:(url,key,options)=>{seen.push({url,key,options});return {rpc:async(name,args)=>{seen.push({name,args});return result}}}};
}

test('claim alert status: admin-only read through the database, then a retry of due alerts after the response',async()=>{
  const a=randomUUID(),b=randomUUID();
  const db=statusDb({data:[{claim:a,state:'ready',attempts:1,lastStatus:401,lastError:'validation_error',nextAttempt:'x'},
    {claim:b,state:'sent',attempts:1,lastStatus:200,lastError:null},{claim:'bad',state:'sent'},{claim:randomUUID(),state:'weird'}],error:null});
  const scheduled=[];const kick=()=>'kicked';
  const r=await handleClaimAlertStatus(statusReq({claims:[a.toUpperCase(),a,b]}),db.factory,env,task=>scheduled.push(task),kick);
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await r.json(),{alerts:[
    {claim:a,state:'ready',attempts:1,lastStatus:401,lastError:'validation_error'},
    {claim:b,state:'sent',attempts:1,lastStatus:200,lastError:null}]});
  assert.deepEqual(scheduled,[kick],'one retry per page load, scheduled after the response');
  assert.equal(db.seen[0].options.global.headers.Authorization,'Bearer user-token');
  assert.deepEqual(db.seen[1],{name:'rmg_claim_alert_status_v1',args:{p_claims:[a,b]}});

  for(const [req,status] of [
    [statusReq({claims:[a]},{'content-type':'application/json'}),401],
    [statusReq({claims:[]}),400],[statusReq({claims:['nope']}),400],[statusReq({claims:[a],extra:1}),400],
    [statusReq({claims:Array.from({length:101},()=>randomUUID())}),400],
    [statusReq({claims:[a]},{'content-type':'text/plain',authorization:'Bearer t'}),415],
  ]){
    const none=[];
    const res=await handleClaimAlertStatus(req,()=>assert.fail('no database call'),env,t=>none.push(t),kick);
    assert.equal(res.status,status);assert.deepEqual(none,[]);
  }
  // Not a site admin (or not signed in): the database refuses and nothing is retried.
  for(const [result,status] of [[{data:null,error:{code:'42501'}},403],[{data:null,error:{code:'PGRST202'}},503],[{data:{},error:null},503]]){
    const none=[];
    const res=await handleClaimAlertStatus(statusReq({claims:[a]}),statusDb(result).factory,env,t=>none.push(t),kick);
    assert.equal(res.status,status);assert.deepEqual(none,[]);
  }
  // A failing scheduler never breaks the read.
  const res=await handleClaimAlertStatus(statusReq({claims:[a]}),statusDb({data:[],error:null}).factory,env,()=>{throw Error('x')},kick);
  assert.equal(res.status,200);
});

test('the admin card line: sent / waiting to retry (reason) / failed (reason)',()=>{
  const row=o=>parseClaimAlertRow({claim:claim,state:'ready',attempts:1,lastStatus:null,lastError:null,...o});
  assert.equal(claimAlertLabel(row({state:'sent',lastStatus:200})),'Email alert: sent');
  assert.equal(claimAlertLabel(row({attempts:0})),'Email alert: waiting to send');
  assert.equal(claimAlertLabel(row({lastError:'timeout'})),'Email alert: waiting to retry (timeout)');
  assert.equal(claimAlertLabel(row({lastStatus:500,lastError:'application_error'})),'Email alert: waiting to retry (500 application_error)');
  assert.equal(claimAlertLabel(row({lastStatus:429,lastError:'rate_limit_exceeded'})),'Email alert: waiting to retry (429 rate_limit_exceeded)');
  assert.equal(claimAlertLabel(row({})),'Email alert: waiting to retry (no reason recorded)');
  assert.equal(claimAlertLabel(row({lastStatus:401,lastError:'validation_error'})),'Email alert: failed (401 validation_error), retrying');
  assert.equal(claimAlertLabel(row({state:'uncertain'})),'Email alert: failed (no confirmation within 23 hours)');
  assert.equal(claimAlertLabel(row({state:'uncertain',lastError:'network'})),'Email alert: failed (network)');
  assert.equal(claimAlertLabel(null),'Email alert: not queued');
  // Anything outside the stored format is dropped rather than shown.
  assert.equal(parseClaimAlertRow({claim,state:'ready',attempts:1,lastStatus:7,lastError:'owner@x.y'}).lastError,null);
});

test('wiring: the submit route awaits the bounded send in after(); the admin card asks for its alert status',()=>{
  const launch=readFileSync(new URL('../../app/api/launch/route.ts',import.meta.url),'utf8');
  // Migration 70 sends the claimant's "received" email beside it; both are awaited inside the same after().
  assert.match(launch,/claimSubmitted:id=>after\(async\(\)=>\{await Promise\.all\(\[\s*deliverClaimAlertNow\(id,process\.env,createClient,claimAlertListing,fetch,\{budgetMs:25000\}\),/);
  assert.doesNotMatch(launch,/runtime\s*=\s*['"]edge/);
  const status=readFileSync(new URL('../../app/api/private/claim-alerts/status/route.ts',import.meta.url),'utf8');
  assert.match(status,/runtime = 'nodejs'/);assert.match(status,/after\(task\)/);assert.match(status,/\{limit: 5\}/);
  const consoleSrc=readFileSync(new URL('../../components/launch/AdminConsole.tsx',import.meta.url),'utf8');
  assert.match(consoleSrc,/<ClaimAlertStatus claimId=\{item\.id\}\/>/);
  const workflow=readFileSync(new URL('../../.github/workflows/private-claim-alerts.yml',import.meta.url),'utf8');
  assert.match(workflow,/api\/private\/claim-alerts/,'the GitHub schedule stays as the extra backup');
});
