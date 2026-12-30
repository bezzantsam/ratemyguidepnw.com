import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {modules,nodes,settings,search} from './release-offline.mjs';

// SHA-256 over sorted JSON rows from the actual 0528cc0 routes. No git checkout needed.
const digest=rows=>createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex');

const after=modules();
const {PUBLIC_ORIGIN,LIVE_MARKETS,isSearchPagePath}=after('lib/canonical-share');
const profiles=new Map();
for(const {slug} of LIVE_MARKETS){
 for(const p of after('lib/national-profiles/data/'+slug+'.json').profiles)
  profiles.set('/'+slug+'/'+p.id,['app/'+slug+'/[id]/page',{id:p.id},!!p.thin]);
}
const reg=after('lib/registry');
for(const guide of reg.oregonGuides){
 const slug=reg.guideSlug(guide);
 profiles.set('/guides/'+slug,['app/guides/[slug]/page',{slug},false]);
}
for(const {id} of after('lib/washington').washingtonGuides)profiles.set('/washington/'+id,['app/washington/[id]/page',{id},false]);
const areaData=after('lib/state-areas-data'),{areaPath}=after('lib/state-areas');
const areas=new Map(areaData.allAreaPages().map(a=>[areaPath(a.slug,a.region,a.page),a]));
async function route(load,file,params){
 const page=load(file),props={params:Promise.resolve(params)};
 const meta=await page.generateMetadata(props);
 const tree=await page.default(props);
 const list=nodes(typeof tree.type==='function'?tree.type(tree.props):tree);
 return {title:meta.title,url:new URL(meta.alternates.canonical,PUBLIC_ORIGIN).href,
  heading:list.filter(n=>n.type==='h1').map(n=>n.props.children),links:list.map(n=>n.props.href).filter(h=>typeof h==='string')};
}
test('published profile URLs, exact titles and H1s survive the release',async t=>{
 assert.equal(profiles.size,9087); // release 85 retired 46 (32 duplicates, 14 with a dead website); release 84 retired 19 listings; release 63 removed hi-hawaii-sports-events-and-adventures
 const groups={national:[],OR:[],WA:[]};
 const other=new Set();let external=0;
 for(const [path,[file,params]] of profiles){
  const next=await route(after,file,params);
  assert.equal(next.url,PUBLIC_ORIGIN+path);
  assert.equal(next.heading.length,1);
  groups[params.slug?'OR':path.startsWith('/washington/')?'WA':'national'].push(JSON.stringify([next.url,next.title,next.heading[0]]));
  for(const href of next.links){
   const u=new URL(href,next.url);
   assert.ok(['https:','http:'].includes(u.protocol)&&u.hostname&&!u.username&&!u.password,path);
   if(u.origin!==PUBLIC_ORIGIN)external++;
   else if(!profiles.has(u.pathname))other.add(u.pathname);
  }
 }
 t.diagnostic(JSON.stringify({external,other:[...other].length}));
 for(const p of other){
  if(p.startsWith('/claim/')){
   const page=await after('app/claim/[id]/page').default({params:Promise.resolve({id:p.split('/')[2]})});
   assert.ok(nodes(page).some(n=>profiles.has(n.props.href)),p);
  }else assert.ok(existsSync('app'+p+'/page.tsx')||areas.has(p),p);
 }
 const hashes=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,digest(v)]));
 assert.deepEqual(hashes,{
  "national": "f28f14ccedd240b5cafd143d6df28792d6c31edd596f6d09345a11f3d17e9a22",
  "OR": "7b0ed3067d32648b13a4e3672c0006609c8958c7e3036dda4c822826c22aa2d6",
  "WA": "52ca19cd12d39cc16ed796c729d73c459199ec1f52b23aafcc519ccc5da4cb53"
 });
});
test('sitemap contains exactly the indexable paths and middleware leaves them alone',async t=>{
 const next=modules({mocks:{'next/server':{NextResponse:{redirect:(url,status)=>({url,status}),next:()=>({headers:new Headers()})}}}});
 const mid=path=>{const nextUrl=new URL(path,PUBLIC_ORIGIN);return next('middleware').middleware({nextUrl,url:nextUrl.href,headers:new Headers({host:nextUrl.host})})};
 const site=await after('app/sitemap').default(),urls=new Set(site.map(s=>s.url));
 // The region pages and /guide-websites (patch 71) are added; every other address is the one the sitemap had before them.
 assert.deepEqual([...urls].map(u=>u.slice(PUBLIC_ORIGIN.length)).filter(p=>p.includes('/areas/')).sort(),[...areas.keys()].sort());
 assert.equal(digest([...urls].filter(u=>!u.includes('/areas/')&&u!==PUBLIC_ORIGIN+'/guide-websites')),'f564393134cc5e34819eea551ce2d92208d671ab7d6819a561849d96e72ed9ee');
 assert.ok(urls.has(PUBLIC_ORIGIN+'/guide-websites'));
 assert.equal(urls.size,site.length);
 for(const url of urls){
  const u=new URL(url);
  assert.equal(u.origin,PUBLIC_ORIGIN);assert.equal(u.href,PUBLIC_ORIGIN+u.pathname);
  assert.ok(isSearchPagePath(u.pathname),url);
  assert.equal(mid(url).headers.get('x-robots-tag'),null);
  if(!profiles.has(u.pathname))assert.ok(existsSync('app'+u.pathname+'/page.tsx')||areas.has(u.pathname)||after('lib/fishing-trip-topics').fishingTripTopics.some(x=>x.href===u.pathname),url);
 }
 for(const [path,[,,thin]] of profiles)assert.equal(urls.has(PUBLIC_ORIGIN+path),!thin,path);
 const dir=after('components/DirectoryIndex.tsx');
 const links=['Oregon','Washington'].flatMap(s=>dir.directoryGroups(s).flatMap(([,rows])=>rows.map(r=>r.href)));
 assert.deepEqual(links.sort(),[...profiles.keys()].filter(p=>/^\/(guides|washington)\//.test(p)).sort());
 const redirects=after('lib/national-profiles/profile-redirects.json').redirects;
 for(const {from,to} of redirects){
   const r=mid(from+'?q=gone');
   assert.equal(r.status,301);assert.equal(r.url.href,PUBLIC_ORIGIN+to);assert.ok(profiles.has(to));
 }
 for(const [from,to,code] of [['/write-review','/',308],['/write-review/a?q=Wolfe','/guides?q=Wolfe',308],['/?q=fish&state=Oregon','/guides?q=fish&state=Oregon',301]]){
   assert.equal(mid(from).url.href,PUBLIC_ORIGIN+to);assert.equal(mid(from).status,code);assert.equal(mid(to).url,undefined);
 }
 assert.match(mid('/search').headers.get('x-robots-tag'),/noindex/);
 t.diagnostic(JSON.stringify({urls:urls.size,index:links.length,moved:redirects.length}));
});
test('real /search route after redirects, without live updates',async t=>{
 for(const [q,state,text,fish,boat] of [
 ['Portland OR','Oregon','portland',''],['Portland ME','Maine','portland',''],
 ['Miami tarpon','Florida','miami','Tarpon'],['Michigan City salmon','Indiana','michigan city','Salmon (any)'],
 ['Delaware River','Mid-Atlantic','delaware river',''],['Reverie','Alaska','reverie','',"Peeler's Alaskan Experience"],
 ['F/V Cold Smoke','Alaska','f v cold smoke','','Fin & Fjord Adventures'],['Billistic II','Florida','billistic ii','','Blue Water Connection'],
 ['','All US','','']]){
  const {result:r}=await search(q);
  t.diagnostic(JSON.stringify([q,r.query.scope.name,r.total,r.rows[0]?.name]));
  assert.deepEqual([r.query.scope.name,r.query.q,r.query.species],[state,text,fish]);
  assert.ok(r.total&&new Set(r.ids).size===r.total);
  const totals={'Portland OR':2,'Portland ME':19,'Michigan City salmon':6,'Delaware River':53,'Miami tarpon':14,'':9085};
  if(q in totals)assert.equal(r.total,totals[q]);
  if(boat)assert.equal(r.rows[0].name,boat);
  if(!q)assert.equal(r.total,after('lib/scoped-search/live').scopedRecords().length);
  for(const row of r.rows){assert.ok(profiles.has(row.href));assert.ok(row.hay.includes(text));}
 }
});
test('supplied settings keep search open, chat and sales closed, and the admin fallback intact',async()=>{
 const config=after('lib/guide-finder/config');
 assert.equal(config.readConfig(settings).searchOnly,'killed');
 assert.equal(config.guideFinderEnabled(settings),true);
 assert.equal(config.helpBotAvailable(settings),false);
 assert.equal(config.homeConciergeAvailable(settings),false);
 assert.equal(settings.RMG_WEBSITE_CHECKOUT_ENABLED,'false');
 assert.equal(after('lib/website-plans/checkout.mjs').websiteCheckoutEnabled(settings),false);
 assert.equal((await after('app/admin/page').default({searchParams:Promise.resolve({})})).type,'main');
});
test('admin availability across switch combinations',async t=>{
 const keys=['RMG_LAUNCH_ENABLED','NEXT_PUBLIC_RMG_LAUNCH_ENABLED','RMG_CLAIMS_ENABLED','NEXT_PUBLIC_RMG_CLAIMS_ENABLED','RMG_WA_CLAIMS_ENABLED','NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED'];
 let changes=0;
 for(let mask=0;mask<64;mask++){
  const env={...settings,...Object.fromEntries(keys.map((k,i)=>[k,String(!!(mask&(1<<i)))]))};
  const view=(await modules({env})('app/admin/page').default({searchParams:Promise.resolve({})})).type;
  // On 0528cc0 the admin entry depended only on the public launch flag.
  if(Boolean(mask&2)!==(view==='AdminConsole'))changes++;
  assert.equal(view==='AdminConsole',(mask&3)===3||!!(mask&4&&mask&24));
 }
 assert.equal(changes,22);
 t.diagnostic(changes+' of 64 admin root components change');
});
test('all state listing links, local anchors, species filters and topic destinations resolve',async t=>{
 const mocks={};const load=modules({mocks});
 for(const c of ['StateParts','DirectoryIndex','StatePage','StateAreaPage'])mocks['@/components/'+c]=load('components/'+c+'.tsx');
 const {scopeGeo,searchScoped}=load('lib/scoped-search/live');
 const {parseScopedQuery}=load('lib/scoped-search/core');
 const topics=load('lib/fishing-trip-topics').fishingTripTopics;
 const expanded=x=>Array.isArray(x)?x.flatMap(expanded):typeof x?.type==='function'?expanded(x.type(x.props)):x?.props?[x,...expanded(x.props.children)]:[];
 let local=0,out=0,filters=0;const linked=new Set(),empty=[],invalid=[];
 const pages=[...[...LIVE_MARKETS,{slug:'oregon'},{slug:'washington'}].map(m=>['/'+m.slug,()=>load('app/'+m.slug+'/page').default()]),
  ...[...areas].map(([path,a])=>[path,()=>load('app/[state]/areas/[region]/[[...page]]/page').default({params:Promise.resolve({state:a.slug,region:a.region,page:a.page>1?[String(a.page)]:undefined})})])];
 for(const [path,render] of pages){
  const slug=path.slice(1);
  const all=expanded(await render());
  const ids=new Set(all.map(n=>n.props.id).filter(Boolean));
  for(const el of all){
   const h=el.props.href;if(typeof h!=='string')continue;
   const u=new URL(h,PUBLIC_ORIGIN+'/'+slug);
   assert.ok(['https:','http:'].includes(u.protocol)&&u.hostname&&!u.username&&!u.password,slug);
   if(u.origin!==PUBLIC_ORIGIN){out++;continue}
   local++;
   if(u.hash&&u.pathname==='/'+slug)assert.ok(ids.has(u.hash.slice(1)),slug+h);
   if(profiles.has(u.pathname)){linked.add(u.pathname);continue}
   if(u.pathname==='/search'){
    const {query,dropped}=parseScopedQuery(u.searchParams,scopeGeo);
    if(dropped.length)invalid.push([slug,h,dropped]);
    if(!searchScoped(query).total)empty.push(h);
    filters++;
   }
   assert.ok(existsSync('app'+u.pathname+'/page.tsx')||areas.has(u.pathname)||topics.some(x=>x.href===u.pathname),slug+h);
  }
 }
 for(const trip of topics){
  assert.equal(trip.href,'/explore/'+trip.slug);
  for(const guide of trip.guides)assert.ok(profiles.has(guide.href),trip.href+' '+guide.href);
 }
 t.diagnostic(JSON.stringify({local,out,filters,profileDestinations:linked.size,invalid,empty}));
 assert.equal(linked.size,profiles.size);
 assert.deepEqual(invalid,[]);assert.deepEqual(empty,[]);
});
