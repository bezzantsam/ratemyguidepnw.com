// From the app root, with Node 22: node --test tests/release-review.test.mjs
// No live clients. Load TS routes in memory with explicit settings and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const source=file=>readFileSync(file,'utf8');
const jsx=(type,props,key)=>({type,props,key});
const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree?.props?[tree,...nodes(tree.props.children)]:[];
const compiled=new Map();
function modules(env={},mocks={},window={}) {
  const cache=new Map();
  function load(id,base='') {
    if(Object.hasOwn(mocks,id))return mocks[id];
    if(id==='react/jsx-runtime')return {jsx,jsxs:jsx};
    if(id==='next/navigation')return {notFound(){throw Error('404')},redirect(path){throw Error('Redirect '+path)}};
    if(id==='next/headers')return {headers:async()=>new Headers({host:'rateyourguide.com'})};
    if(id==='next/link')return 'Link';
    if(id.startsWith('node:')||id==='react')return require(id);
    const file=id.startsWith('@/')?id.slice(2):join(base,id);
    if(file.startsWith('components/')&&!file.endsWith('.tsx'))return new Proxy({},{get:(_,k)=>String(k)});
    const path=['','.ts','.tsx','.mjs','/index.ts'].map(s=>file+s).find(p=>/\.(tsx?|mjs|json)$/.test(p)&&existsSync(p));
    if(!path)throw Error('Missing fixture dependency '+id+' from '+base);
    if(cache.has(path))return cache.get(path);
    if(path.endsWith('.json')){
      if(!compiled.has(path))compiled.set(path,JSON.parse(source(path)));
      return compiled.get(path);
    }
    if(!compiled.has(path)){
      const {outputText}=ts.transpileModule(source(path),{fileName:path.replace(/\.mjs$/,'.js'), compilerOptions:{
        module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true,
      }});
      compiled.set(path,new Function('exports','require','process','fetch','window',outputText+'\n//# sourceURL='+path));
    }
    const result={};
    cache.set(path,result);
    compiled.get(path)(result,key=>load(key,dirname(path)),{env},mocks.fetch??(()=>{throw Error('Unexpected network access')}),window);
    return result;
  }
  return load;
}
const load=modules({VERCEL_ENV:'production'});

const {scopeGeo,scopedRecords,searchScoped}=load('lib/scoped-search/live');
const {DEFAULT_QUERY,PAGE_SIZE,resolveScope,scopedUrl,parseScopedQuery}=load('lib/scoped-search/core');
const {interpretPhrase}=load('lib/scoped-search/phrase');
const records=scopedRecords();
const scope=s=>resolveScope(s,scopeGeo);
test('every visible state count for a merged listing agrees with its filtered destination',()=>{
  const q={...DEFAULT_QUERY,scope:scope('Pacific Northwest'),q:'Helfrich',species:'Steelhead'};
  const result=searchScoped(q);
  for(const place of result.places){
    const destination=searchScoped({...q,scope:scope(place.slug)});
    assert.equal(place.count,destination.total,place.label);
  }
  assert.equal(searchScoped({...q,scope:scope('Idaho')}).total,0);
});

test('broadening an Idaho search retains the matching listing and never mixes Oregon and Idaho evidence',()=>{
  const q={...DEFAULT_QUERY,species:'Rainbow trout',water:'Fly and wade water'};
  const merged='OG.0001277';
  for(const name of ['Idaho','Pacific Northwest','All US']){
    const result=searchScoped({...q,scope:name==='All US'?DEFAULT_QUERY.scope:scope(name)});
    assert.equal(result.ids.filter(id=>id===merged).length,1,name);
    const page=1+Math.floor(result.ids.indexOf(merged)/PAGE_SIZE);
    const row=searchScoped({...result.query,page}).rows.find(row=>row.id===merged);
    assert.match(row.place,/Idaho/);
    assert.ok(!searchScoped({...result.query,species:'Steelhead'}).ids.includes(merged));
  }
  assert.ok(!searchScoped({...q,scope:scope('Oregon')}).ids.includes(merged));
});

test('Michigan City salmon means the listed Indiana city, not every Michigan listing containing city',()=>{
  const read=interpretPhrase('Michigan City salmon',records,scopeGeo);
  const result=searchScoped(read.query);
  assert.ok(result.total>0);
  assert.equal(read.query.scope.name,'Indiana');
  assert.equal(read.query.species,'Salmon (any)');
  for(const record of records.filter(r=>result.ids.includes(r.id)))assert.match(record.hay,/\bmichigan city\b/);
});

test('all published route titles, profile links, state return links and sitemap membership', async t=>{
  const {PUBLIC_ORIGIN,LIVE_MARKETS,canonicalProfileUrl,isSearchPagePath}=load('lib/canonical-share');
  const {profileRedirectTarget}=load('lib/national-profiles/redirects');
  const {oregonGuides,guideSlug}=load('lib/registry');
  const {washingtonGuides}=load('lib/washington');
  const {ProfilePage}=load('lib/national-profiles/render');
  const {regionHref}=load('lib/state-areas');
  const sitemap=await load('app/sitemap').default();
  const urls=new Set(sitemap.map(x=>x.url));
  assert.equal(urls.size,sitemap.length);
  const paths=new Set();
  let thin=0,national=0,sources=0;
  async function check(path,route,params,name,excluded=false){
    assert.ok(!paths.has(path)&&isSearchPagePath(path)&&!profileRedirectTarget(path),path);
    paths.add(path);
    const props={params:Promise.resolve(params)};
    const meta=await route.generateMetadata(props);
    const url=canonicalProfileUrl(path);
    assert.equal(url,PUBLIC_ORIGIN+path);
    assert.equal(new URL(meta.alternates.canonical,PUBLIC_ORIGIN).href,url);
    assert.equal(urls.has(url),!excluded,path);
    assert.equal(meta.robots?.index===false,excluded,path);
    assert.ok(meta.title.includes(name)&&meta.title.endsWith('Rate Your Guide')&&meta.description.trim(),path);
    const slug=path.split('/')[1];
    const context=slug==='guides'?'Oregon fishing guide profile':slug==='washington'?'Washington fishing guide profile':
      'Fishing guide in '+LIVE_MARKETS.find(m=>m.slug===slug).state;
    assert.equal(meta.title,name+' | '+context+' | Rate Your Guide',path);
    if(meta.openGraph)assert.deepEqual([meta.openGraph.url,meta.openGraph.title,meta.twitter.title],[url,meta.title,meta.title]);
    const el=await route.default(props);
    const page=el.type===ProfilePage?ProfilePage(el.props):el;
    const entries=nodes(page);
    assert.deepEqual(entries.filter(x=>x.type==='h1').map(x=>x.props.children),[name],path);
    for(const {props} of entries){
      if(props.profilePath)assert.equal(props.profilePath,path);
      if(typeof props.href==='string'&&/^https?:/.test(props.href)){
        const target=new URL(props.href);
        assert.ok(target.hostname&&!target.username&&!target.password,path);
        sources++;
      }
    }
    return entries.map(e=>e.props.href).filter(Boolean);
  }
  for(const g of oregonGuides){
    const slug=guideSlug(g);
    await check('/guides/'+slug,load('app/guides/[slug]/page'),{slug},g.publicName??g.name);
  }
  for(const g of washingtonGuides)await check('/washington/'+g.id,load('app/washington/[id]/page'),{id:g.id},g.name);
  const registry=load('lib/national-profiles/profile-ids.json');
  for(const {slug,state} of LIVE_MARKETS){
    const data=load('lib/national-profiles/data/'+slug+'.json');
    const route=load('app/'+slug+'/[id]/page');
    const catalog=load('app/'+slug+'/catalog');
    const prefix=slug.replace(/-(.)/g,(_,letter)=>letter.toUpperCase());
    const regionIds=new Set(catalog[prefix+'Regions'].map(r=>r.id));
    const ids=new Set(catalog[prefix+'PublicListings'].map(r=>r.id));
    assert.deepEqual(new Set(registry.profiles[slug]),new Set(data.profiles.map(p=>p.id)));
    assert.equal(scope(slug).name,state);
    for(const p of data.profiles){
      national++;if(p.thin)thin++;
      const path='/'+slug+'/'+p.id;
      const links=await check(path,route,{id:p.id},p.name,Boolean(p.thin));
      assert.ok(ids.has(p.id)&&regionIds.has(p.regionId),path);
      for(const href of [regionHref(slug,p.regionId),'/'+slug,'/search?scope='+slug,...p.sources.map(s=>s.url)])assert.ok(links.includes(href),path);
    }
  }
  assert.deepEqual([paths.size,national,thin],[9087,7902,63]);
  const redirects=load('lib/national-profiles/profile-redirects.json').redirects;
  for(const {from,to,status} of redirects){
    assert.equal(status,301);assert.equal(profileRedirectTarget(from),to);
    assert.ok(!paths.has(from)&&paths.has(to),from);
  }
  for(const row of records)assert.ok(paths.has(row.href),row.id);
  for(const p of load('lib/national-profiles/profiles-index.json'))assert.ok(paths.has(p.path),p.path);
  for(const {state} of [...LIVE_MARKETS,{state:'Oregon'},{state:'Washington'}]){
    const query={...DEFAULT_QUERY,scope:scope(state)};
    const parsed=parseScopedQuery(new URL(scopedUrl(query),PUBLIC_ORIGIN).searchParams,scopeGeo);
    assert.equal(parsed.query.scope.name,state);
    const r=searchScoped(parsed.query);
    assert.ok(r.total>0&&new Set(r.ids).size===r.total);
    for(const row of r.rows)assert.ok(row.state===state||row.alsoIn?.includes(state));
  }
  t.diagnostic(JSON.stringify({profiles:paths.size,national,thin,sources,redirects:redirects.length,searchRows:records.length}));
});

// Tiny hook fixture for the keyed child of an already resolved account.
// All writes go into local arrays. Neither a browser nor an HTTP server runs.
function hooks(){
  let index=0;
  const slots=[];
  const react={
    useState(init){
      const i=index++;
      if(!(i in slots))slots[i]=typeof init==='function'?init():init;
      return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}];
    },
    useRef(value){return react.useState(()=>({current:value}))[0]},
    useMemo(fn,deps){
      const s=react.useRef({});
      if(!s.current.deps||deps.some((d,i)=>d!==s.current.deps[i]))s.current={value:fn(),deps};
      return s.current.value;
    },
    useCallback(fn,deps){return react.useMemo(()=>fn,deps)},
    useEffect(fn,deps){react.useMemo(fn,deps)},
  };
  return {react,async settle(child){
    let tree;
    for(let i=0;i<4;i++){index=0;tree=child.type(child.props);await new Promise(r=>setImmediate(r))}
    return nodes(tree);
  }};
}
const account={generation:1,id:'guide',token:async()=>'test',current:()=>true};
const win={location:{search:'?intent=claim',hash:''},addEventListener(){},removeEventListener(){},clearTimeout};
test('the latest claim website answer replaces or removes the prefilled official site', async()=>{
  const checklist=load('components/launch/AmenitiesChecklist.tsx');
  const data=load('lib/national-profiles/data/alabama.json');
  const {profileListing}=load('lib/national-profiles/render');
  const listing=data.profiles.map(profileListing).find(p=>checklist.draftFromListing(p).website);
  assert.ok(listing);
  for(const website of [{kind:'yes',url:'https://guide.example/'},{kind:'none',wantsWebsite:false},{kind:'unanswered'}]){
    const {react,settle}=hooks(),saved=[];
    const fixture=modules({},{
      react,'../useAccountScope':{useAccountScope:()=>account},'./AmenitiesChecklist':checklist,
      '@/lib/launch-client':{createLaunchClient:()=>({claimAvailability:async()=>true,claimStatus:async()=>'none',submitClaim:async()=>({id:'local'})})},
      './website-request-client':{},
      './guide-amenities-client':{createAmenitiesClient:()=>({save:async(_,args)=>saved.push(args)})},
    },win);
    const owner=fixture('components/launch/ClaimProfile.tsx').ClaimProfile({jurisdiction:'US',profilePath:'/alabama/example',sourceId:'example',amenitiesEnabled:true,listing});
    const form=(await settle(owner)).find(n=>n.type==='ClaimForm');
    assert.ok(form.props.initialWebsite);
    await form.props.onSubmit({website,businessName:listing.name});
    assert.equal(saved.length,1);
    assert.equal(saved[0].website,website.url);
  }
});

const auth={NEXT_PUBLIC_SUPABASE_URL:'https://offline.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture'};
const user={id:'12345678-0000-4000-8000-000000000003',email_confirmed_at:'yes'};
const req=body=>new Request('https://offline.invalid/',{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json'},body:JSON.stringify(body)});
const {handleLaunch}=load('lib/backend-launch/handler.mjs');
async function queue(env,role,kind){
  const calls=[];
  const createClient=()=>({auth:{getUser:async()=>({data:{user}})},rpc:async name=>{
    calls.push(name);return {data:name==='is_site_admin'?role:[]};
  }});
  const response=await handleLaunch(req({operation:'operator_queue',kind,offset:0,limit:10}),createClient,{...auth,...env});
  return {status:response.status,calls};
}
test('claims-only deployments have a reachable moderation queue and still reject non-admins', async()=>{
  const env={RMG_CLAIMS_ENABLED:'true',NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true'};
  assert.equal(modules(env)('lib/guide-claims').claimAvailability().open,true);
  assert.equal((await queue(env,true,'claim')).status,200);
  for(const role of [false,null,'true',0])assert.deepEqual(await queue(env,role,'claim'),{status:403,calls:['is_site_admin']});
  assert.equal((await queue(env,true,'report')).status,503);
  const response=await handleLaunch(req({operation:'session'}),()=>({
    auth:{getUser:async()=>({data:{user}})},rpc:async()=>({data:true}),
  }),{...auth,...env});
  assert.deepEqual(await response.json(),{authenticated:true,operator:true});
  for(const flags of [env,{RMG_CLAIMS_ENABLED:'true',RMG_WA_CLAIMS_ENABLED:'true'}]){
    const panel=await modules(flags)('app/admin/page').default({searchParams:Promise.resolve({})});
    assert.equal(panel.type,'AdminConsole');
    assert.equal(panel.props.claimsEnabled,true);
    assert.equal(panel.props.claimsOnly,true);
  }
  assert.equal((await modules()('app/admin/page').default({searchParams:Promise.resolve({})})).type,'main');
});

test('search rating links match profile gates, including both Washington pilot switches',()=>{
  const wa=records.find(r=>r.href.startsWith('/washington/'));
  const national=records.find(r=>r.source==='national'),oregon=records.find(r=>r.href.startsWith('/guides/'));
  for(const api of [false,true])for(const ui of [false,true])for(const catalog of [false,true]){
    const env={RMG_LAUNCH_ENABLED:String(api),NEXT_PUBLIC_RMG_LAUNCH_ENABLED:String(ui),RMG_WA_CATALOG_REVIEWS_ENABLED:String(catalog)};
    const {ResultCard}=modules(env)('components/ScopedSearchView.tsx');
    for(const record of [oregon,national,wa]){
      const links=nodes(ResultCard({record})).map(n=>n.props.href);
      assert.ok(links.includes(record.href));
      assert.equal(links.includes(record.href+'?intent=review#write-review'),api&&(record===wa?catalog:ui),record.href);
    }
  }
  for(const listed of [true,false])for(const prospective of [true,false]){
    const env={RMG_LAUNCH_ENABLED:'true',RMG_WA_LISTED_REVIEW_PILOT_SOURCE_ID:listed?wa.id:'',RMG_WA_REVIEW_PILOT_SOURCE_ID:prospective?wa.id:''};
    const {ResultCard}=modules(env)('components/ScopedSearchView.tsx');
    assert.equal(nodes(ResultCard({record:wa})).some(n=>n.props.className==='scoped-rate'),listed!==prospective);
  }
});

test('Delaware River and Virginia Beach stay intact when searching by place',()=>{
  for(const name of ['Delaware River','Virginia Beach']){
    const {query}=interpretPhrase(name,records,scopeGeo);
    const result=searchScoped(query);
    const expected=records.filter(r=>(' '+r.hay+' ').includes(' '+name.toLowerCase()+' ')).map(r=>r.id);
    assert.ok(expected.length>0);
    assert.deepEqual(new Set(result.ids),new Set(expected),name);
  }
});

test('profile and moderation switches individually, with missing dependencies and with invalid values',async t=>{
  const keys=[
    'NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED','NEXT_PUBLIC_RMG_CLAIMS_ENABLED',
    'NEXT_PUBLIC_RMG_LAUNCH_ENABLED','NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED','RMG_CLAIMS_ENABLED',
    'RMG_GUIDE_AMENITIES_ENABLED','RMG_GUIDE_OFFERINGS_ENABLED','RMG_GUIDE_PHOTOS_ENABLED','RMG_GUIDE_SUGGESTIONS_ENABLED',
    'RMG_INSTANT_REVIEWS_ENABLED','RMG_LAUNCH_ENABLED','RMG_LEGACY_LIVE_REVIEWS_ENABLED','RMG_OWNER_EQUIPMENT_UPDATES_ENABLED',
    'RMG_PREMIUM_BOOKING_ENABLED','RMG_PREMIUM_SEARCH_ENABLED',
    'RMG_TRIP_DISCOVERY_ENABLED','RMG_TRIP_FEATURES_ENABLED','RMG_WA_CATALOG_REVIEWS_ENABLED','RMG_WA_CLAIMS_ENABLED',
    'RMG_WA_GUIDE_PHOTOS_ENABLED','RYG_PROFILE_OPERATOR_FACTS',
  ];
  const flags=value=>Object.fromEntries(keys.map(k=>[k,value]));
  const all=flags('true'), cases=[{},flags('false'),all,flags('partial')];
  for(const key of keys)cases.push({[key]:'true'},{...all,[key]:undefined},{...all,[key]:'partial'});
  const data=load('lib/national-profiles/data/alabama.json'),profile=data.profiles.find(p=>!p.thin);
  const path='/alabama/'+profile.id;
  const id=records.find(r=>r.href.startsWith('/washington/')).id;
  const oregon=records.find(r=>r.href.startsWith('/guides/')).href.split('/').pop();
  const mocks={'@/components/launch/claim-callout-model':{nationalClaimName:()=>({name:profile.name})},
    '../guide-finder/pilot-operator-facts':{operatorFacts:()=>({details:['Local example'],url:'https://example.org/',checked:'2026-12-01'})}};
  for(const settings of cases){
    const env={...auth,...settings},on=k=>settings[k]==='true';
    const local=modules(env,mocks);
    const national=local('lib/national-profiles/render');
    const f=national.engagementFlags(env), ui=on('NEXT_PUBLIC_RMG_LAUNCH_ENABLED'),api=on('RMG_LAUNCH_ENABLED');
    const claims=on('RMG_CLAIMS_ENABLED'), visible=on('NEXT_PUBLIC_RMG_CLAIMS_ENABLED'), wa=claims&&on('RMG_WA_CLAIMS_ENABLED');
    const booking=on('RMG_PREMIUM_BOOKING_ENABLED'), photos=on('RMG_GUIDE_PHOTOS_ENABLED');
    const gates={reviews:ui,claims:visible,instantPublication:on('RMG_INSTANT_REVIEWS_ENABLED'),
      legacyLivePublication:on('RMG_LEGACY_LIVE_REVIEWS_ENABLED'),tripFeatures:on('RMG_TRIP_FEATURES_ENABLED'),smokingQuestion:on('RMG_GUIDE_SMOKED_QUESTION_ENABLED'),
      photos:claims&&visible&&photos,trips:on('RMG_GUIDE_OFFERINGS_ENABLED'),amenities:on('RMG_GUIDE_AMENITIES_ENABLED'),
      equipment:on('RMG_OWNER_EQUIPMENT_UPDATES_ENABLED')&&on('RMG_TRIP_DISCOVERY_ENABLED'),premium:visible&&claims&&booking};
    assert.deepEqual(f,gates);
    assert.equal(nodes(national.ProfilePage({data,profile,env})).some(e=>e.props['aria-label']==='Advertised trip details'),on('RYG_PROFILE_OPERATOR_FACTS'));
    const regional=async name=>nodes(await local(name).default({params:Promise.resolve({slug:oregon,id})}));
    const orPage=await regional('app/guides/[slug]/page'),waPage=await regional('app/washington/[id]/page');
    const usPage=nodes(national.ProfileEngagement({profile,path,env}));
    for(const page of [orPage,usPage,waPage]){
      const western=page===waPage;
      const claim=page.find(n=>n.type==='ClaimProfile'), reviews=page.find(n=>n.type==='GuideEngagement');
      if(reviews)assert.equal(reviews.props.smokingQuestionEnabled,on('RMG_GUIDE_SMOKED_QUESTION_ENABLED'));
      assert.equal(!!reviews,western?api&&on('RMG_WA_CATALOG_REVIEWS_ENABLED'):ui);
      assert.equal(!!claim,western?wa:visible);
      if(!claim)continue;
      assert.equal(!!claim.props.photoEditor,western?photos&&on('RMG_WA_GUIDE_PHOTOS_ENABLED'):gates.photos);
      assert.equal(!!claim.props.premiumEditor,western?booking:gates.premium);
      assert.equal(!!claim.props.approvedEditor,gates.trips);
      assert.equal(claim.props.amenitiesEnabled,gates.amenities&&claims);
    }
    const control=local('lib/guide-premium/profile-controls').premiumProfileControls(ui,env);
    assert.equal(control.searchEnabled,booking&&on('RMG_PREMIUM_SEARCH_ENABLED'));
    assert.equal(control.repliesEnabled,booking&&api&&ui&&on('NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED'));
    const open=claims&&visible||wa;
    assert.deepEqual(local('lib/guide-claims').claimAvailability(),{open,washington:wa});
    const admin=await local('app/admin/page').default({searchParams:Promise.resolve({})});
    assert.equal(admin.type==='AdminConsole',open||ui&&api);
    if(ui&&api){
      assert.equal(admin.props.suggestionsEnabled,on('RMG_GUIDE_SUGGESTIONS_ENABLED'));
      assert.equal(admin.props.claimsEnabled,open);
    }else if(open)assert.equal(admin.props.claimsOnly,true);
    else assert.equal(nodes(admin).some(n=>n.type==='AuthCheck'),on('NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED'));
  }
  t.diagnostic(keys.length+' switches, '+cases.length+' configurations');
});

const pendingPaths=load('lib/national-profiles/pending-engagement').pendingEngagementPaths;
test('every search card links to its own route and only offers a rating when open',()=>{
  for(const value of ['false','true']){
    const {ResultCard}=modules({RMG_LAUNCH_ENABLED:value,NEXT_PUBLIC_RMG_LAUNCH_ENABLED:value,RMG_WA_CATALOG_REVIEWS_ENABLED:value})('components/ScopedSearchView.tsx');
    for(const record of records){
      const links=nodes(ResultCard({record})).map(n=>n.props.href);
      assert.ok(links.includes(record.href),record.id);
      // A listing awaiting registration offers no rating yet.
      assert.equal(links.includes(record.href+'?intent=review#write-review'),value==='true'&&!pendingPaths.has(record.href),record.id);
    }
  }
});

test('claim entry links resolve to the same profile for all three catalogs',async t=>{
  const active=modules({RMG_CLAIMS_ENABLED:'true',NEXT_PUBLIC_RMG_CLAIMS_ENABLED:'true',RMG_WA_CLAIMS_ENABLED:'true'});
  const claim=active('app/claim/[id]/page').default,off=load('app/claim/[id]/page').default;
  const {oregonGuides,guideSlug}=load('lib/registry');
  const {washingtonGuides}=load('lib/washington');
  const ids=[
    ...oregonGuides.map(g=>[g.registration,'/guides/'+guideSlug(g)]),
    ...washingtonGuides.map(g=>[g.id,'/washington/'+g.id]),
    ...load('lib/national-profiles/profile-paths').nationalProfilePaths(),
  ];
  assert.equal(ids.length,9087);
  assert.equal(new Set(ids.map(([id])=>id)).size,ids.length);
  for(const [id,path] of ids){
    const route=new URL('/claim/'+id,'https://offline.invalid');
    const props={params:Promise.resolve({id:route.pathname.slice('/claim/'.length)})};
    await assert.rejects(claim(props),{message:'Redirect '+path+(pendingPaths.has(path)?'':'?intent=claim#claim-profile')});
    if(path.startsWith('/guides/')||path.startsWith('/washington/')){
      const entry=nodes(await off(props));
      assert.ok(entry.some(e=>e.props.href===path),path);
    }else await assert.rejects(off(props),{message:'Redirect '+path});
  }
  t.diagnostic(ids.length+' IDs, verified with claims on and off');
});

test('every state footer resolves to its region without falling back to All US',()=>{
  const view=load('components/StatePage.tsx').default;
  for(const {slug,state} of load('lib/canonical-share').LIVE_MARKETS){
    const page=load('app/'+slug+'/page').default();
    const links=nodes(view(page.props)).filter(n=>n.type==='a'&&n.props.href?.startsWith('/search?scope='));
    const href=links.at(-1).props.href;
    const {query,dropped}=parseScopedQuery(new URL(href,'https://offline.invalid').searchParams,scopeGeo);
    assert.deepEqual(dropped,[],slug+' '+href);
    assert.equal(query.scope.name,scopeGeo.stateRegion[state],slug);
    assert.equal(query.scope.kind,'macro');
  }
});
