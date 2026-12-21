// Patch 42: RMG_REVIEW_ALERT_* values pasted with surrounding whitespace, or in `Name <addr>` form, still work in both
// the claim-alert and review-alert paths; anything else is rejected and logged by setting name only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {alertAddress,alertSettings} from '../../lib/alert-env.mjs';
import {claimAlertConfig,claimAlertConfigProblem,deliverClaimAlertNow,deliverClaimAlerts} from '../../lib/claim-alerts/delivery.mjs';
import {deliverReviewAlerts} from '../../lib/review-alerts/delivery.mjs';

const secret='synthetic-private-job-credential-00042';
const env={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:secret,RMG_REVIEW_ALERT_OWNER_EMAIL:'owner@fixture.invalid',
  RMG_REVIEW_ALERT_FROM:'alerts@fixture.invalid',RMG_REVIEW_ALERT_RESEND_API_KEY:'re_synthetic',RMG_REVIEW_ALERT_DB_KEY:'d'.repeat(64),
  NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-public'};
// Every value as a dashboard paste might leave it.
const pasted={...env,RMG_REVIEW_ALERT_OWNER_EMAIL:' Owner Name <Owner@Fixture.Invalid>\r\n',RMG_REVIEW_ALERT_FROM:'Rate Your Guide <alerts@fixture.invalid>\n',
  RMG_REVIEW_ALERT_RESEND_API_KEY:'re_synthetic \n',RMG_REVIEW_ALERT_DB_KEY:'\t'+'d'.repeat(64)+'\r\n',RMG_REVIEW_ALERT_JOB_SECRET:secret+'\n'};
const garbage=['','   \n','a@b.c,d@e.f','x@fixture.invalid\nBcc:y@z.io','Name <x@fixture.invalid> trailing','Name <not an address>',
  'Na<me <x@fixture.invalid>','"Unclosed <x@fixture.invalid>','<x@fixture.invalid','Name <x@fixture.invalid>, Other <y@fixture.invalid>',
  'Bad‮Name <x@fixture.invalid>','x@fixture.invalid>'];

test('addresses: bare or display form, trimmed; anything else is null',()=>{
  assert.deepEqual(alertAddress('owner@fixture.invalid '),{address:'owner@fixture.invalid',display:'owner@fixture.invalid'});
  assert.deepEqual(alertAddress('owner@fixture.invalid\r\n'),{address:'owner@fixture.invalid',display:'owner@fixture.invalid'});
  assert.deepEqual(alertAddress('Rate Your Guide <alerts@Fixture.INVALID>'),{address:'alerts@Fixture.INVALID',display:'Rate Your Guide <alerts@Fixture.INVALID>'});
  assert.deepEqual(alertAddress('"Guide, Alerts" <a@fixture.invalid>'),{address:'a@fixture.invalid',display:'"Guide, Alerts" <a@fixture.invalid>'});
  assert.deepEqual(alertAddress(' <a@fixture.invalid> '),{address:'a@fixture.invalid',display:'a@fixture.invalid'});
  for(const value of [...garbage,undefined,null,42,'a'.repeat(250)+'@fixture.invalid'])assert.equal(alertAddress(value),null,String(value));
});

test('claim alerts: pasted whitespace and display names are accepted; to is bare, from keeps its name',async()=>{
  assert.equal(claimAlertConfigProblem(pasted),null);
  const config=claimAlertConfig(pasted);
  assert.deepEqual({to:config.to,from:config.from,resendKey:config.resendKey,dbKey:config.dbKey},
    {to:'Owner@Fixture.Invalid',from:'Rate Your Guide <alerts@fixture.invalid>',resendKey:'re_synthetic',dbKey:'d'.repeat(64)});
  const claim=randomUUID(),lease=randomUUID(),id=randomUUID(),sent=[],calls=[];
  const db={rpc:async(name,args)=>{calls.push({name,args});
    return name==='rmg_lease_claim_alert_v1'?{data:{claim,lease,guide:'OG.1',claimant:'Pat',business:'',evidence:'',submitted:null},error:null}:{data:true,error:null};}};
  const result=await deliverClaimAlertNow(claim,pasted,()=>db,()=>null,async(url,options)=>{sent.push(options);return Response.json({id})});
  assert.equal(result,'sent');
  const body=JSON.parse(sent[0].body);
  assert.deepEqual(body.to,['Owner@Fixture.Invalid']);assert.equal(body.from,'Rate Your Guide <alerts@fixture.invalid>');
  assert.equal(sent[0].headers.Authorization,'Bearer re_synthetic');
  assert.ok(calls.every(c=>c.args.p_worker_key==='d'.repeat(64)));
  // The backup worker accepts the secret even though the stored value ends in a newline.
  const worker=await deliverClaimAlerts(new Request('https://fixture.invalid/api/private/claim-alerts',{method:'POST',headers:{Authorization:'Bearer '+secret}}),
    pasted,()=>({rpc:async()=>({data:null,error:null})}),()=>null,()=>assert.fail('nothing is due'));
  assert.equal(worker.status,204);
});

test('claim alerts: garbage is rejected and the log names only the setting, never the value',async()=>{
  for(const [setting,value] of [['RMG_REVIEW_ALERT_RESEND_API_KEY','broken paste'],['RMG_REVIEW_ALERT_RESEND_API_KEY','x'.repeat(513)],
    ...garbage.map(v=>['RMG_REVIEW_ALERT_OWNER_EMAIL',v]),...garbage.map(v=>['RMG_REVIEW_ALERT_FROM',v]),
    ['RMG_REVIEW_ALERT_RESEND_API_KEY',' \r\n'],['RMG_REVIEW_ALERT_DB_KEY','d'.repeat(63)+' x']]){
    const broken={...env,[setting]:value};
    assert.equal(claimAlertConfig(broken),null,setting+' '+JSON.stringify(value));assert.equal(claimAlertConfigProblem(broken),setting);
    const lines=[],original=console.error;console.error=line=>lines.push(line);
    try{assert.equal(await deliverClaimAlertNow(randomUUID(),broken,()=>assert.fail(),()=>null,()=>assert.fail()),'skipped');}finally{console.error=original}
    assert.equal(lines.length,1);const entry=JSON.parse(lines[0]);
    assert.equal(entry.setting,setting);assert.equal(entry.error,'not_attempted:config');
    if(value.trim())assert.ok(!lines[0].includes(value.trim()),'the value is never logged');
  }
});

test('review alerts: same trimming and display form; garbage still answers 503 without leasing',async()=>{
  const review=randomUUID(),lease=randomUUID(),id=randomUUID(),sent=[],calls=[];
  const jobs=[{review,lease,target:{state:'OR',source:'OG.9999003'},authors:[{state:'OR',source:'OG.9999001'}]}];
  const db={rpc:async(name,args)=>{calls.push({name,args});return name==='rmg_lease_review_alert_v1'?{data:jobs.shift()??null}:{data:true};}};
  const request=()=>new Request('https://fixture.invalid/api/private/review-alerts',{method:'POST',headers:{Authorization:'Bearer '+secret}});
  const response=await deliverReviewAlerts(request(),pasted,()=>db,()=>true,async(url,options)=>{sent.push(options);return Response.json({id})});
  assert.equal(response.status,204);assert.equal(sent.length,1);
  const body=JSON.parse(sent[0].body);
  assert.deepEqual(body.to,['Owner@Fixture.Invalid']);assert.equal(body.from,'Rate Your Guide <alerts@fixture.invalid>');
  assert.equal(sent[0].headers.Authorization,'Bearer re_synthetic');
  assert.ok(calls.every(c=>c.args.p_worker_key==='d'.repeat(64)));
  for(const setting of ['RMG_REVIEW_ALERT_OWNER_EMAIL','RMG_REVIEW_ALERT_FROM'])for(const value of garbage){
    const resp=await deliverReviewAlerts(request(),{...env,[setting]:value},()=>assert.fail(),()=>assert.fail(),()=>assert.fail());
    assert.equal(resp.status,503,setting+' '+JSON.stringify(value));
  }
  assert.equal(alertSettings({...env,RMG_REVIEW_ALERT_JOB_SECRET:'  '}).jobSecret,'');
  assert.equal((await deliverReviewAlerts(request(),{...env,RMG_REVIEW_ALERT_JOB_SECRET:' \n'},()=>assert.fail(),()=>assert.fail())).status,404);
});
