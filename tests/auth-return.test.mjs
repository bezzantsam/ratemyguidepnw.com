import * as portCatalog from '../lib/trip-features/ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';

import * as ad from '../lib/website-plans/ad.mjs';
const require=createRequire(import.meta.url),ts=require('typescript');
function compile(path,imports={},globals={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,process:{env:{}},require:name=>imports[name]??require(name),...globals});
  return exports;
}
function find(node,predicate) {
  if(!node||typeof node!=='object') return;
  if(predicate(node)) return node;
  for(const child of [node.props?.children].flat(Infinity)){const result=find(child,predicate);if(result)return result}
}
function setup({returnPath,moderator=false,moderatorReview=null,authCheck=false,emailOnly=false,googleEnabled=true,claimIntent=false,profile='/guides/og-0002254',oauthReply=async()=>({data:{url:'https://provider.invalid'},error:null}),otpReply=async()=>({error:null}),storage=new Map(),getSession=async()=>({data:{session:null},error:null}),sessionStorage=new Map(),onSignedIn}={}) {
  const cells=[], scrolled=[];let cursor=0,effects=[],listener,oauth,otp,replaced;
  const location={origin:'https://preview.example',pathname:profile??'/saved',search:'?intent=review',hash:'#write-review'};
  const jobs=new Map(),events=new Map();let timer=0,signOutOptions;
  const browser={
    setTimeout(fn){jobs.set(++timer,fn);return timer},
    clearTimeout(id){jobs.delete(id)},
    addEventListener:(type,fn)=>events.set(type,fn),removeEventListener:type=>events.delete(type),
    location,history:{state:{existing:true},replaceState(_state,_title,path){
      replaced=path;
      const next=new URL(path,location.origin);
      Object.assign(location,{pathname:next.pathname,search:next.search,hash:next.hash});
    }},dispatchEvent(){},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    sessionStorage:{getItem:key=>sessionStorage.get(key)??null,setItem:(key,value)=>sessionStorage.set(key,value),removeItem:key=>sessionStorage.delete(key)},
  };
  let otpCalls=0;
  const auth={getSession,onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},signInWithOAuth:async arg=>{oauth=arg;return oauthReply()},signInWithOtp:async arg=>{otp=arg;otpCalls++;return otpReply()},signOut:async options=>{signOutOptions=options;return {error:null}}};
  const react={useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;return [cells[i],value=>{cells[i]=value}]},useRef(initial){const i=cursor++;if(!(i in cells))cells[i]={current:initial};return cells[i]},useEffect(fn){effects.push(fn)}};
  const canonical=compile('lib/canonical-share.ts');
  const directory=compile('lib/directory-url.ts',{'./directory-query':{},'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':{}},{URL,URLSearchParams});
  const context=compile('lib/review-search-return.ts',{'./directory-url':directory},{window:browser,URLSearchParams});
  const document={getElementById:id=>({scrollIntoView:()=>scrolled.push(id)})};
  const emailRequests=compile('lib/auth-email-request.ts',{},{window:browser});
  const panel=compile('components/AuthPanel.tsx',{react,'@/lib/website-plans/ad.mjs':ad,'@supabase/supabase-js':{createClient:()=>({auth})},'@/lib/canonical-share':canonical,'@/lib/review-search-return':context,'@/lib/auth-email-request':emailRequests},{window:browser,document,Event,URLSearchParams,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'public',NEXT_PUBLIC_RMG_GOOGLE_AUTH_ENABLED:googleEnabled?'true':undefined}}});
  return {profile,location,scrolled,get oauth(){return oauth},get otp(){return otp},get otpCalls(){return otpCalls},get replaced(){return replaced},get signOutOptions(){return signOutOptions},render(){cursor=0;effects=[];return panel.default({returnPath,profilePath:moderator?undefined:profile,moderator,moderatorReview,authCheck,emailOnly,claimIntent,onSignedIn})},start(){for(const fn of effects)fn()},resume(){events.get('pageshow')?.()},emit(session){listener('SIGNED_IN',session)},
    flush(){for(const [id,fn] of jobs){jobs.delete(id);fn()}}};
}

test('both sign-in methods keep the selected guide and review intent without putting it in the auth fragment',async()=>{
  const h=setup(),tree=h.render();
  h.location.search='?returnTo=%2F%3Fq%3DScott&intent=review';
  find(tree,n=>n.type==='button'&&n.props.children==='Continue with Google').props.onClick();
  assert.equal(h.oauth.options.redirectTo,`https://preview.example${h.profile}?intent=review`);
  const email=setup();
  email.location.search=h.location.search;
  find(email.render(),n=>n.type==='input').props.onChange({target:{value:'angler@example.invalid'}});
  const refreshed=email.render();
  find(refreshed,n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
  await new Promise(setImmediate);
  assert.equal(email.otp.options.emailRedirectTo,`https://preview.example${h.profile}?intent=review`);
});

test('the email return restores a validated rating search locally across same-origin tabs',async()=>{
 const storage=new Map(),start=setup({storage,emailOnly:true});
 const target='/guides?q=Scott+Wolfe&state=Oregon';
 start.location.search='?intent=review&returnTo='+encodeURIComponent(target);
 assert.equal(find(start.render(),n=>n.type==='button'&&n.props.children==='Continue with Google'),undefined);
 find(start.render(),n=>n.type==='input').props.onChange({target:{value:'angler@example.invalid'}});
 find(start.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
 await new Promise(setImmediate);
 assert.equal(start.otp.options.emailRedirectTo,`https://preview.example${start.profile}?intent=review`);

 const callback=setup({storage});
 callback.render();callback.start();
 callback.location.pathname='/guides/og-0000359';
 callback.emit({user:{email:'angler@example.invalid'}});callback.flush();
 assert.equal(callback.replaced,undefined);
 callback.location.pathname=callback.profile;
 callback.location.hash='#access_token=private';
 callback.emit({user:{email:'angler@example.invalid'}});callback.flush();
 assert.equal(callback.replaced,undefined);
 callback.location.hash='';
 callback.emit({user:{email:'angler@example.invalid'}});callback.flush();
 assert.equal(callback.replaced,`${start.profile}?intent=review&returnTo=${encodeURIComponent(target)}#write-review`);
 assert.equal(storage.size,0);
 assert.deepEqual(callback.scrolled,['write-review']);
});

test('the email return ignores expired or unsafe stored search context',()=>{
 for(const [target,expiresAt] of [
  ['/guides?q=expired',Date.now()-1],
  ['//outside.example/guides',Date.now()+1000],
  ['/guides?state=Oregon&state=Washington',Date.now()+1000],
  ['/write-review?q=Scott',Date.now()+1000], // patch 52: the retired finder page is no longer a return target
 ]){
  const storage=new Map(),h=setup({storage});
  storage.set('rmg-review-search:'+h.profile,JSON.stringify({target,expiresAt}));
  h.render();h.start();h.emit({user:{email:'angler@example.invalid'}});h.flush();
  assert.equal(h.replaced,`${h.profile}?intent=review#write-review`);
  assert.equal(storage.size,0);
 }
});

test('auth callback never overwrites an unconsumed token fragment',()=>{
  const h=setup();h.render();h.start();
  h.location.hash='#access_token=private';h.emit({user:{email:'angler@example.invalid'}});h.flush();
  assert.equal(h.replaced,undefined);
  assert.deepEqual(h.scrolled,[]);
  h.location.hash='';h.emit({user:{email:'angler@example.invalid'}});h.flush();
  assert.equal(h.replaced,`${h.profile}?intent=review#write-review`);
});

test('a published review returns to the same review after sign-in',()=>{
  const h=setup(),id='10000000-0000-4000-8000-000000000001';h.location.search='';h.location.hash=`#review-${id}`;
  const tree=h.render();find(tree,n=>n.type==='button'&&n.props.children==='Continue with Google').props.onClick();
  assert.equal(h.oauth.options.redirectTo,`https://preview.example${h.profile}?review=${id}`);
  h.start();h.location.search=`?review=${id}`;h.location.hash='';h.emit({user:{email:'angler@example.invalid'}});h.flush();
  assert.equal(h.replaced,`${h.profile}#review-${id}`);
});

test('moderator sign-in offers only email and returns to the same origin /admin without creating a user',async()=>{
 const h=setup({moderator:true});h.render();h.start();await new Promise(setImmediate);const tree=h.render();
 assert.equal(find(tree,n=>n.type==='button'&&n.props.children==='Continue with Google'),undefined);
 h.location.search='?next=/guides';h.location.hash='#write-review';
 find(tree,n=>n.type==='input').props.onChange({target:{value:' moderator@example.invalid '}});
 find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
 await new Promise(setImmediate);
 assert.equal(h.otp.email,'moderator@example.invalid');
 assert.equal(h.otp.options.emailRedirectTo,'https://preview.example/admin');
 assert.equal(h.otp.options.shouldCreateUser,false);
 await new Promise(setImmediate);
 assert.ok(find(h.render(),n=>String(n.props?.children).includes('Request accepted for moderator@example.invalid')));
 h.emit({user:{email:'moderator@example.invalid'}});
 assert.ok(find(h.render(),n=>n.type==='button'&&n.props.children==='Sign out'));
 assert.equal(h.replaced,undefined);
});

test('moderator sign-in keeps unknown outcomes distinct from definite provider rejection',async()=>{
 for(const [otpReply,notice,resend] of [
  [async()=>({error:{status:400,message:'provider detail'}}),/Couldn’t request a sign-in link/,false],
  [async()=>{throw Error('network detail')},/We couldn’t confirm a new link/,true],
  [async()=>({error:{status:0,message:'network detail'}}),/We couldn’t confirm a new link/,true],
 ]){
  const h=setup({moderator:true,otpReply});
  h.location.hash='#error_code=otp_expired';
  h.render();h.start();await new Promise(setImmediate);
  assert.ok(find(h.render(),n=>n.props?.children==='This sign-in link could not be used. Request a new link below.'));
  find(h.render(),n=>n.type==='input').props.onChange({target:{value:'moderator@example.invalid'}});
  const send=(tree,label)=>find(tree,n=>n.type==='button'&&n.props.children===label);
  send(h.render(),'Email me a sign-in link').props.onClick();
  await new Promise(setImmediate);
  const tree=h.render();
  assert.match(find(tree,n=>n.props?.role==='status').props.children,notice);
  assert.equal(send(tree,resend?'Resend sign-in link':'Email me a sign-in link').props.disabled,resend);
 }
});

test('throttled email sign-in gives both roles a recovery path without exposing provider details',async()=>{
 const cases=[
  {moderator:true,error:{status:429}},
  {authCheck:true,error:{status:429}},
  {emailOnly:true,error:{code:'over_email_send_rate_limit'}},
  {emailOnly:true,error:{code:'over_request_rate_limit'}},
 ];
 for(const {error,...role} of cases){
  const h=setup({...role,otpReply:async()=>({error:{...error,message:'Private provider detail'}})});
  h.render();h.start();await new Promise(setImmediate);
  find(h.render(),n=>n.type==='input').props.onChange({target:{value:'participant@example.invalid'}});
  find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
  await new Promise(setImmediate);
  const text=find(h.render(),n=>n.props?.role==='status').props.children;
  assert.match(text,error.code==='over_email_send_rate_limit'?/^Email sending is temporarily limited/:/^Too many sign-in requests/);
  assert.match(text,/participant@example.invalid/);
 }
});

test('the sign-in check lets server verification own the status after browser authentication',async()=>{
 const h=setup({authCheck:true});
 h.render();h.start();await new Promise(setImmediate);
 h.emit({user:{email:'participant@example.invalid'}});
 const tree=h.render();
 assert.equal(find(tree,n=>n.props?.children==='Signed in.'),undefined);
 assert.ok(find(tree,n=>n.type==='button'&&n.props.children==='Sign out'));
});

test('legacy and new public hosts keep guide and moderator email callbacks on the initiating host',async()=>{
  for(const origin of ['https://ratemyguidepnw.vercel.app','https://rateyourguide.com']){
    for(const moderator of [false,true]){
      const h=setup({moderator});
      h.location.origin=origin;
      h.render();h.start();await new Promise(setImmediate);
      find(h.render(),n=>n.type==='input').props.onChange({target:{value:'fixture@example.invalid'}});
      find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
      await new Promise(setImmediate);
      assert.equal(h.otp.options.emailRedirectTo,origin+(moderator?'/admin':h.profile+'?intent=review'));
    }
  }
});


test('provider events defer follow-up reads and win over a stale initial user result',async()=>{
  let complete,notice=0;
  const h=setup({moderator:true,getSession:()=>new Promise(resolve=>{complete=resolve}),onSignedIn:()=>{notice++}});
  assert.ok(find(h.render(),n=>n.props?.children==='Checking sign-in…'));
  h.start();
  h.emit({user:{email:'current@example.invalid'}});
  assert.equal(notice,0);
  complete({data:{session:{user:{email:'stale@example.invalid'}}}});
  await new Promise(setImmediate);
  const tree=h.render();
  assert.ok(find(tree,n=>n.type==='strong'&&n.props.children==='current@example.invalid'));
  assert.equal(find(tree,n=>n.type==='strong'&&n.props.children==='stale@example.invalid'),undefined);
  h.flush();
  assert.equal(notice,1);
  find(tree,n=>n.type==='button'&&n.props.children==='Sign out').props.onClick();
  await new Promise(setImmediate);
  assert.equal(h.signOutOptions.scope,'local');
});

test('Google is opt-in and only appears on ordinary angler surfaces',()=>{
 const button=tree=>find(tree,n=>n.type==='button'&&n.props.children==='Continue with Google');
 for(const flags of [{googleEnabled:false},{moderator:true},{authCheck:true},{emailOnly:true}]){
  const h=setup(flags);
  assert.equal(button(h.render()),undefined);
 }
 const saved=setup({profile:null});
 saved.location.pathname='/saved';
 saved.location.search='?returnTo=//outside.example';
 button(saved.render()).props.onClick();
 assert.equal(saved.oauth.options.redirectTo,'https://preview.example/saved');
 const wa=setup({profile:'/washington/wa-021',claimIntent:true});
 button(wa.render()).props.onClick();
 assert.equal(wa.oauth.options.redirectTo,'https://preview.example/washington/wa-021?intent=claim');
 const waReview=setup({profile:'/washington/wa-021'});
 waReview.location.search='?intent=claim';
 button(waReview.render()).props.onClick();
 assert.equal(waReview.oauth.options.redirectTo,'https://preview.example/washington/wa-021');
 const or=setup({profile:'/guides/og-0002254',claimIntent:true});
 button(or.render()).props.onClick();
 assert.equal(or.oauth.options.redirectTo,'https://preview.example/guides/og-0002254?intent=claim');
});

test('Google callback cancellation restores claim and review context without exposing provider details',()=>{
 for(const claimIntent of [false,true]){
  const profile=claimIntent?'/guides/og-0002254':'/washington/wa-021',h=setup({profile,claimIntent});
  h.location.search=claimIntent?'?intent=claim&error=access_denied&error_description=provider-private':'?intent=review';
  h.location.hash=claimIntent?'':'#error=access_denied&error_description=provider-private';
  h.render();h.start();
  const tree=h.render();
  assert.equal(find(tree,n=>n.props?.role==='status').props.children,'Google sign-in was canceled. Try again or use email.');
  assert.equal(h.replaced,profile+(claimIntent?'?intent=claim#claim-profile':'?intent=review#write-review'));
  assert.equal(find(tree,n=>n.type==='button'&&n.props.children==='Continue with Google').props.disabled,false);
 }
});

test('Google failure or browser Back restores email and Google actions',async()=>{
 const button=(tree,label)=>find(tree,n=>n.type==='button'&&n.props.children===label);
 for(const oauthReply of [async()=>({error:{message:'private'}}),async()=>{throw Error('private')}]){
  const h=setup({oauthReply});
  button(h.render(),'Continue with Google').props.onClick();
  await new Promise(setImmediate);
  const tree=h.render();
  assert.equal(find(tree,n=>n.props?.role==='status').props.children,'Couldn’t complete Google sign-in. Try again or use email.');
  assert.equal(button(tree,'Continue with Google').props.disabled,false);
 }
 const h=setup();h.render();h.start();
 button(h.render(),'Continue with Google').props.onClick();
 await new Promise(setImmediate);
 assert.equal(button(h.render(),'Continue with Google').props.disabled,true);
 h.resume();
 assert.equal(button(h.render(),'Continue with Google').props.disabled,false);
});

test('rapid email clicks send once and reload keeps the accepted mailbox',async()=>{
 const sessionStorage=new Map(),h=setup({moderator:true,sessionStorage});
 h.render();h.start();await new Promise(setImmediate);
 find(h.render(),node=>node.type==='input').props.onChange({target:{value:'first@example.invalid'}});
 const click=find(h.render(),node=>node.props?.children==='Email me a sign-in link').props.onClick;
 click();click();click();
 await new Promise(setImmediate);
 assert.equal(h.otpCalls,1);
 const reload=setup({moderator:true,sessionStorage});
 reload.render();reload.start();await new Promise(setImmediate);
 assert.equal(find(reload.render(),node=>node.type==='input').props.value,'first@example.invalid');
 find(reload.render(),node=>node.type==='input').props.onChange({target:{value:'second@example.invalid'}});
 const second=find(reload.render(),node=>node.type==='button'&&typeof node.props.children==='string'&&/sign-in link$/.test(node.props.children));
 second.props.onClick();await new Promise(setImmediate);
 assert.equal(reload.otpCalls,1);
 assert.equal(reload.otp.email,'second@example.invalid');
});

test('a usable session that arrives before the request suppresses OTP without sign-out',async()=>{
 let signedIn=false;
 const h=setup({moderator:true,getSession:async()=>({data:{session:signedIn?{user:{email:'one@example.invalid'}}:null},error:null})});
 h.render();h.start();await new Promise(setImmediate);
 find(h.render(),node=>node.type==='input').props.onChange({target:{value:'one@example.invalid'}});
 signedIn=true;
 find(h.render(),node=>node.props?.children==='Email me a sign-in link').props.onClick();
 await new Promise(setImmediate);
 assert.equal(h.otpCalls,0);
 assert.ok(find(h.render(),node=>node.props?.children==='Sign out'));
});

test('moderator sign-in retains the validated review reference and Oregon suffix in a same-origin callback',async()=>{
 const id='a0000000-0000-4000-8000-000000000001';
 const h=setup({moderator:true,moderatorReview:{id,source:{sourceId:'OG.9999001.F&F'}}});
 h.render();h.start();await new Promise(setImmediate);
 find(h.render(),n=>n.type==='input').props.onChange({target:{value:'moderator@fixture.invalid'}});
 find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
 await new Promise(setImmediate);
 assert.equal(h.otp.options.emailRedirectTo,'https://preview.example/admin?source=OG.9999001.F%26F&review='+id);
 assert.equal(h.otp.options.shouldCreateUser,false);
});

test('website email sign-in keeps only the checkout UUID and fixed return marker', async()=>{
  const path='/website-checkout/3c1f0a2e-5b7d-4e8f-9a01-23456789abcd';
  for(const suffix of ['', '?checkout=return', '?returnTo=https://foreign.invalid', '#x', '/next']){
    const h=setup({profile:null,authCheck:true,emailOnly:true,returnPath:path+suffix});
    find(h.render(),n=>n.type==='input').props.onChange({target:{value:'guide@example.invalid'}});
    find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
    await new Promise(setImmediate);
    const dest=new URL(h.otp.options.emailRedirectTo);
    assert.equal(dest.origin,h.location.origin);
    assert.equal(dest.pathname+dest.search,['','?checkout=return'].includes(suffix)?path+suffix:'/saved');
    assert.equal(dest.hash,'');
  }
});

test('checkout isolates account changes and refreshes an uncertain return without offering a second payment', async()=>{
  let listener,timer,session={user:{id:'first'},access_token:'fixture'},cursor=0;
  const cells=[],effects=[],replies=[
    {offer:{plan:'starter',billing:'monthly',expiresAt:'2030-01-01',amounts:{recurring:1900}},canPay:true,founding:{spotsLeft:0}},
    {businessName:'Private Guide',subscription:{plan:'starter',billing:'monthly',status:'active',active:false},canManage:true},
  ];
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;
      return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v}]},
    useEffect(fn){effects.push(fn)},
  };
  const client={auth:{getSession:async()=>({data:{session}}),onAuthStateChange(fn){
    listener=fn;return {data:{subscription:{unsubscribe(){}}}};
  }}};
  const page=compile('components/WebsiteCheckout.tsx',{react,'./AuthPanel':{client},
    '@/lib/website-plans/plans.mjs':{WEBSITE_PLANS:[],FOUNDING_OFFER:{trialDays:90,months:3}}},{
    window:{setTimeout(fn){timer=fn},clearTimeout(){timer=null}},
    queueMicrotask,
    fetch:async(_,init)=>{
      assert.equal(JSON.parse(init.body).operation,'view');
      return replies.length?Response.json(replies.shift()):new Response(null,{status:503});
    },
  });
  function render(fn,props,start=0){cursor=start;effects.length=0;return fn(props)}
  function text(node){
    if(Array.isArray(node))return node.map(text).join('');
    return typeof node==='string'?node:textChild(node);
  }
  function textChild(node){return node?.props?text(node.props.children):''}
  const props={requestId:'3c1f0a2e-5b7d-4e8f-9a01-23456789abcd',result:'return'};
  const owner=()=>render(page.default,props);
  owner();const cleanup=effects[0]();
  await new Promise(setImmediate);
  assert.match(text(owner()),/Don’t pay again/);
  assert.doesNotMatch(text(owner()),/Approve and pay/);
  timer();
  await new Promise(setImmediate);
  assert.match(text(owner()),/Private Guide.*Not confirmed yet.*Manage billing/);
  assert.doesNotMatch(text(owner()),/Don’t pay again|· Active/);
  session={user:{id:'second'},access_token:'other'};
  listener('SIGNED_IN',session);
  assert.doesNotMatch(text(owner()),/Private Guide/,'the previous account disappears at once');
  await new Promise(setImmediate);
  assert.match(text(owner()),/couldn’t check billing/);
  assert.doesNotMatch(text(owner()),/Private Guide|Nothing has been charged/);
  replies.push({subscription:{plan:'starter',billing:'monthly',status:'active',active:true},canManage:true});
  find(owner(),n=>n.type==='button'&&n.props.children==='Refresh billing status').props.onClick();
  cleanup();owner();effects[0]();
  await new Promise(setImmediate);
  assert.match(text(owner()),/· Active/,'Refresh recovers after a failed check');
});

test('the website form sign-in link remembers a visit from the ad, and only then',async()=>{
  for(const [mark,expected] of [[null,'/guide-websites?intent=website'],['visit','/guide-websites?intent=website&ad=1']]){
    const h=setup({returnPath:'/guide-websites',emailOnly:true,authCheck:true,profile:null,sessionStorage:new Map(mark?[[ad.AD_STORAGE_KEY,mark]]:[])});
    find(h.render(),n=>n.type==='input').props.onChange({target:{value:'guide@example.invalid'}});
    find(h.render(),n=>n.type==='button'&&n.props.children==='Email me a sign-in link').props.onClick();
    await new Promise(setImmediate);
    assert.equal(h.otp.options.emailRedirectTo,'https://preview.example'+expected);
  }
});
