import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleAdminReviews,parseAdminReviews} from '../lib/admin-reviews.mjs';

const env={NEXT_PUBLIC_SUPABASE_URL:'https://x.supabase.co',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'k'};
const row={id:'4dd500fd-d29f-4b1d-a611-3643d3caa5eb',status:'published',quality:5,body:'Great day',createdAt:'2026-12-17T21:05:48.501492+00:00',
  publishedAt:'2026-12-17T21:05:48.501492+00:00',guideName:'Walter Rowe',outfit:'Reel Time',jurisdiction:'OR',sourceId:'OG.0003297'};
const post=(auth)=>new Request('https://x/api/admin-reviews',{method:'POST',headers:auth?{authorization:auth}:{}});
const clientWith=(result,seen=[])=>(_u,_k,opts)=>{seen.push(opts.global.headers.Authorization);return {rpc:async(name,args)=>{seen.push(name,args);return result}}};

test('parse keeps good rows, drops malformed ones, maps profile links', ()=>{
  const out=parseAdminReviews([row,{...row,id:'nope'},{...row,id:'5dd500fd-d29f-4b1d-a611-3643d3caa5eb',quality:9},
    {...row,id:'6dd500fd-d29f-4b1d-a611-3643d3caa5eb',status:'pending',jurisdiction:null,sourceId:null}],(j,s)=>j==='OR'?'/guides/'+s:null);
  assert.equal(out.length,2);
  assert.equal(out[0].profilePath,'/guides/OG.0003297');
  assert.equal(out[1].status,'pending');
  assert.equal(out[1].profilePath,null);
  assert.equal(parseAdminReviews({}),null);
});

test('no token is refused before any database call', async()=>{
  const seen=[];
  const res=await handleAdminReviews(post(),clientWith({data:[]},seen),env,()=>null);
  assert.equal(res.status,401);assert.equal(seen.length,0);
});

test('non-admin gets 403; admin token is forwarded', async()=>{
  const seen=[];
  const denied=await handleAdminReviews(post('Bearer abc'),clientWith({error:{code:'42501'}},seen),env,()=>null);
  assert.equal(denied.status,403);
  assert.equal(seen[0],'Bearer abc');assert.equal(seen[1],'rmg_admin_recent_reviews_v1');
  const ok=await handleAdminReviews(post('Bearer abc'),clientWith({data:[row]}),env,()=>null);
  assert.equal(ok.status,200);
  assert.equal((await ok.json()).reviews[0].guideName,'Walter Rowe');
  assert.equal(ok.headers.get('cache-control'),'no-store');
});

test('missing function reads as not installed; GET refused', async()=>{
  assert.equal((await handleAdminReviews(post('Bearer a'),clientWith({error:{code:'PGRST202'}}),env,()=>null)).status,503);
  assert.equal((await handleAdminReviews(new Request('https://x/',{method:'GET'}),clientWith({}),env,()=>null)).status,405);
});

test('the feed is wired into the admin console only', ()=>{
  const admin=readFileSync(new URL('../components/launch/AdminConsole.tsx',import.meta.url),'utf8');
  assert.match(admin,/<AdminDockTalk /);
  for(const page of ['../app/page.tsx','../app/reviews/page.tsx'])
    assert.doesNotMatch(readFileSync(new URL(page,import.meta.url),'utf8'),/AdminDockTalk|admin-reviews/);
});

test('accounts with more than 2 reviews are flagged; email and counts carried', ()=>{
  const base={id:'4dd500fd-d29f-4b1d-a611-3643d3caa5eb',status:'published',quality:4,body:null,createdAt:'2026-12-17T21:05:48Z',publishedAt:null,guideName:'A'};
  const [two,three,bad]=parseAdminReviews([
    {...base,authorEmail:'a@x.com',authorReviews:2,authorSameGuide:1},
    {...base,id:'5dd500fd-d29f-4b1d-a611-3643d3caa5eb',authorEmail:'b@x.com',authorReviews:3,authorSameGuide:2},
    {...base,id:'6dd500fd-d29f-4b1d-a611-3643d3caa5eb',authorEmail:7,authorReviews:'9'}]);
  assert.equal(two.flagged,false);
  assert.equal(three.flagged,true);assert.equal(three.authorEmail,'b@x.com');assert.equal(three.authorSameGuide,2);
  assert.equal(bad.flagged,false);assert.equal(bad.authorEmail,null);assert.equal(bad.authorReviews,null);
});
