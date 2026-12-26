// Read-only website billing snapshot on /admin: founding spots, active subscriptions, and follow-up rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {billingLiveMode,handleAdminWebsiteBilling,needsAttention,parseBilling,splitSubscriptions} from '../lib/admin-website-billing.mjs';

const require=createRequire(import.meta.url),ts=require('typescript');
const read=path=>readFileSync(path,'utf8');
const tick=()=>new Promise(resolve=>setTimeout(resolve,1));
function find(node,predicate){
  if(!node||typeof node!=='object')return;
  if(predicate(node))return node;
  for(const child of [node.props?.children].flat(Infinity)){const found=find(child,predicate);if(found)return found}
}
function findAll(node,predicate,out=[]){
  if(!node||typeof node!=='object')return out;
  if(predicate(node))out.push(node);
  for(const child of [node.props?.children].flat(Infinity))findAll(child,predicate,out);
  return out;
}
const textOf=node=>node==null||typeof node==='boolean'?'':typeof node!=='object'?String(node):[node.props?.children].flat(Infinity).map(textOf).join('');
const compile=(path,imports,globals={})=>{
  const exports={},code=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>imports[name]??require(name),...globals});
  return exports;
};

const active={id:'20000000-0000-4000-8000-000000000001',businessName:'River Guide Co',state:'OR',requestStatus:'live',
  plan:'starter',billing:'monthly',status:'active',active:true,terminal:false,currentPeriodEnd:'2027-01-15T00:00:00.000Z',
  paidAt:'2026-12-15T00:00:00.000Z',foundingGuide:true,email:'guide@example.invalid'};
const trial={...active,id:'20000000-0000-4000-8000-000000000002',businessName:'Trial Charters',status:'trialing',billing:'annual'};
const pastDue={...active,id:'20000000-0000-4000-8000-000000000003',businessName:'Late Pay LLC',status:'past_due',active:false,foundingGuide:false};
const canceled={...active,id:'20000000-0000-4000-8000-000000000004',businessName:'Closed Shop',status:'canceled',active:false,
  terminal:true,requestStatus:'live',foundingGuide:false};
const incomplete={...active,id:'20000000-0000-4000-8000-000000000005',businessName:'Unfinished Inc',status:'incomplete',active:false,
  requestStatus:'building',foundingGuide:false,paidAt:null};
const raw={liveMode:false,founding:{cap:10,used:3,left:7},subscriptions:[pastDue,canceled,incomplete,active,trial]};

test('parser keeps founding counts and subscription fields, and rejects Stripe ids or a broken snapshot',()=>{
  const parsed=parseBilling({...raw,secret:'nope',subscriptions:[{...active,stripeSubscriptionId:'sub_secret',customerId:'cus_secret'}]});
  assert.equal(parsed.founding.used,3);assert.equal(parsed.founding.left,7);assert.equal(parsed.founding.cap,10);
  assert.equal(parsed.subscriptions[0].businessName,'River Guide Co');
  assert.equal('stripeSubscriptionId' in parsed.subscriptions[0],false);
  assert.equal(parseBilling({...raw,founding:{cap:10,used:3,left:6}}),null);
  assert.equal(parseBilling({...raw,subscriptions:[{...active,id:'nope'}]}),null);
  assert.equal(parseBilling({liveMode:false}),null);
});

test('past-due, canceled, incomplete, and unconfirmed access are follow-up; trialing with access stays active',()=>{
  assert.equal(needsAttention(pastDue),true);
  assert.equal(needsAttention(canceled),true);
  assert.equal(needsAttention(incomplete),true);
  assert.equal(needsAttention({...active,active:false}),true);
  assert.equal(needsAttention(active),false);
  assert.equal(needsAttention(trial),false);
  const split=splitSubscriptions(parseBilling(raw).subscriptions);
  assert.deepEqual(split.attention.map(row=>row.businessName),['Late Pay LLC','Closed Shop','Unfinished Inc']);
  assert.deepEqual(split.active.map(row=>row.businessName),['River Guide Co','Trial Charters']);
});

test('billing mode follows checkout when configured, and otherwise uses the production site',()=>{
  assert.equal(billingLiveMode({RMG_PREMIUM_STRIPE_MODE:'test'}),false);
  assert.equal(billingLiveMode({VERCEL_ENV:'production',NEXT_PUBLIC_SITE_URL:'https://rateyourguide.com'}),true);
});

test('the admin billing route needs a token, uses the admin token (not a service key), and maps database errors',async()=>{
  const req=(headers={},body='',method='POST')=>new Request('https://x.invalid/api/admin-website-billing',{method,headers,...(method==='GET'?{}:{body})});
  const env={NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'pub',
    SUPABASE_SERVICE_ROLE_KEY:'never-used',RMG_PREMIUM_STRIPE_MODE:'test'};
  let seen;const client=result=>(url,key,options)=>({rpc:async(name,args)=>{seen={url,key,auth:options.global.headers.Authorization,name,args};return result}});
  assert.equal((await handleAdminWebsiteBilling(req(),client({}),env)).status,401);
  assert.equal((await handleAdminWebsiteBilling(req({},'','GET'),client({}),env)).status,405);
  let r=await handleAdminWebsiteBilling(req({authorization:'Bearer t1'}),client({data:raw,error:null}),env);
  assert.equal(r.status,200);
  assert.deepEqual(seen,{url:'https://db.invalid',key:'pub',auth:'Bearer t1',name:'rmg_admin_website_billing_v1',args:{p_live_mode:false}});
  assert.equal((await r.json()).billing.founding.left,7);
  assert.equal(r.headers.get('cache-control'),'private, no-store');
  assert.equal((await handleAdminWebsiteBilling(req({authorization:'Bearer t1'},'{"other":1}'),client({}),env)).status,400);
  r=await handleAdminWebsiteBilling(req({authorization:'Bearer t1'}),client({data:null,error:{code:'42501'}}),env);assert.equal(r.status,403);
  r=await handleAdminWebsiteBilling(req({authorization:'Bearer t1'}),client({data:null,error:{code:'PGRST202'}}),env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'not_installed');
});

function harness({response=()=>Response.json({billing:raw})}={}){
  let cursor=0,effects=[];const cells=[],calls=[];
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;return [cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value}]},
    useEffect(fn,deps){const i=cursor++;const same=cells[i]&&deps.every((d,j)=>Object.is(d,cells[i][j]));if(!same){cells[i]=deps;effects.push(fn)}},
  };
  const mod=compile('components/launch/AdminWebsiteBilling.tsx',{react,'@/lib/admin-website-billing.mjs':{parseBilling,splitSubscriptions}},{
    fetch:async(url,init)=>{calls.push({url,init});return response(url,init)},JSON,Response});
  const props={epoch:1,getAccessToken:async()=>'synthetic-admin-token'};
  const render=()=>{cursor=0;effects=[];return mod.default(props)};
  async function settle(){for(let i=0;i<5;i++){render();const run=[...effects];run.forEach(fn=>fn());await tick();await tick();if(!run.length)return render()}return render()}
  return {settle,calls};
}

test('the billing panel shows founding spots, active rows, and highlights follow-up subscriptions',async()=>{
  const h=harness();const tree=await h.settle();
  assert.equal(textOf(find(tree,n=>n.type==='h2')).includes('Website billing'),true);
  assert.match(textOf(find(tree,n=>n.props?.role==='status')),/3 of 10 founding spots used · 7 remaining · 2 active · 3 need follow-up/);
  const cards=findAll(tree,n=>typeof n.props?.className==='string'&&n.props.className.includes('admin-billing-card'));
  assert.equal(cards.length,5);
  assert.deepEqual(cards.map(card=>card.props.className.includes('needs-attention')),[true,true,true,false,false]);
  assert.match(textOf(cards[0]),/Late Pay LLC/);
  assert.match(textOf(cards[0]),/Payment failed/);
  assert.match(textOf(cards[1]),/unpublish or follow up/);
  assert.match(textOf(cards[3]),/River Guide Co/);
  assert.match(textOf(cards[3]),/founding guide/);
  assert.match(textOf(cards[4]),/Trial ends/);
  assert.equal(h.calls[0].url,'/api/admin-website-billing');
  assert.equal(h.calls[0].init.headers.authorization,'Bearer synthetic-admin-token');
});

test('before migration 72 the panel says billing visibility is not on yet',async()=>{
  const tree=await harness({response:()=>Response.json({error:'not_installed'},{status:503})}).settle();
  assert.match(textOf(tree),/Turns on once migration 72 is applied/);
});

test('migration 72 is a site-admin read of existing checkout tables and never grants anon or service_role',()=>{
  const sql=read('supabase/review-candidates/72-admin-website-billing.sql');
  assert.match(sql,/CREATE OR REPLACE FUNCTION public\.rmg_admin_website_billing_v1\(p_live_mode boolean\)/);
  assert.match(sql,/IF auth\.uid\(\) IS NULL OR public\.is_site_admin\(\) IS DISTINCT FROM true THEN/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.rmg_admin_website_billing_v1\(boolean\) FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.rmg_admin_website_billing_v1\(boolean\) TO authenticated;/);
  assert.doesNotMatch(sql,/stripe_subscription_id'|stripe_customer_id/);
  assert.doesNotMatch(sql,/GRANT .* TO (anon|service_role)/);
  const admin=read('components/launch/AdminConsole.tsx');
  assert.match(admin,/<AdminWebsiteBilling /);
  assert.match(admin,/!claimsOnly&&access\.status==='operator'&&<AdminWebsiteBilling /);
  for(const page of ['app/page.tsx','app/for-guides/page.tsx'])
    assert.doesNotMatch(read(page),/AdminWebsiteBilling|admin-website-billing/);
});
