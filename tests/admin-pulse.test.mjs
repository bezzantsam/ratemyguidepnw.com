// Patch 49: the admin Pulse bar (needs-you tiles, new since your last visit, published reviews moved here, site visits)
// and the first-party visit beacon (no cookies, no IP/UA stored, never on /admin or /api, bots rejected).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {handleVisit,beaconStep,flushPending,countablePath,isBot,localDay,MAX_PAGES_PER_REQUEST} from '../lib/site-visits.mjs';
import * as clicksModule from '../lib/website-plans/clicks.mjs';
import {parsePulse,visitStats,sparkPoints,changeText,shortDate,handleAdminPulse} from '../lib/admin-pulse.mjs';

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
function attention(){
  const exports={},code=ts.transpileModule(read('lib/admin-attention.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  vm.runInNewContext(code,{exports,require});
  return exports;
}
const pulseModule={parsePulse,visitStats,sparkPoints,changeText,shortDate};

// A pulse as rmg_admin_pulse_v1 returns it: 2026-12-09, 14 days of visits (previous week 10/day, this week 12/day).
const days=Array.from({length:20},(_,i)=>{const d=new Date(Date.UTC(2026,10,20+i));return d.toISOString().slice(0,10)});
const raw={today:'2026-12-09',since:'2026-12-08T18:00:00+00:00',countingSince:'2026-11-20',
  queues:{claim:{pending:2,new:1},review:{pending:1,new:0},revision:{pending:0,new:0},report:{pending:0,new:0},
    suggestions:{pending:3,new:3},trips:{pending:0,new:0},photos:{pending:0,new:0},websites:{pending:1,new:1}},
  reviews:{published:42,week:3,new:1},
  visits:days.map(d=>[d,d>'2026-12-02'?12:10,d>'2026-12-02'?30:20])};

function harness({response=()=>Response.json({pulse:raw}),counts=null,enabled=['claim','review','revision','report','suggestions','websites']}={}){
  let cursor=0,effects=[];const cells=[],calls=[],opened=[];
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;return [cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value}]},
    useEffect(fn,deps){const i=cursor++;const same=cells[i]&&deps.every((d,j)=>Object.is(d,cells[i][j]));if(!same){cells[i]=deps;effects.push(fn)}},
  };
  const mod=compile('components/launch/AdminPulse.tsx',{react,'@/lib/admin-attention':attention(),'@/lib/admin-pulse.mjs':pulseModule,'@/lib/website-plans/clicks.mjs':clicksModule},{
    fetch:async(url,init)=>{calls.push({url,init});return response(url,init)},
    document:{getElementById:()=>({scrollIntoView(){}})},JSON,Response});
  const getAccessToken=async()=> 'synthetic-admin-token';
  const props={epoch:1,getAccessToken,counts,enabledQueues:enabled,onOpen:queue=>opened.push(queue)};
  const render=()=>{cursor=0;effects=[];return mod.default(props)};
  async function settle(){for(let i=0;i<5;i++){render();const run=[...effects];run.forEach(fn=>fn());await tick();await tick();if(!run.length)return render()}return render()}
  return {settle,render,calls,opened,mod};
}

test('the Pulse bar shows every enabled queue as a linked tile, highlights non-zero ones and shows what is new since the last visit',async()=>{
  const h=harness();const tree=await h.settle();
  const tiles=findAll(tree,n=>n.type==='a'&&/admin-pulse-tile/.test(n.props.className));
  assert.deepEqual(tiles.map(t=>t.props.href),['#claims','#reviews','#review-edits','#flagged-reviews','#suggestions','#website-requests']);
  assert.deepEqual(tiles.map(t=>textOf(find(t,n=>n.props?.className==='admin-pulse-count'))),['2','1','0','0','3','1']);
  assert.deepEqual(tiles.map(t=>t.props.className.includes('has-items')),[true,true,false,false,true,true]);
  assert.deepEqual(tiles.map(t=>textOf(find(t,n=>n.props?.className==='admin-pulse-new'))),['1 new since your last visit','','','','3 new since your last visit','1 new since your last visit']);
  assert.equal(textOf(find(tree,n=>n.props?.className==='admin-pulse-summary')),'7 items are waiting. 5 new since your last visit.');
  // A tile opens that queue in the console (no page jump).
  let prevented=false;tiles[0].props.onClick({preventDefault(){prevented=true}});
  assert.equal(prevented,true);assert.deepEqual(h.opened,['claim']);
  // The first load marks this visit as seen (server side, per admin, across devices); it sends the admin's own token.
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/admin-pulse');
  assert.equal(h.calls[0].init.headers.authorization,'Bearer synthetic-admin-token');
  assert.deepEqual(JSON.parse(h.calls[0].init.body),{markSeen:true});
});

test('the published-review counter sits in the Pulse bar with new this week',async()=>{
  const tree=await harness().settle();
  const stat=find(tree,n=>n.props?.className==='admin-pulse-stat'&&/Published reviews/.test(textOf(n)));
  assert.equal(textOf(find(stat,n=>n.props?.className==='admin-pulse-big')),'42');
  assert.match(textOf(stat),/\+3 this week · 1 since your last visit/);
});

test('site visits: today, 7 and 30 days, a 14-day sparkline in theme colours, change vs the previous week, and counting-since',async()=>{
  const tree=await harness().settle();
  const visits=find(tree,n=>/admin-pulse-visits/.test(n.props?.className??''));
  const numbers=findAll(visits,n=>n.type==='dd').map(textOf);
  assert.deepEqual(numbers,['12','84',String(12*7+10*13)]);
  const svg=find(visits,n=>n.type==='svg');
  assert.equal(svg.props.className,'admin-pulse-spark');
  assert.equal(find(svg,n=>n.type==='polyline').props.points.split(' ').length,14);
  assert.match(textOf(visits),/\+20% vs previous 7 days/);
  assert.match(textOf(visits),/Counting since Nov 20, 2026/);
  const css=read('app/globals.css'),block=css.slice(css.indexOf('/* Patch 49'),css.indexOf('@media(max-width:680px){.admin-pulse'));
  assert.match(block,/\.admin-pulse-spark polyline\{stroke:var\(--accent\)\}/);
  assert.doesNotMatch(block,/#[0-9a-f]{3,6}\b|rgb\(/i,'colours come from app/theme.css tokens only');
});

test('mobile: tiles wrap two per row at phone widths',()=>{
  const css=read('app/globals.css');
  assert.match(css,/@media\(max-width:680px\)\{\.admin-pulse\{padding:12px\}\.admin-pulse-tiles\{grid-template-columns:1fr 1fr\}\.admin-pulse-stats\{grid-template-columns:1fr\}/);
});

test('before migration 49 is applied the bar still shows the queue counts and says visit counting is not on yet',async()=>{
  const h=harness({response:()=>Response.json({error:'not_installed'},{status:503}),counts:{claim:1,review:0,revision:0,report:2,suggestions:0,websites:0}});
  const tree=await h.settle();
  assert.equal(textOf(find(tree,n=>n.props?.className==='admin-pulse-summary')),'3 items are waiting.');
  assert.match(textOf(tree),/Visit counting starts once it is switched on \(migration 49\)\./);
  assert.equal(find(tree,n=>n.type==='svg'),undefined);
  assert.equal(findAll(tree,n=>n.props?.className==='admin-pulse-new').length,0);
});

test('the console renders the Pulse bar first and no longer shows the old "Needs your attention" counter',()=>{
  const source=read('components/launch/AdminConsole.tsx');
  assert.match(source,/return <main className="launch-controls">\n\s*\{!claimsOnly&&access\.status==='operator'&&<AdminPulse /);
  assert.doesNotMatch(source,/Needs your attention|items are waiting|Nothing is waiting/);
  assert.match(source,/<h2 id="admin-attention-heading">Queues<\/h2>/);
});

test('pulse helpers: parse drops bad fields, stats fill missing days, sparkline and change text',()=>{
  const parsed=parsePulse({...raw,queues:{claim:{pending:'2',new:9},bogus:{pending:1}},visits:[['bad',1,1],['2026-12-09',-1,0],['2026-12-09',5,7]],since:'nope'});
  assert.deepEqual(parsed.queues,{claim:{pending:2,new:2}});
  assert.deepEqual(parsed.visits,[['2026-12-09',5,7]]);assert.equal(parsed.since,null);
  assert.equal(parsePulse({today:'x'}),null);
  const stats=visitStats([['2026-12-09',5,7],['2026-12-01',4,4]],'2026-12-09');
  assert.equal(stats.today,5);assert.equal(stats.last7,5);assert.equal(stats.previous7,4);assert.equal(stats.change,25);
  assert.equal(stats.spark.length,14);assert.equal(stats.spark[13].day,'2026-12-09');assert.equal(stats.spark[0].day,'2026-11-26');
  assert.equal(visitStats([],'2026-12-09').change,null);
  assert.equal(changeText(null),'no earlier week to compare yet');assert.equal(changeText(-5),'−5% vs previous 7 days');
  assert.equal(sparkPoints([0,0]),'2.0,26.0 110.0,26.0');
  assert.equal(shortDate('2026-12-09'),'Dec 9, 2026');
});

test('the admin pulse route needs a token, uses the admin token (not a service key), and maps database errors',async()=>{
  const req=(headers={},body='')=>new Request('https://x.invalid/api/admin-pulse',{method:'POST',headers,body});
  const env={NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'pub',SUPABASE_SERVICE_ROLE_KEY:'never-used'};
  let seen;const client=result=>(url,key,options)=>({rpc:async(name,args)=>{if(name!=='rmg_admin_pulse_v1')return {data:null,error:{code:'PGRST202'}};seen={url,key,auth:options.global.headers.Authorization,name,args};return result}});
  assert.equal((await handleAdminPulse(req(),client({}),env)).status,401);
  let r=await handleAdminPulse(req({authorization:'Bearer t1'}),client({data:raw,error:null}),env);
  assert.equal(r.status,200);assert.deepEqual(seen,{url:'https://db.invalid',key:'pub',auth:'Bearer t1',name:'rmg_admin_pulse_v1',args:{p_mark_seen:true}});
  assert.equal((await r.json()).pulse.reviews.published,42);
  await handleAdminPulse(req({authorization:'Bearer t1'},'{"markSeen":false}'),client({data:raw,error:null}),env);
  assert.deepEqual(seen.args,{p_mark_seen:false});
  assert.equal((await handleAdminPulse(req({authorization:'Bearer t1'},'{"other":1}'),client({}),env)).status,400);
  r=await handleAdminPulse(req({authorization:'Bearer t1'}),client({data:null,error:{code:'42501'}}),env);assert.equal(r.status,403);
  r=await handleAdminPulse(req({authorization:'Bearer t1'}),client({data:null,error:{code:'PGRST202'}}),env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'not_installed');
});

// ---- Visit beacon -------------------------------------------------------------------------------------------------

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),m}};

test('the beacon fires once per tab session per day, never on /admin or /api, and flushes later page views without a visit',()=>{
  const s=memory();
  assert.equal(beaconStep(s,'/admin','2026-12-09'),null);
  assert.equal(beaconStep(s,'/admin/anything','2026-12-09'),null);
  assert.equal(beaconStep(s,'/api/visit','2026-12-09'),null);
  assert.equal(s.m.size,0,'an admin page view sets no flag, so the first public page still counts');
  assert.deepEqual(beaconStep(s,'/','2026-12-09'),{p:'/',v:1,n:1});
  assert.equal(beaconStep(s,'/oregon','2026-12-09'),null);
  assert.equal(beaconStep(s,'/guides','2026-12-09'),null);
  assert.equal(beaconStep(s,'/admin','2026-12-09'),null);
  assert.deepEqual(flushPending(s),{p:'/guides',v:0,n:2});
  assert.equal(flushPending(s),null,'pending page views are sent once');
  assert.deepEqual(beaconStep(s,'/states','2026-12-10'),{p:'/states',v:1,n:1},'a new day is a new visit');
  for(let i=0;i<80;i++)beaconStep(s,'/x','2026-12-10');
  assert.equal(flushPending(s).n,MAX_PAGES_PER_REQUEST);
  assert.equal(beaconStep({getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}},'/','2026-12-09').v,1,'blocked storage never throws');
  assert.equal(localDay(new Date(2026,11,9,23,59)),'2026-12-09');
  assert.equal(countablePath('/ADMIN'),false);assert.equal(countablePath('//evil.example'),false);assert.equal(countablePath('/administrators-guide'),true);
});

test('the beacon component uses sessionStorage only (no cookies, no localStorage), skips webdriver and is in the root layout',()=>{
  const source=read('components/VisitBeacon.tsx');
  assert.match(source,/window\.sessionStorage/);
  assert.doesNotMatch(source,/localStorage|document\.cookie|navigator\.userAgent/);
  assert.match(source,/navigator\.webdriver/);
  assert.match(source,/catch\{/);
  const layout=read('app/layout.tsx');
  assert.match(layout,/import VisitBeacon from '@\/components\/VisitBeacon';/);
  assert.match(layout,/<\/footer>\n\s*<VisitBeacon \/>\n\s*<\/body>/);
});

const browser='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const env={NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid/',SUPABASE_SERVICE_ROLE_KEY:'service-key'};
const visit=(body={p:'/',v:1,n:1},headers={},method='POST')=>new Request('https://www.rateyourguide.com/api/visit',{method,
  headers:{'user-agent':browser,'content-type':'application/json','x-forwarded-for':'203.0.113.7',host:'www.rateyourguide.com',...headers},
  ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});
function recorder(reply=()=>new Response(null,{status:204})){const calls=[];const f=async(url,init)=>{calls.push({url,init});return reply()};f.calls=calls;return f}

test('the visit route counts a normal browser visit with only two integers: no IP, user agent or path reaches the database',async()=>{
  const f=recorder();const r=await handleVisit(visit({p:'/oregon',v:1,n:1}),env,f);
  assert.equal(r.status,204);assert.equal(r.headers.get('x-visit'),'counted');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,'https://db.invalid/rest/v1/rpc/rmg_site_visit_add_v1');
  assert.deepEqual(JSON.parse(f.calls[0].init.body),{p_visits:1,p_pageviews:1});
  const sent=JSON.stringify(f.calls[0].init);
  assert.doesNotMatch(sent,/203\.0\.113\.7|iPhone|Mozilla|oregon/);
  const capped=recorder();await handleVisit(visit({p:'/',v:7,n:999}),env,capped);
  assert.deepEqual(JSON.parse(capped.calls[0].init.body),{p_visits:0,p_pageviews:50},'one request can add at most 1 visit and 50 page views');
});

test('the visit route rejects bots and never counts admin, api, prefetch, cross-site or malformed requests',async()=>{
  for(const ua of ['Googlebot/2.1 (+http://www.google.com/bot.html)','Mozilla/5.0 (compatible; bingbot/2.0)','facebookexternalhit/1.1',
    'Mozilla/5.0 HeadlessChrome/120.0','Slackbot-LinkExpanding 1.0','curl/8.7.1','',undefined]){
    const f=recorder();const r=await handleVisit(visit(undefined,{'user-agent':ua??''}),env,f);
    assert.equal(r.status,403,String(ua));assert.equal(f.calls.length,0);
  }
  assert.equal(isBot(browser),false);
  const cases=[[visit({p:'/admin',v:1,n:1})],[visit({p:'/admin/x',v:1,n:1})],[visit({p:'/api/launch',v:1,n:1})],[visit(undefined,{purpose:'prefetch'})],
    [visit(undefined,{'sec-purpose':'prefetch;prerender'})],[visit(undefined,{'next-router-prefetch':'1'})],[visit(undefined,{'sec-fetch-site':'cross-site'})],
    [visit(undefined,{origin:'https://evil.example'})],[visit('not json')],[visit('x'.repeat(600))],[visit({p:'/',v:0,n:0})],[visit({p:'https://x/',v:1,n:1})]];
  for(const [request] of cases){const f=recorder();const r=await handleVisit(request,env,f);assert.equal(r.status,204);assert.match(r.headers.get('x-visit'),/^skipped:/);assert.equal(f.calls.length,0)}
  assert.equal((await handleVisit(visit(undefined,{},'GET'),env,recorder())).status,405);
});

test('the visit route fails gracefully: missing key, missing function (migration not applied) or a network error is a quiet 204',async()=>{
  let f=recorder();let r=await handleVisit(visit(),{},f);assert.equal(r.status,204);assert.equal(r.headers.get('x-visit'),'unavailable');assert.equal(f.calls.length,0);
  f=recorder(()=>Response.json({code:'PGRST202'},{status:404}));r=await handleVisit(visit(),env,f);assert.equal(r.status,204);assert.equal(r.headers.get('x-visit'),'unavailable');
  r=await handleVisit(visit(),env,async()=>{throw new Error('down')});assert.equal(r.status,204);
  assert.equal(r.headers.get('cache-control'),'private, no-store');
});

test('migration 49: visits are counted by service_role only, anon can read nothing, the pulse read is site-admin-only',()=>{
  const sql=read('supabase/review-candidates/49-admin-pulse.sql');
  assert.match(sql,/CREATE TABLE rmg_private\.site_visits_daily \(\n  day date PRIMARY KEY,\n  visits integer[^\n]*\n  pageviews integer[^\n]*\n\);/);
  assert.match(sql,/REVOKE ALL ON TABLE rmg_private\.site_visits_daily FROM PUBLIC, anon, authenticated;/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.rmg_site_visit_add_v1\(integer, integer\) FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION public\.rmg_site_visit_add_v1\(integer, integer\) TO service_role;/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.rmg_admin_pulse_v1\(boolean\) FROM PUBLIC, anon, authenticated, service_role;\nGRANT EXECUTE ON FUNCTION public\.rmg_admin_pulse_v1\(boolean\) TO authenticated;/);
  assert.match(sql,/IF me IS NULL OR NOT public\.is_site_admin\(\) THEN\n\s*RAISE EXCEPTION 'Site admin access required' USING ERRCODE = '42501';/);
  assert.equal((sql.match(/SECURITY DEFINER SET search_path = ''/g)??[]).length,2);
  assert.doesNotMatch(sql,/\b(?:ip|inet|user_agent|ua)\b\s+(?:text|inet)/i);
  assert.match(read('supabase/review-candidates/49-test.sql'),/RAISE EXCEPTION 'DRY RUN OK: migration 49 assertions passed \(rolled back\)'/);
});
