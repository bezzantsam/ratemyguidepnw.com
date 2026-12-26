// Run with node --test tests/account-scope.test.mjs. No network or real sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){
  let resolve;
  const promise=new Promise(done=>{resolve=done});
  return {promise,resolve};
}

// Render the account boundary and its keyed child. No DOM or real auth provider.
function fixture(clock={}){
  let listener,session=null,frame,childKey;
  const auth={
    onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
    getSession:async()=>({data:{session}}),
  };
  function change(id){
    session=id?{user:{id},access_token:'test-'+id}:null;
    listener('change',session);
  }
  const data=new Map();
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const window={localStorage:storage,sessionStorage:storage,setTimeout,clearTimeout,...clock,
    addEventListener(){},removeEventListener(){},location:{search:'?intent=claim',hash:''}};
  const react={
    useId:()=>':form:',
    useState(init){
      const f=frame,i=f.index++;
      if(!(i in f))f[i]=typeof init==='function'?init():init;
      return [f[i],next=>{f[i]=typeof next==='function'?next(f[i]):next}];
    },
    useRef(value){return react.useState(()=>({current:value}))[0]},
    useEffect(fn,deps){
      const slot=react.useRef({});
      if(slot.current.deps&&deps.every((d,i)=>d===slot.current.deps[i]))return;
      slot.current.cleanup?.();
      slot.current={deps,cleanup:fn()};
    },
    useMemo(fn,deps){
      const slot=react.useRef({});
      if(!slot.current.deps||deps.some((d,i)=>d!==slot.current.deps[i]))slot.current={deps,value:fn()};
      return slot.current.value;
    },
    useCallback(fn,deps){return react.useMemo(()=>fn,deps)},
  };
  const jsx=(type,props,key)=>({type,props,key});
  const requests=[],claim=deferred();
  const imports={
    react,'react/jsx-runtime':{jsx,jsxs:jsx},'./AuthPanel':{client:{auth}},
    'next/link':{},'@/lib/website-plans/plans.mjs':{WEBSITE_PLANS:[],OPEN_WEBSITE_PLANS:[],FOUNDING_OFFER:{trialDays:90,months:3},GUIDE_SITE_DEMO_URL:'https://sites.rateyourguide.com',isOpenPlan:()=>true,US_STATES:[]},
    '@/lib/launch-client':{createLaunchClient:()=>({claimAvailability:async()=>true,claimStatus:async()=>'none',
      submitClaim:()=>claim.promise})},
    './ClaimForm':{ClaimForm:'claim'},'./AmenitiesChecklist':{AmenitiesChecklist:'checklist',
      draftFromListing:()=>({}),amenitiesFromDraft:amenities=>({amenities})},
    './guide-amenities-client':{createAmenitiesClient:()=>({save:()=>requests.push('amenities')})},
    './website-request-client':{readFoundingSpots:async()=>null,sendClaimWebsiteRequest:()=>requests.push('website')},
    '@/lib/guide-amenities/quick-picks.mjs':{quickPickRegion:()=>''},
    '@/lib/site-preview/paths.mjs':{sitePreviewPath:()=>null},
  };
  function load(name){
    const fileName='components/'+name;
    const code=ts.transpileModule(readFileSync(fileName,'utf8'),{fileName,compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
    const exports={};
    vm.runInNewContext(code,{exports,require:k=>imports[k]??{},window,URL,URLSearchParams,AbortController,
      crypto:{randomUUID},fetch:async()=>{throw Error('unexpected request')}});
    return exports;
  }
  imports['./useAccountScope']=imports['../useAccountScope']=load('useAccountScope.ts');
  const outer=[];
  let child=[];
  function render(Component,props={}){
    frame=outer;frame.index=0;
    const el=Component(props);
    if(typeof el.type!=='function')return el;
    if(childKey!==el.key){
      for(const slot of child)slot?.current?.cleanup?.();
      child=[];childKey=el.key;
    }
    frame=child;frame.index=0;
    return el.type(el.props);
  }
  async function settle(Component,props){
    let tree;
    for(let n=0;n<4;n++){tree=render(Component,props);await tick()}
    return tree;
  }
  return {load,change,render,settle,data,auth,requests,claim};
}
function elements(node){
  if(Array.isArray(node))return node.flatMap(elements);
  return node?.props?[node,...elements(node.props.children)]:[];
}

for(const [file,field,legacy] of [
  ['WebsiteRequestForm.tsx','textarea','ryg:website-request:v1'],
  ['ListingSuggestionForm.tsx','input','ryg:listing-suggestion:v1'],
]){
  test(file+' isolates a draft across sign-out, direct switches and same-user refresh',async()=>{
    const h=fixture(), Form=h.load(file).default, props={initialName:'',initialState:''};
    const input=async()=>elements(await h.settle(Form,props)).find(e=>e.type===field).props;
    h.data.set(legacy,'old');
    const guest=await input();
    assert.equal(h.data.size,0);
    guest.onChange({target:{value:'first draft'}});
    assert.equal(h.data.size,0);
    h.change('A');
    const signedIn=await input();
    assert.equal(signedIn.value,'');
    signedIn.onChange({target:{value:'first draft'}});
    h.change('A');
    const prior=await input();
    assert.equal(prior.value,'first draft');
    h.change('B');
    prior.onChange({target:{value:'late edit'}});
    assert.equal((await input()).value,'');
    h.change(null);
    const anonymous=await input();
    assert.equal(anonymous.value,'');
    anonymous.onChange({target:{value:'unowned edit'}});
    h.change('A');
    assert.equal((await input()).value,'first draft');
    assert.ok(![...h.data.values()].some(v=>v.includes('unowned edit')));
  });
}

test('stale session reads cannot replace the current account or authorize a subsequent write',async()=>{
  const h=fixture(), initial=deferred(), pending=deferred();
  h.auth.getSession=()=>initial.promise;
  const scope=h.load('useAccountScope.ts').useAccountScope;
  const get=()=>h.render(()=>({type:'scope',props:scope()})).props;
  get();
  h.change('A');
  initial.resolve({data:{session:null}});
  await tick();
  const first=get();
  assert.equal(first.id,'A');
  h.auth.getSession=()=>pending.promise;
  const value=first.token();
  h.change('B');
  pending.resolve({data:{session:{user:{id:'A'},access_token:'synthetic'}}});
  assert.equal(await value,null);
  assert.equal(await get().token(),null);
  assert.equal(get().id,'B');
});

test('signing back into the same account cannot revive a stale callback',async()=>{
  const h=fixture();
  const scope=h.load('useAccountScope.ts').useAccountScope;
  const get=()=>h.render(()=>({type:'scope',props:scope()})).props;
  get();
  h.change('A');
  const old=get();
  h.change(null);
  h.change('A');
  old.expire();
  assert.equal(old.current(),false);
  assert.equal(await old.token(),null);
  assert.equal(get().id,'A');
  assert.notEqual(get().generation,old.generation);
  assert.equal(await get().token(),'test-A');
});

test('claim intake resets on switch and an old receipt cannot send follow-up writes',async()=>{
  const h=fixture(), Form=h.load('launch/ClaimProfile.tsx').ClaimProfile;
  const props={sourceId:'listing',profilePath:'/guides/listing',amenitiesEnabled:true};
  await h.settle(Form,props);h.change('A');
  const form=async()=>elements(await h.settle(Form,props)).find(e=>e.type==='claim').props;
  elements((await form()).intake).find(e=>e.type==='checklist').props.onChange({businessName:'private'});
  const old=await form();
  assert.equal(old.businessName,'private');
  const result=old.onSubmit({website:{kind:'none',wantsWebsite:true},businessName:'private'});
  h.change('B');
  assert.equal((await form()).businessName,'');
  h.claim.resolve({id:'old'});
  await result;
  assert.deepEqual(h.requests,[]);
});

for(const [file,kind] of [['WebsiteRequestForm.tsx','textarea'],['ListingSuggestionForm.tsx','input']]){
 test(file+' anonymous edits cannot overwrite a different visitor’s saved work',async()=>{
  const h=fixture(), Form=h.load(file).default, props={initialName:'',initialState:''};
  const field=async()=>elements(await h.settle(Form,props)).find(e=>e.type===kind).props;
  await field();h.change('B');
  (await field()).onChange({target:{value:'saved by B'}});
  h.change(null);
  (await field()).onChange({target:{value:'guest private'}});
  h.change('B');
  assert.equal((await field()).value,'saved by B');
  assert.ok(![...h.data.values()].some(v=>v.includes('guest private')));
 });
}

for(const [file,kind] of [['WebsiteRequestForm.tsx','textarea'],['ListingSuggestionForm.tsx','input']]){
  test(file+' refuses a stale sign-in notification when the session still belongs to B',async()=>{
    const h=fixture(), Form=h.load(file).default, props={initialName:'',initialState:''};
    const field=async()=>elements(await h.settle(Form,props)).find(e=>e.type===kind)?.props;
    await field();
    h.change('A');
    (await field()).onChange({target:{value:'A private draft'}});
    h.change('B');
    (await field()).onChange({target:{value:'B private draft'}});
    // A delayed notification disagrees with the session returned by the provider.
    h.auth.getSession=async()=>({data:{session:{user:{id:'B'},access_token:'test-B'}}});
    h.change('A');
    assert.equal((await field())?.value,'B private draft');
  });
}

test('a deferred owner check cannot revive A after B takes over',async()=>{
  const h=fixture(), Form=h.load('WebsiteRequestForm.tsx').default;
  const notes=async()=>elements(await h.settle(Form)).find(e=>e.type==='textarea')?.props;
  await notes();h.change('A');
  (await notes()).onChange({target:{value:'A private draft'}});
  h.change(null);await notes();
  const get=h.auth.getSession, pending=deferred();
  h.auth.getSession=()=>pending.promise;
  h.change('A');
  assert.equal(await notes(),undefined);
  h.auth.getSession=get;h.change('B');
  (await notes()).onChange({target:{value:'B private draft'}});
  pending.resolve({data:{session:{user:{id:'A'},access_token:'test-A'}}});
  assert.equal((await notes()).value,'B private draft');
});

for(const [file,kind] of [['WebsiteRequestForm.tsx','textarea'],['ListingSuggestionForm.tsx','input']]){
  for(const stage of ['initial','switch']){
    test(file+' shows an unsigned form after a stalled '+stage+' read and ignores its late answer',async()=>{
      const timers=new Map();
      const h=fixture({
        setTimeout(fn,ms){const key={ms};timers.set(key,fn);return key},
        clearTimeout(key){timers.delete(key)},
      });
      const Form=h.load(file).default, props={initialName:'',initialState:''};
      const field=async()=>elements(await h.settle(Form,props)).find(e=>e.type===kind)?.props;
      const read=h.auth.getSession, pending=deferred();
      if(stage==='switch'){
        await field();h.change('A');
        (await field()).onChange({target:{value:'A private'}});
      }
      h.auth.getSession=()=>pending.promise;
      if(stage==='switch')h.change('B');
      assert.equal(await field(),undefined);
      for(const [key,fn] of timers)if(key.ms<=10000){timers.delete(key);fn()}
      const guest=await field();
      assert.equal(guest?.value,'','editing must resume without any saved account data');
      guest.onChange({target:{value:'guest only'}});
      pending.resolve({data:{session:{user:{id:'A'}}}});
      assert.equal((await field()).value,'guest only');
      assert.ok(![...h.data.values()].some(v=>v.includes('guest only')));
      h.auth.getSession=read;h.change('B');
      assert.equal((await field()).value,'');
      assert.ok([...timers.keys()].every(key=>key.ms===0)); // Only the website return scroll may remain.
    });
  }
  test(file+' discards errored session data and invalidates a read on sign-out',async()=>{
    const h=fixture(),Form=h.load(file).default, props={initialName:'',initialState:''};
    const field=async()=>elements(await h.settle(Form,props)).find(e=>e.type===kind)?.props;
    await field();h.change('A');
    (await field()).onChange({target:{value:'A private'}});
    const pending=deferred();
    h.auth.getSession=()=>pending.promise;h.change('B');
    assert.equal(await field(),undefined);
    h.change(null);
    pending.resolve({data:{session:{user:{id:'A'}}}});
    assert.equal((await field()).value,'');
    h.auth.getSession=async()=>{throw Error('offline')};h.change('B');
    assert.equal((await field()).value,'');
    h.auth.getSession=async()=>({error:Error('offline'),data:{session:{user:{id:'A'}}}});
    h.change('B');
    assert.equal((await field()).value,'');
  });
}
