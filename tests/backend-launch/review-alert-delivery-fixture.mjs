// Run only from the socket-only disposable PostgreSQL harness, which strips ambient credentials.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {deliverReviewAlerts} from '../../lib/review-alerts/delivery.mjs';

const socket=process.argv[2];
assert.ok(socket?.startsWith('/') && socket.includes('/rmg-guide-offerings.'));
const execute=promisify(execFile);
const sql=async query=>(await execute('psql',['-XAtq','-v','ON_ERROR_STOP=1','-h',socket,'-U','audit_owner','-d','postgres','-c',query])).stdout.trim();
const quoted=value=>value===null?'NULL':"'"+value.replaceAll("'","''")+"'";
const workerKey=randomBytes(32).toString('hex'),scheduler=randomBytes(32).toString('hex');
const db={
  async rpc(name,args){
    assert.equal(args.p_worker_key,workerKey);
    const params=name==='rmg_lease_review_alert_v1'?[workerKey]:[workerKey,args.p_review,args.p_lease,args.p_outcome,args.p_provider];
    assert.ok(['rmg_lease_review_alert_v1','rmg_finish_review_alert_v1'].includes(name));
    const raw=await sql('SET ROLE anon; SELECT to_json(public.'+name+'('+params.map(quoted).join(',')+'));');
    return {data:raw?JSON.parse(raw):null};
  }
};
await sql("UPDATE rmg_private.review_alert_worker_v1 SET key_digest=sha256(convert_to("+quoted(workerKey)+",'UTF8'));");
const inbox=new Map(),attempts=[];
let ambiguousReview;
const env={VERCEL_ENV:'production',RMG_REVIEW_ALERT_JOB_SECRET:scheduler,RMG_REVIEW_ALERT_DB_KEY:workerKey,
  RMG_REVIEW_ALERT_OWNER_EMAIL:'only-owner@fixture.invalid',RMG_REVIEW_ALERT_FROM:'sender@fixture.invalid',
  RMG_REVIEW_ALERT_RESEND_API_KEY:'fixture',NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture'};
const knownSource=source=>source.state==='WA'&&source.source==='wa-910'||source.state==='OR'&&['OG.9999001','OG.9999003'].includes(source.source);
const invoke=()=>deliverReviewAlerts(new Request('https://fixture.invalid/private',{method:'POST',headers:{Authorization:'Bearer '+scheduler}}),
  env,()=>db,(authors,target)=>authors.length===1&&knownSource(authors[0])&&knownSource(target)&&authors[0].state!==target.state,
  async(url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    const key=options.headers['Idempotency-Key'];
    const msg=JSON.parse(options.body);
    assert.deepEqual(msg.to,[env.RMG_REVIEW_ALERT_OWNER_EMAIL]);
    attempts.push(key);
    if(!inbox.has(key)){
      inbox.set(key,{id:randomUUID(),payload:options.body});
      if(inbox.size===1){
        ambiguousReview=key.slice('captain-review/'.length);
        return new Response('Fixture gateway could not confirm acceptance',{status:429});
      }
    }
    assert.equal(inbox.get(key).payload,options.body);
    return Response.json({id:inbox.get(key).id});
  });
const concurrent=await Promise.all([invoke(),invoke()]);
assert.ok(concurrent.some(response=>response.status===503));
assert.equal(await sql("SELECT count(*) FROM rmg_private.captain_review_alerts_v1 WHERE review_id="+
  quoted(ambiguousReview)+" AND state='ready' AND first_attempt IS NOT NULL;"),'1');
await sql("UPDATE rmg_private.captain_review_alerts_v1 SET next_attempt=clock_timestamp() WHERE state='ready';");
assert.equal((await invoke()).status,204);
assert.equal((await invoke()).status,204);
assert.equal(inbox.size,2);
assert.equal(attempts.length,3);
assert.equal(await sql("SELECT count(*) FROM rmg_private.captain_review_alerts_v1 WHERE state='sent';"),'2');
assert.equal(await sql("SELECT count(*) FROM rmg_private.captain_review_alerts_v1 e JOIN public.review_flags f ON f.review_id=e.review_id;"),'0');
console.log('PASS concurrent private worker POSTs and two real OR/WA review publications; two fake inbox messages, three transport attempts, two durable provider receipts, zero review flags.');
