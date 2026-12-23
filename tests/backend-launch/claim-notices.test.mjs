// Migration 70: emails to the guide who made a claim (received, approved, not approved).
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {claimNoticeConfig,claimNoticeMessage,deliverClaimNoticesNow,deliverDueClaimNotices} from '../../lib/claim-alerts/notices.mjs';
import {deliverClaimAlerts} from '../../lib/claim-alerts/delivery.mjs';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';

const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const secret='synthetic-private-job-credential-00070';
const config={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:secret,RMG_REVIEW_ALERT_OWNER_EMAIL:'owner@fixture.invalid',
  RMG_REVIEW_ALERT_FROM:'Rate Your Guide <alerts@fixture.invalid>',RMG_REVIEW_ALERT_RESEND_API_KEY:'synthetic-provider',
  RMG_REVIEW_ALERT_DB_KEY:'d'.repeat(64),NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-public',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',
  RMG_PUBLIC_PRIVACY_EMAIL:'help@fixture.invalid'};
const claim=randomUUID(),provider=randomUUID();
const job=(overrides={})=>({notice:randomUUID(),claim,lease:randomUUID(),kind:'received',to:'pat@guide.invalid',guide:'Registry Name',
  listing:{jurisdiction:'OR',source:'OG.9999001'},...overrides});
const describe=()=>({name:'Pat Guide',path:'/guides/og-9999001'});
// A stand-in database: hands out the given jobs to the notice lease, records every call.
function queue(jobs=[job()],ack=true,leaseError=null){
  const calls=[],db={rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='rmg_lease_claim_notice_v1')return leaseError?{data:null,error:leaseError}:{data:jobs.shift()??null,error:null};
    if(name==='rmg_lease_claim_alert_v1')return {data:null,error:null};
    assert.equal(name,'rmg_finish_claim_notice_v1');return {data:ack,error:null};
  }};
  return {calls,open:(...args)=>{calls.push({name:'open',args});return db}};
}
const finishes=q=>q.calls.filter(c=>c.name==='rmg_finish_claim_notice_v1').map(c=>c.args);
const accepted=async()=>Response.json({id:provider});
const capture=sent=>async(url,options)=>{sent.push({url,options,body:JSON.parse(options.body)});return accepted()};
const quiet=async run=>{const logged=[],original=console.error;console.error=line=>logged.push(JSON.parse(line));try{await run()}finally{console.error=original}return logged};

test('each kind says what happened in plain words, links the listing, and never carries an address or a moderator note',()=>{
  const received=claimNoticeMessage(job(),describe,{canReply:true});
  assert.equal(received.subject,'We received your claim for Pat Guide');
  assert.match(received.text,/A person checks every claim before it is approved/);
  assert.match(received.text,/we will email you at this address as soon as it is decided/);
  assert.match(received.text,/https:\/\/rateyourguide\.com\/guides\/og-9999001/);
  assert.match(received.text,/Questions\? Reply to this email\./);

  const approved=claimNoticeMessage(job({kind:'approved'}),describe,{canReply:true,tripRequests:true});
  assert.equal(approved.subject,'Your claim for Pat Guide is approved');
  assert.match(approved.text,/sign in with this email address and open your listing: https:\/\/rateyourguide\.com\/guides\/og-9999001/);
  assert.match(approved.text,/Turn on "Receive trip requests"/);assert.match(approved.text,/off until you turn it on/);
  // The trip request line only appears while the feature is on.
  assert.doesNotMatch(claimNoticeMessage(job({kind:'approved'}),describe).text,/trip request/i);

  const denied=claimNoticeMessage(job({kind:'denied'}),describe,{canReply:true});
  assert.equal(denied.subject,'About your claim for Pat Guide');
  assert.match(denied.text,/We could not approve your claim/);assert.match(denied.text,/reply to this email with something that shows it/);
  // Without a Reply-To nobody is told to reply.
  for(const kind of ['received','approved','denied'])assert.doesNotMatch(claimNoticeMessage(job({kind}),describe).text,/reply/i,kind);

  for(const message of [received,approved,denied]){
    assert.ok(!/@/.test(message.text+message.subject),'no email address in the message');
    assert.ok(!/[\r\n]/.test(message.subject));
    assert.ok(!/[—–]/.test(message.text+message.subject));
  }
  // Header injection and fallbacks: control characters never reach the subject; an unknown listing still reads well.
  const odd=claimNoticeMessage(job({guide:'Bad\r\nBcc: x@y.z'}),()=>{throw Error('lookup failed')});
  assert.equal(odd.subject,'We received your claim for Bad Bcc: x@y.z');
  const bare=claimNoticeMessage(job({guide:null,kind:'approved'}),()=>({path:'javascript:alert(1)'}));
  assert.equal(bare.subject,'Your claim for your listing is approved');assert.doesNotMatch(bare.text,/javascript/);
  assert.equal(claimNoticeMessage(job({kind:'revoked'}),describe),null);
  assert.equal(claimNoticeMessage(null,describe),null);
});

test('settings: the owner-alert settings plus a reply address; production only',()=>{
  assert.deepEqual(claimNoticeConfig(config),{to:'owner@fixture.invalid',from:'Rate Your Guide <alerts@fixture.invalid>',resendKey:'synthetic-provider',
    dbKey:'d'.repeat(64),url:'https://db.invalid',key:'synthetic-public',replyTo:'help@fixture.invalid',tripRequests:false});
  assert.equal(claimNoticeConfig({...config,RMG_CLAIM_NOTICE_REPLY_TO:' Claims <claims@fixture.invalid> '}).replyTo,'claims@fixture.invalid');
  assert.equal(claimNoticeConfig({...config,RMG_PUBLIC_PRIVACY_EMAIL:'a@b.c, d@e.f'}).replyTo,null);
  assert.equal(claimNoticeConfig({...config,RMG_PUBLIC_PRIVACY_EMAIL:undefined}).replyTo,null);
  assert.equal(claimNoticeConfig({...config,RMG_TRIP_REQUESTS_ENABLED:'true'}).tripRequests,true);
  assert.equal(claimNoticeConfig({...config,VERCEL_ENV:'preview'}),null);
  assert.equal(claimNoticeConfig({...config,RMG_REVIEW_ALERT_RESEND_API_KEY:''}),null);
});

test('after a submit: one email to the claimant, with its own idempotency key and reply address, recorded as sent',async()=>{
  const first=job(),q=queue([first]),sent=[];
  assert.equal(await deliverClaimNoticesNow(claim,config,q.open,describe,capture(sent)),'sent');
  assert.equal(sent.length,1);
  const [{url,options,body}]=sent;
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(options.headers['Idempotency-Key'],'guide-claim-notice/'+first.notice);
  assert.deepEqual(Object.keys(body).sort(),['from','reply_to','subject','text','to']);
  assert.deepEqual(body.to,['pat@guide.invalid']);assert.deepEqual(body.reply_to,['help@fixture.invalid']);
  assert.equal(body.from,'Rate Your Guide <alerts@fixture.invalid>');
  assert.equal(body.subject,'We received your claim for Pat Guide');
  assert.ok(!JSON.stringify(body).includes('owner@fixture.invalid'),'the site owner\'s address is never put in a claimant email');
  const leases=q.calls.filter(c=>c.name==='rmg_lease_claim_notice_v1');
  assert.deepEqual(leases[0].args,{p_worker_key:config.RMG_REVIEW_ALERT_DB_KEY,p_claim:claim});
  assert.equal(leases.length,2,'it asks again and stops when nothing else is due for this claim');
  assert.deepEqual(finishes(q),[{p_worker_key:config.RMG_REVIEW_ALERT_DB_KEY,p_notice:first.notice,p_lease:first.lease,p_outcome:'sent',p_provider:provider,p_status:200,p_error:null}]);
  assert.equal(q.calls[0].args[1],'synthetic-public','the worker uses the publishable key, never a service key');
});

test('after a decision: a stale "received" notice is skipped and the decision is still sent in the same run',async()=>{
  const decided=job({kind:'approved'}),q=queue([{outcome:'suppressed'},decided]),sent=[];
  assert.equal(await deliverClaimNoticesNow(claim,{...config,RMG_TRIP_REQUESTS_ENABLED:'true'},q.open,describe,capture(sent)),'sent');
  assert.equal(sent.length,1);assert.equal(sent[0].body.subject,'Your claim for Pat Guide is approved');
  assert.match(sent[0].body.text,/Receive trip requests/);
  assert.equal(finishes(q)[0].p_notice,decided.notice);
  // Both still due: both go out, each with its own key.
  const a=job(),b=job({kind:'denied'}),both=queue([a,b]),keys=[];
  assert.equal(await deliverClaimNoticesNow(claim,config,both.open,describe,async(_u,o)=>{keys.push(o.headers['Idempotency-Key']);return accepted()}),'sent');
  assert.deepEqual(keys,['guide-claim-notice/'+a.notice,'guide-claim-notice/'+b.notice]);
});

test('nothing is sent without settings, outside production, for a bad id, or to anything but one plain address',async()=>{
  let touched=false;const touch=()=>{touched=true;throw Error('must not be called')};
  for(const change of [{RMG_REVIEW_ALERT_FROM:''},{RMG_REVIEW_ALERT_RESEND_API_KEY:''},{RMG_REVIEW_ALERT_DB_KEY:'short'},{NEXT_PUBLIC_SUPABASE_URL:''},{VERCEL_ENV:'preview'}]){
    const logged=await quiet(async()=>{
      assert.equal(await deliverClaimNoticesNow(claim,{...config,...change},touch,describe,touch),'skipped');
      assert.equal(await deliverDueClaimNotices({...config,...change},touch,describe,touch),null);
    });
    for(const entry of logged)assert.equal(entry.event,'claim_notice');
  }
  assert.equal(await deliverClaimNoticesNow('not-a-uuid',config,touch,describe,touch),'skipped');
  assert.equal(touched,false);
  for(const to of [null,'','a@b.c, d@e.f','Pat <pat@guide.invalid>','pat@guide.invalid\nBcc: x@y.z','no-at-sign']){
    const q=queue([job({to})]);let sent=0;
    const logged=await quiet(async()=>{assert.equal(await deliverClaimNoticesNow(claim,config,q.open,describe,async()=>{sent++;return accepted()}),'pending')});
    assert.equal(sent,0,String(to));
    assert.equal(finishes(q)[0].p_outcome,'retry');assert.equal(finishes(q)[0].p_error,'not_attempted:recipient');
    assert.ok(!JSON.stringify(logged).includes('@'),'a log line never holds an address');
    assert.deepEqual(logged.map(e=>[e.event,e.step,e.error]),[['claim_notice','send','not_attempted:recipient']]);
    assert.ok(logged[0].notice&&logged[0].claim===claim);
  }
  // An unknown kind from the database is not sent either.
  const odd=queue([job({kind:'revoked'})]);
  await quiet(async()=>{assert.equal(await deliverClaimNoticesNow(claim,config,odd.open,describe,touch),'pending')});
  assert.equal(finishes(odd)[0].p_error,'not_attempted:message');
});

test('a provider failure leaves the notice queued with its reason; the retry reuses the same key',async()=>{
  const first=job({kind:'denied'}),q=queue([first]);
  const logged=await quiet(async()=>{
    assert.equal(await deliverClaimNoticesNow(claim,config,q.open,describe,async()=>Response.json({statusCode:429,name:'rate_limit_exceeded'},{status:429})),'pending');
  });
  assert.deepEqual(finishes(q).map(f=>[f.p_outcome,f.p_status,f.p_error,f.p_provider]),[['rejected',429,'rate_limit_exceeded',null]]);
  assert.deepEqual(logged,[{event:'claim_notice',claim,notice:first.notice,step:'send',outcome:'rejected',status:429,error:'rate_limit_exceeded'}]);
  const retry=queue([{...first,lease:randomUUID()}]),keys=[];
  const summary=await deliverDueClaimNotices(config,retry.open,describe,async(_u,o)=>{keys.push(o.headers['Idempotency-Key']);return accepted()});
  assert.deepEqual(summary,{sent:1,pending:0,failed:false});assert.deepEqual(keys,['guide-claim-notice/'+first.notice]);
  assert.equal(retry.calls.find(c=>c.name==='rmg_lease_claim_notice_v1').args.p_claim,null,'the backup worker takes the oldest due notice of any claim');
  // An unacknowledged finish or a lease error is never reported as success.
  await quiet(async()=>{
    assert.deepEqual(await deliverDueClaimNotices(config,queue([job()],false).open,describe,accepted),{sent:0,pending:0,failed:true});
    assert.deepEqual(await deliverDueClaimNotices(config,queue([],true,{code:'42501'}).open,describe,accepted),{sent:0,pending:0,failed:true});
    assert.deepEqual(await deliverDueClaimNotices(config,queue([{outcome:'uncertain'}]).open,describe,accepted),{sent:0,pending:0,failed:true});
  });
});

test('before migration 70 is applied there is simply nothing to send, and the backup worker stays green',async()=>{
  const missing={code:'PGRST202'},q=queue([],true,missing);
  const logged=await quiet(async()=>{
    assert.equal(await deliverClaimNoticesNow(claim,config,q.open,describe,accepted),'skipped');
    assert.deepEqual(await deliverDueClaimNotices(config,queue([],true,missing).open,describe,accepted),{sent:0,pending:0,failed:false});
  });
  assert.deepEqual(logged,[]);
  const request=()=>new Request('https://fixture.invalid/api/private/claim-alerts',{method:'POST',headers:{Authorization:'Bearer '+secret}});
  const drain=open=>[budgetMs=>deliverDueClaimNotices(config,open,describe,accepted,{limit:10,budgetMs})];
  assert.equal((await deliverClaimAlerts(request(),config,queue([],true,missing).open,describe,accepted,drain(queue([],true,missing).open))).status,204);
});

test('the scheduled worker drains claimant notices in the same run and answers 503 while any is left',async()=>{
  const request=()=>new Request('https://fixture.invalid/api/private/claim-alerts',{method:'POST',headers:{Authorization:'Bearer '+secret}});
  const drain=(open,transport)=>[budgetMs=>{assert.ok(budgetMs>20000&&budgetMs<=50000);return deliverDueClaimNotices(config,open,describe,transport,{limit:10,budgetMs})}];
  const a=job(),b=job({claim:randomUUID(),kind:'approved'}),q=queue([a,{outcome:'suppressed'},b]),sent=[];
  assert.equal((await deliverClaimAlerts(request(),config,queue([]).open,describe,accepted,drain(q.open,capture(sent)))).status,204);
  assert.deepEqual(sent.map(s=>s.body.subject),['We received your claim for Pat Guide','Your claim for Pat Guide is approved']);
  await quiet(async()=>{
    const failing=async()=>Response.json({name:'internal_server_error'},{status:500});
    assert.equal((await deliverClaimAlerts(request(),config,queue([]).open,describe,accepted,drain(queue([job()]).open,failing))).status,503);
    assert.equal((await deliverClaimAlerts(request(),config,queue([]).open,describe,accepted,[()=>null])).status,503);
    assert.equal((await deliverClaimAlerts(request(),config,queue([]).open,describe,accepted,[()=>{throw Error('boom')}])).status,503);
  });
  // The secret is still required before anything runs.
  let ran=false;
  const open=new Request('https://fixture.invalid/api/private/claim-alerts',{method:'POST'});
  assert.equal((await deliverClaimAlerts(open,config,queue([]).open,describe,accepted,[()=>{ran=true;return null}])).status,404);
  assert.equal(ran,false);
});

// ---- launch handler: a committed claim decision triggers the claimant email ----
const env={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public-test',RMG_CLAIMS_ENABLED:'true',RMG_LAUNCH_ENABLED:'true'};
const launchReq=body=>new Request('https://example.invalid/api/launch',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer token'},body:JSON.stringify(body)});
function backend(rpcResult,error=null){
  const client={auth:{getUser:async()=>({data:{user:{id:'u',email_confirmed_at:'2026-01-01',is_anonymous:false}},error:null})},
    rpc:async name=>name==='is_site_admin'?{data:true,error:null}:error?{data:null,error}:{data:rpcResult,error:null}};
  return ()=>client;
}
const run=(body,factory,hooks)=>handleLaunch(launchReq(body),factory,env,undefined,undefined,[],new Map(),hooks);

test('a committed claim decision calls the hook once; a refused decision, another queue or a hook failure does not',async()=>{
  const id='00000000-0000-0000-0000-0000000000AA'.toLowerCase(),seen=[],hooks={claimDecided:x=>seen.push(x)};
  for(const approve of [true,false]){
    const r=await run({operation:'operator_decide',kind:'claim',id:id.toUpperCase(),approve,reason:approve?'':'Could not verify'},backend({id,status:approve?'approved':'denied'}),hooks);
    assert.equal(r.status,200);assert.deepEqual(await r.json(),{id,status:approve?'approved':'denied'});
  }
  assert.deepEqual(seen,[id,id]);
  // The database refused it (no longer pending, not an admin): no email is scheduled.
  const refused=await run({operation:'operator_decide',kind:'claim',id,approve:true,reason:''},backend(null,{code:'42501',message:'Not authorized'}),hooks);
  assert.notEqual(refused.status,200);
  // Review decisions never touch the claim hook; a blank rejection never reaches the database.
  await run({operation:'operator_decide',kind:'review',id,approve:true,reason:''},backend({id,status:'published'}),hooks);
  assert.equal((await run({operation:'operator_decide',kind:'claim',id,approve:false,reason:' '},backend({id,status:'denied'}),hooks)).status,400);
  assert.deepEqual(seen,[id,id]);
  const logged=await quiet(async()=>{
    const r=await run({operation:'operator_decide',kind:'claim',id,approve:true,reason:''},backend({id,status:'approved'}),{claimDecided:()=>{throw Error('mail down')}});
    assert.equal(r.status,200);assert.deepEqual(await r.json(),{id,status:'approved'});
  });
  assert.deepEqual(logged,[{event:'claim_notice',claim:id,step:'schedule',error:'exception'}]);
  assert.equal((await run({operation:'operator_decide',kind:'claim',id,approve:true,reason:''},backend({id,status:'approved'}))).status,200,'no hooks is fine');
});

test('wiring: submit and decide both schedule the claimant email; the backup worker and the admin load drain it',()=>{
  const launch=read('app/api/launch/route.ts');
  assert.match(launch,/claimSubmitted:id=>after\(async\(\)=>\{await Promise\.all\(\[\s*deliverClaimAlertNow\([^)]*\),\s*deliverClaimNoticesNow\(/);
  assert.match(launch,/claimDecided:id=>after\(async\(\)=>\{await deliverClaimNoticesNow\(id,process\.env,createClient,claimAlertListing,fetch,\{budgetMs:25000\}\)\}\)/);
  assert.match(read('app/api/private/claim-alerts/route.ts'),/deliverClaimAlerts\(request, process\.env, createClient, claimAlertListing, fetch,\s*\[\(budgetMs: number\) => deliverDueClaimNotices\(/);
  assert.match(read('app/api/private/claim-alerts/status/route.ts'),/await deliverDueClaimNotices\(process\.env, createClient, claimAlertListing, fetch, \{limit: 5\}\)/);
  assert.match(read('scripts/build-production.sh'),/tests\/backend-launch\/claim-notices\.test\.mjs/);
});

test('migration 70: private queue with no contact details, queued by trigger, worker-key only, with a dry run',()=>{
  const sql=read('supabase/review-candidates/70-claim-notices.sql');
  const table=sql.slice(sql.indexOf('CREATE TABLE rmg_private.claim_notices_v1'),sql.indexOf('CREATE INDEX'));
  assert.doesNotMatch(table,/\bemail\b|\baddress\b|claimant/);
  assert.match(table,/UNIQUE \(claim_id, kind\)/);
  assert.match(sql,/ALTER TABLE rmg_private\.claim_notices_v1 ENABLE ROW LEVEL SECURITY;\s*REVOKE ALL ON rmg_private\.claim_notices_v1 FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(sql,/AFTER INSERT ON public\.guide_claims\s+FOR EACH ROW WHEN \(NEW\.status = 'pending'\)/);
  assert.match(sql,/AFTER UPDATE OF status ON public\.guide_claims\s+FOR EACH ROW WHEN \(OLD\.status = 'pending' AND NEW\.status IN \('approved','denied'\)\)/);
  assert.equal(sql.match(/PERFORM rmg_private\.require_claim_alert_worker_v1\(p_worker_key\);/g).length,2,'lease and finish both need the worker key');
  assert.match(sql,/u\.email_confirmed_at IS NOT NULL\s+AND u\.is_anonymous IS NOT TRUE AND u\.deleted_at IS NULL/);
  assert.equal(sql.match(/SECURITY DEFINER SET search_path = ''/g).length,3);
  assert.doesNotMatch(sql,/INSERT INTO rmg_private\.claim_notices_v1[^;]*SELECT/i,'existing claims are not backfilled');
  const dry=read('supabase/review-candidates/70-test.sql');
  assert.ok(dry.includes(sql.trim()),'the dry run installs exactly this migration');
  assert.match(dry,/^BEGIN;$/m);assert.match(dry,/^ROLLBACK;\s*$/m);
  assert.match(dry,/RAISE EXCEPTION 'DRY RUN OK: migration 70 assertions passed \(rolled back\)'/);
});
