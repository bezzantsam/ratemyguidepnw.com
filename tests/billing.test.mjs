// Synthetic sessions, deferred API responses and a redirect spy. No browser or payment service.
import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,nodes} from './release-offline.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const session=id=>id?{user:{id},access_token:id}:null;
const reply=data=>({ok:true,status:200,json:async()=>data});
const plan=(name,requestId='one')=>reply({requestId,businessName:name+' private',canManage:true,canPay:true,
  subscription:{plan:'starter',billing:'annual',status:'active',active:true},
  offer:{plan:'starter',billing:'annual',expiresAt:'2030-01-01',amounts:{recurring:100}},founding:{}});

function fixture(respond){
  let i,listener,id='A',requestId='one';
  const slots=[],calls=[],redirects=[];
  const react={
    useState(initial){
      const j=i++;
      if(!(j in slots))slots[j]=typeof initial==='function'?initial():initial;
      return [slots[j],v=>slots[j]=typeof v==='function'?v(slots[j]):v];
    },
    useRef(v){return react.useState(()=>({current:v}))[0]},
    useMemo(fn,deps){
      const r=react.useRef({});
      if(!r.current.deps||deps.some((d,k)=>r.current.deps[k]!==d))r.current={value:fn(),deps};
      return r.current.value;
    },
    useEffect(fn,deps){
      const r=react.useRef({});
      react.useMemo(()=>{r.current.cleanup?.();r.current.cleanup=fn()},deps);
    },
    useCallback(fn,deps){return react.useMemo(()=>fn,deps)},
  };
  const auth={
    onAuthStateChange(cb){listener=cb;return {data:{subscription:{unsubscribe(){}}}}},
    getSession:async()=>({data:{session:session(id)}}),
  };
  const load=modules({mocks:{react,'./AuthPanel':{client:{auth}}},
    window:{location:{assign:url=>redirects.push(url)},setTimeout,clearTimeout},
    fetch:async(_,init)=>{
      const call={...JSON.parse(init.body),owner:init.headers.Authorization.slice(7)};
      calls.push(call);
      return respond(call);
    }});
  const View=load('components/WebsiteCheckout.tsx').default;
  function render(){
    i=0;
    const list=nodes(View({requestId,result:null}));
    return {
      name:list.find(e=>e.type==='h2')?.props.children,
      error:list.find(e=>e.props.role==='alert')?.props.children,
      buttons:list.filter(e=>e.type==='button').map(e=>e.props),
    };
  }
  async function settle(){
    for(let j=0;j<4;j++){render();await tick()}
    return render();
  }
  return {auth,render,settle,calls,redirects,
    change(next){id=next;listener(id?'SIGNED_IN':'SIGNED_OUT',session(id))},
    navigate(next){requestId=next},
    unmount(){for(const s of slots)s?.current?.cleanup?.()},
  };
}

for(const transition of ['direct','signed out','late response'])test('billing view clears on '+transition,async()=>{
  const pending=Promise.withResolvers();
  const h=fixture(({owner})=>owner!=='A'?{status:403}:transition==='late response'?pending.promise:plan('A'));
  assert.equal((await h.settle()).name,transition==='late response'?undefined:'A private');
  if(transition==='signed out'){h.change(null);assert.equal((await h.settle()).name,undefined)}
  h.change('B');
  assert.equal(h.render().name,undefined);
  pending.resolve(plan('A'));
  const page=await h.settle();
  assert.equal(page.name,undefined);
  assert.match(page.error,/different account/);
  assert.deepEqual(page.buttons.map(b=>b.children),['Refresh billing status'],'only a fresh look is offered, never a payment');
  assert.deepEqual(h.calls.map(c=>[c.owner,c.operation]),[['A','view'],['B','view']]);
});

test('a stale initial read and a late 401 cannot sign out the new owner',async()=>{
  const first=Promise.withResolvers(),pending=Promise.withResolvers();
  const h=fixture(({owner})=>owner==='A'?pending.promise:plan(owner));
  const get=h.auth.getSession;
  h.auth.getSession=()=>first.promise;
  h.render();h.auth.getSession=get;
  h.change('A');await h.settle();
  h.change('B');await h.settle();
  first.resolve({data:{session:null}});pending.resolve({status:401});
  assert.equal((await h.settle()).name,'B private');
  h.change('B');await h.settle();
  assert.equal(h.calls.length,2);
});

test('a prior generation cannot win after A signs out and returns',async()=>{
  const pending=Promise.withResolvers();
  let count=0;
  const h=fixture(()=>++count===1?pending.promise:plan('new A'));
  await h.settle();h.change(null);h.change('A');
  await h.settle();pending.resolve(plan('old A'));
  assert.equal((await h.settle()).name,'new A private');
});

test('a new request hides the previous view and discards its handlers',async()=>{
  const h=fixture(({requestId})=>plan(requestId,requestId));
  const prior=await h.settle();
  h.navigate('two');assert.equal(h.render().name,undefined);
  prior.buttons[1].onClick();
  assert.equal((await h.settle()).name,'two private');
  assert.deepEqual(h.calls.map(c=>c.operation),['view','view']);
});

test('a mismatched session cannot authorize a payment action',async()=>{
  const h=fixture(()=>plan('A'));
  const page=await h.settle();
  h.auth.getSession=async()=>({data:{session:session('B')}});
  page.buttons[0].onClick();
  assert.equal((await h.settle()).name,undefined);
  assert.equal(h.calls.length,1);
});

test('an action error removes the entire old plan',async()=>{
  const h=fixture(({operation})=>operation==='view'?plan('A'):{status:409});
  (await h.settle()).buttons[1].onClick();
  const page=await h.settle();
  assert.match(page.error,/Checkout could not continue/);
  assert.equal(page.name,undefined);
  assert.deepEqual(page.buttons.map(b=>b.children),['Refresh billing status'],'only a fresh look is offered, never a payment');
});

for(const [index,operation,host] of [[0,'checkout','checkout.stripe.com'],[1,'portal','billing.stripe.com']]){
  for(const transition of ['switch','unmount','navigate','stay'])test(operation+' redirect after '+transition,async()=>{
    const pending=Promise.withResolvers(),url='https://'+host+'/fixture';
    const h=fixture(c=>c.operation==='view'?plan(c.owner,c.requestId):{ok:true,json:()=>pending.promise});
    (await h.settle()).buttons[index].onClick();
    await tick();
    assert.equal(h.calls[1].operation,operation);
    if(transition==='switch')h.change('B');
    if(transition==='navigate')h.navigate('two');
    if(transition==='unmount')h.unmount();
    else await h.settle();
    pending.resolve({url});await tick();
    assert.deepEqual(h.redirects,transition==='stay'?[url]:[]);
    if(transition==='switch'){
      const page=await h.settle();
      assert.equal(page.name,'B private');assert.equal(page.buttons[0].disabled,false);
    }
  });
}

test('a delayed session lookup cannot start an action for a former owner',async()=>{
  const h=fixture(c=>plan(c.owner)),pending=Promise.withResolvers();
  const page=await h.settle(),get=h.auth.getSession;
  h.auth.getSession=()=>pending.promise;
  page.buttons[1].onClick();
  h.auth.getSession=get;
  h.change('B');
  pending.resolve({data:{session:session('A')}});
  assert.equal((await h.settle()).name,'B private');
  assert.deepEqual(h.calls.map(c=>c.operation),['view','view']);
});

test('session changes during JSON decoding block redirects even before the auth event',async()=>{
  const pending=Promise.withResolvers();
  const h=fixture(c=>c.operation==='view'?plan('A'):{ok:true,json:()=>pending.promise});
  (await h.settle()).buttons[1].onClick();
  await tick();
  h.auth.getSession=async()=>({data:{session:session('B')}});
  pending.resolve({url:'https://billing.stripe.com/fixture'});
  assert.equal((await h.settle()).name,undefined);
  assert.deepEqual(h.redirects,[]);
});

test('a response for another request cannot populate the current plan',async()=>{
  const h=fixture(()=>plan('wrong','two'));
  const page=await h.settle();
  assert.equal(page.name,undefined);
  assert.ok(page.error);
  assert.deepEqual(page.buttons.map(b=>b.children),['Refresh billing status'],'only a fresh look is offered, never a payment');
});
