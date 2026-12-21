// Patch 34: admin People list — page parsing, search, CSV export, the component and the server route.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {handleLaunch} from '../lib/backend-launch/handler.mjs';
import {validate} from '../lib/backend-launch/validation.mjs';

const require=createRequire(import.meta.url),ts=require('typescript');
function compile(path,imports={},globals={}){
  const exports={},code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>imports[name]??require(name),...globals});
  return exports;
}
const plain=value=>JSON.parse(JSON.stringify(value));
const people=compile('lib/admin-people.ts'),attention=compile('lib/admin-attention.ts');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row=(n,extra={})=>({id:id(n),email:`person${n}@example.invalid`,createdAt:`2026-11-${String(10+n).padStart(2,'0')}T12:00:00Z`,
  lastSignInAt:null,emailConfirmed:true,anonymous:false,reviews:0,claims:[],claimedGuide:false,websiteRequests:0,savedGuides:0,suggestions:0,siteAdmin:false,...extra});
const page=(rows,offset=0,limit=500,total=rows.length)=>({total,offset,limit,people:rows});

test('pages are validated, unknown fields dropped, and people sorted newest first',()=>{
  const p=people.readPeoplePage(page([row(1),row(3,{encrypted_password:'x',raw_user_meta_data:{a:1}}),row(2)]),0,500);
  assert.equal(p.total,3);
  assert.deepEqual(plain(people.sortNewestFirst(p.people).map(x=>x.email)),['person3@example.invalid','person2@example.invalid','person1@example.invalid']);
  assert.ok(!('encrypted_password' in p.people[1])&&!('raw_user_meta_data' in p.people[1]));
  for(const bad of [null,page([row(1)],1),page([row(1),row(1)]),page([{...row(1),id:'nope'}]),page([{...row(1),createdAt:'x'}]),{...page([]),total:'3'}])
    assert.throws(()=>people.readPeoplePage(bad,0,500));
  assert.throws(()=>people.readPeoplePage(page([row(1),row(2)],0,1),0,1),'more rows than the limit');
});

test('activity reads plainly and search matches email, claimed listing and activity words',()=>{
  const owner=row(1,{claimedGuide:true,claims:[{status:'approved',guide:'Pat Guide',source:'OG.9999001',createdAt:'2026-11-11T00:00:00Z'}],reviews:2,savedGuides:1});
  const writer=row(2,{reviews:1,websiteRequests:1});
  const quiet=row(3,{reviews:null,savedGuides:null});
  assert.deepEqual(plain(people.activity(owner)),['Claimed guide','Claim: Pat Guide (OG.9999001) — approved','2 reviews','1 saved guide']);
  assert.deepEqual(plain(people.activity(writer)),['1 review','1 website request']);
  assert.deepEqual(plain(people.activity(quiet)),[]);
  const all=[owner,writer,quiet];
  assert.deepEqual(people.filterPeople(all,'').length,3);
  assert.deepEqual(plain(people.filterPeople(all,'PAT guide').map(x=>x.id)),[owner.id]);
  assert.deepEqual(plain(people.filterPeople(all,'review').map(x=>x.id)),[owner.id,writer.id]);
  assert.deepEqual(plain(people.filterPeople(all,'person3@').map(x=>x.id)),[quiet.id]);
  assert.deepEqual(plain(people.filterPeople(all,'website').map(x=>x.id)),[writer.id]);
});

test('CSV export is quoted, formula-safe and has one header row',()=>{
  const csv=people.peopleCsv([row(1,{email:'=HYPERLINK("x")@example.invalid',claims:[{status:'pending',guide:'A "quoted", guide',source:null,createdAt:null}]})]);
  const lines=csv.trimEnd().split('\r\n');
  assert.equal(lines.length,2);
  assert.equal(lines[0],people.PEOPLE_CSV_HEADER.map(h=>`"${h}"`).join(','));
  assert.ok(lines[1].startsWith(`"'=HYPERLINK(""x"")@example.invalid"`));
  assert.ok(lines[1].includes('"A ""quoted"", guide — pending"'));
  assert.ok(lines[1].endsWith(`"${id(1)}"`));
});

// ---- component (fake React, like tests/admin-flags.test.mjs) ----
function find(node,predicate,all=[]){
  if(!node||typeof node!=='object')return all;
  if(predicate(node))all.push(node);
  for(const child of [node.props?.children].flat(Infinity))find(child,predicate,all);
  return all;
}
const textOf=node=>node==null||typeof node==='boolean'?'':typeof node!=='object'?String(node):[node.props?.children].flat(Infinity).map(textOf).join('');
function harness(respond,token='synthetic'){
  let cursor=0,effects=[];const cells=[],requests=[],downloads=[];
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v}]},
    useMemo(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps))cells[i]={deps,value:fn()};return cells[i].value},
    useCallback(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps))cells[i]={deps,value:fn};return cells[i].value},
    useEffect(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps)){const old=cells[i];cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},
  };
  const link={click(){downloads.push({href:link.href,download:link.download})},remove(){}};
  const module=compile('components/launch/AdminPeople.tsx',{react,'@/lib/admin-people':people,'@/lib/admin-attention':attention},{
    fetch:async(url,init)=>{const body=JSON.parse(init.body);requests.push({url,body,auth:init.headers.Authorization});return respond(body)},
    URL:{createObjectURL:blob=>{downloads.push({blob});return 'blob:people'},revokeObjectURL(){}},Blob,
    document:{createElement:()=>link,body:{appendChild(){}}},AbortController});
  const getAccessToken=async()=>token;
  const render=()=>{cursor=0;effects=[];return module.default({epoch:1,getAccessToken})};
  async function settle(){for(let i=0;i<10;i++){render();const pending=[...effects];for(const e of pending)e();await new Promise(r=>setTimeout(r,1));if(!pending.length)return render()}throw Error('no settle')}
  return {render,settle,requests,downloads};
}

test('the People tab loads every page through the admin route, lists newest first, searches and exports',async()=>{
  const all=Array.from({length:501},(_,i)=>row(i%20,{id:id(i),email:`p${i}@example.invalid`,createdAt:new Date(Date.UTC(2026,0,1)+i*3600e3).toISOString()}));
  all[7]={...all[7],claimedGuide:true,claims:[{status:'approved',guide:'Pat Guide',source:'OG.9999001',createdAt:null}]};
  const h=harness(body=>Response.json(page(all.slice(body.offset,body.offset+body.limit),body.offset,body.limit,all.length)));
  let tree=await h.settle();
  assert.deepEqual(h.requests.map(r=>[r.url,r.body.operation,r.body.offset,r.body.limit,r.auth]),
    [['/api/launch','admin_people',0,500,'Bearer synthetic'],['/api/launch','admin_people',500,500,'Bearer synthetic']]);
  const rows=find(tree,n=>n.type==='tr').slice(1);
  assert.equal(rows.length,501);
  assert.ok(textOf(rows[0]).startsWith('p500@example.invalid'),'newest first');
  assert.ok(find(tree,n=>n.props?.role==='status'&&textOf(n)==='501 accounts.').length);
  find(tree,n=>n.type==='input')[0].props.onChange({target:{value:'pat guide'}});
  tree=h.render();
  const matched=find(tree,n=>n.type==='tr').slice(1);
  assert.equal(matched.length,1);assert.match(textOf(matched[0]),/p7@example\.invalid.*Claimed guide.*Pat Guide/);
  find(tree,n=>n.type==='button'&&n.props.children==='Export CSV')[0].props.onClick();
  const blob=h.downloads.find(d=>d.blob).blob,csv=await blob.text();
  assert.equal(csv.trimEnd().split('\r\n').length,2,'the export holds the rows currently shown');
  assert.match(h.downloads.find(d=>d.download).download,/^rateyourguide-people-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('a refused or broken People request shows an error and never a partial list',async()=>{
  for(const [respond,text] of [[()=>new Response(null,{status:403}),'Only site admins'],[()=>new Response(null,{status:503}),'could not be loaded'],
    [()=>Response.json({people:'nope'}),'could not be loaded']]){
    const tree=await harness(respond).settle();
    assert.ok(textOf(find(tree,n=>n.props?.role==='alert')[0]).includes(text));
    assert.equal(find(tree,n=>n.type==='table').length,0);
  }
  const signedOut=harness(()=>{throw Error('must not fetch')},null);
  const tree=await signedOut.settle();
  assert.equal(signedOut.requests.length,0);assert.ok(textOf(find(tree,n=>n.props?.role==='alert')[0]).includes('Only site admins'));
});

// ---- server route ----
const env={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public-test',RMG_LAUNCH_ENABLED:'true'};
const launchReq=(body,token='token')=>new Request('https://example.invalid/api/launch',{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
function backend({admin=true,data=page([row(1)],0,500),error=null}={}){
  const calls=[],client={auth:{getUser:async()=>({data:{user:{id:'u',email_confirmed_at:'2026-01-01',is_anonymous:false}},error:null})},
    rpc:async(name,params)=>{calls.push([name,params]);return name==='is_site_admin'?{data:admin,error:null}:{data,error}}};
  return {calls,factory:()=>client};
}
test('the admin_people operation is admin-only, bounded, and returns only the checked page',async()=>{
  assert.equal(validate({operation:'admin_people',offset:0,limit:500}),true);
  for(const bad of [{offset:0,limit:501},{offset:-1,limit:10},{offset:0,limit:10,isAdmin:true},{offset:'0',limit:10}])
    assert.equal(validate({operation:'admin_people',...bad}),false);
  let b=backend();
  let r=await handleLaunch(launchReq({operation:'admin_people',offset:0,limit:500}),b.factory,env);
  assert.equal(r.status,200);assert.deepEqual((await r.json()).people.map(p=>p.id),[id(1)]);
  assert.deepEqual(b.calls.at(-1),['rmg_admin_people_v1',{p_limit:500,p_offset:0}]);
  b=backend({admin:false});
  r=await handleLaunch(launchReq({operation:'admin_people',offset:0,limit:500}),b.factory,env);
  assert.equal(r.status,403);assert.equal(b.calls.some(c=>c[0]==='rmg_admin_people_v1'),false);
  b=backend();
  r=await handleLaunch(launchReq({operation:'admin_people',offset:0,limit:500},null),b.factory,env);
  assert.equal(r.status,401);assert.deepEqual(b.calls,[]);
  b=backend({data:null,error:{code:'42501',message:'Admin access required'}});
  assert.equal((await handleLaunch(launchReq({operation:'admin_people',offset:0,limit:500}),b.factory,env)).status,403);
  b=backend({data:{total:1,offset:5,limit:500,people:[]}});
  assert.equal((await handleLaunch(launchReq({operation:'admin_people',offset:0,limit:500}),b.factory,env)).status,503);
});
