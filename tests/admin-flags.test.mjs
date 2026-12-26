import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';

const require=createRequire(import.meta.url),ts=require('typescript');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const operator='10000000-0000-4000-8000-000000000001',ordinary='10000000-0000-4000-8000-000000000002';
const id='20000000-0000-4000-8000-000000000001',reviewId='30000000-0000-4000-8000-000000000001';
const flag={id,kind:'report',reviewId,guideName:'Flagged guide',createdAt:'2026-11-20T00:00:00Z',description:'Reported public review text.',canApprove:false};
function ClaimEvidenceFacts(){return null}
// Patch 49: the Pulse bar is tested in admin-pulse.test.mjs; here only what the console hands it.
function AdminPulse(){return null}
function AdminDockTalk(){return null}
const pulseWaiting=tree=>{const pulse=find(tree,n=>n.type===AdminPulse);return pulse.props.enabledQueues.reduce((sum,id)=>sum+(pulse.props.counts?.[id]??0),0)};
function find(node,predicate){
 if(!node||typeof node!=='object')return;
 if(predicate(node))return node;
 for(const child of [node.props?.children].flat(Infinity)){const found=find(child,predicate);if(found)return found}
}
// Patch 31: the real attention helpers, transpiled like the console itself.
function attentionModule(){
 const exports={},code=ts.transpileModule(readFileSync('lib/admin-attention.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports,require});
 return exports;
}
function harness({authorized=true,resolveReport,queueItems,suggestionsEnabled=false,guidePhotosEnabled=false,claimsEnabled=false,claimsOnly=false,linkedReview=null,selectedPanel=false,hash='',decide,sideFetch,confirmationSearch}={}){
 let cursor=0,effects=[],listener,currentSession={user:{id:authorized?operator:ordinary},access_token:'synthetic'};
 const cells=[],calls=[],focused=[];
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((value,i)=>Object.is(value,b[i]));
 const react={
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value}]},
  useRef(initial){const i=cursor++;if(!(i in cells))cells[i]={current:initial};return cells[i]},
  useMemo(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps))cells[i]={deps,value:fn()};return cells[i].value},
  useCallback(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps))cells[i]={deps,value:fn};return cells[i].value},
  useEffect(fn,deps){const i=cursor++;if(!(i in cells)||!same(cells[i].deps,deps)){const old=cells[i];cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},
 };
 const api={
  session:async()=>({authenticated:true,operator:currentSession?.user.id===operator}),
  publicReview:async(source,id)=>{calls.push({operation:'read',source,id});return {id,body:'Published sample.',quality:4}},
  removeReview:async(id,reason)=>{calls.push({operation:'remove',id,reason})},
  operatorQueue:async(kind,offset,limit)=>{calls.push({operation:'queue',kind,offset,limit});return queueItems?.[kind]??(kind==='report'?[flag]:[])},
  operatorDecide:async(kind,id,approve,reason)=>{calls.push({operation:'decide',kind,id,approve,reason});return decide?decide(kind,id,approve,reason):{id,status:approve?(kind==='review'?'published':'approved'):'rejected'}},
  resolveReport:async(...args)=>{calls.push({operation:'resolve',args});return resolveReport?resolveReport(...args):{id,status:'resolved',reviewId,reviewStatus:'published'}},
 };
 class LaunchClientError extends Error{}
 function AuthPanel(){}function TripProposalQueue(){}function ListingSuggestionQueue(){}function WebsiteRequestQueue(){}function AdminPeople(){}function ProfileConfirmationEditor(){}
 const imports={react,'@/lib/public-guide-ratings':{notifyGuideRatingChange:(...args)=>calls.push({operation:'publicChange',args})},'@/components/AuthPanel':{__esModule:true,default:AuthPanel,client:{auth:{
  getSession:async()=>({data:{session:currentSession}}),onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}}},
 }}},'@/lib/launch-client':{createLaunchClient:()=>api,LaunchClientError},'./ProfileConfirmationEditor':{__esModule:true,default:ProfileConfirmationEditor},'./AdminPeople':{__esModule:true,default:AdminPeople},'./GuidePhotos':{GuidePhotoReports:()=>null},'./LinkedModeratorReview':{__esModule:true,default:()=>null},'./TripProposalQueue':{__esModule:true,default:TripProposalQueue},'./ListingSuggestionQueue':{__esModule:true,default:ListingSuggestionQueue},'./WebsiteRequestQueue':{__esModule:true,default:WebsiteRequestQueue},'./ClaimIntakeAnswers':{__esModule:true,default:()=>null},'./ClaimAlertStatus':{__esModule:true,default:()=>null},'./ClaimEvidenceFacts':{__esModule:true,default:ClaimEvidenceFacts},'./AdminPulse':{__esModule:true,default:AdminPulse},'./AdminDockTalk':{__esModule:true,default:AdminDockTalk},'./AdminTripRequests':{__esModule:true,default:function AdminTripRequests(){return null}},'./AdminWebsiteBilling':{__esModule:true,default:function AdminWebsiteBilling(){return null}},'@/lib/site-preview/paths.mjs':{sitePreviewPathForProfile:()=>null},'@/lib/admin-attention':attentionModule()};
 const exports={},code=ts.transpileModule(readFileSync('components/launch/'+(selectedPanel?'LinkedModeratorReview':'AdminConsole')+'.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>imports[name]??require(name),fetch:async(url,init)=>{calls.push({operation:'sideCount',url,body:init?.body});if(!sideFetch)throw Error('offline');return sideFetch(url,init)},
  window:{setTimeout:fn=>setTimeout(fn,0),clearTimeout,location:{hash,reload(){throw Error('Unexpected reload')}}},document:{getElementById:id=>({focus(){focused.push(id)}})}});
 function render(){cursor=0;effects=[];return selectedPanel?exports.default({link:linkedReview,api}):exports.AdminConsole({suggestionsEnabled,guidePhotosEnabled,claimsEnabled,claimsOnly,linkedReview,confirmationSearch})}
 async function settle(){
  for(let pass=0;pass<10;pass++){
   render();const pending=[...effects];for(const effect of pending)effect();
   await new Promise(resolve=>setTimeout(resolve,1));await tick();
   if(!pending.length)return render();
  }
  throw Error('Effects did not settle');
 }
 const button=(tree,label)=>find(tree,node=>node.type==='button'&&node.props.children===label);
 const tab=(tree,label)=>find(tree,node=>node.type==='button'&&node.props['aria-pressed']!==undefined&&(node.props.children===label||find(node,n=>n.type==='span'&&n.props.children===label)));
 async function openTab(label){tab(render(),label).props.onClick();return settle()}
 async function switchAccount(account){currentSession=account?{user:{id:account},access_token:'synthetic'}:null;listener(account?'SIGNED_IN':'SIGNED_OUT',currentSession);return settle()}
 return {render,settle,button,tab,openTab,calls,focused,switchAccount};
}

test('claims alone load no other queues, Pulse or bookmarked tools',async()=>{
 for(const hash of ['#people','#guide-confirmation','#reviews','#claims']){
  const h=harness({claimsEnabled:true,claimsOnly:true,hash});
  const tree=await h.settle();
  assert.equal(h.tab(tree,'Pending claims').props['aria-pressed'],true);
  assert.equal(h.tab(tree,'People'),undefined);
  assert.equal(h.tab(tree,'Pending reviews'),undefined);
  assert.equal(find(tree,node=>node.type===AdminDockTalk),undefined,'claims-only admin shows no review feed');
  assert.equal(find(tree,node=>node.type===AdminPulse),undefined);
  assert.ok(h.calls.length>0&&h.calls.every(c=>c.operation==='queue'&&c.kind==='claim'));
 }
 const denied=harness({authorized:false,claimsEnabled:true,claimsOnly:true});
 await denied.settle();
 assert.equal(denied.calls.length,0);
});

test('the authorized admin starts on flags and can keep a review without a publication approval',async()=>{
 const h=harness();let tree=await h.settle();
 assert.equal(find(tree,node=>node.type==='select'),undefined);
 assert.equal(h.tab(tree,'Flagged reviews').props['aria-pressed'],true);
 assert.ok(find(tree,node=>node.type==='h2'&&node.props.children==='Flagged reviews'));
 assert.equal(h.button(tree,'Approve'),undefined);assert.equal(h.button(tree,'Reject'),undefined);
 h.button(tree,'Keep review and dismiss flag').props.onClick();tree=await h.settle();
 assert.deepEqual(h.calls.filter(call=>call.operation==='resolve'),[{operation:'resolve',args:[id,'','keep']}]);
 assert.ok(find(tree,node=>node.props?.role==='status'&&node.props.children==='Flag dismissed. The review remains published.'));
 assert.equal(h.button(tree,'Remove review'),undefined);
 assert.deepEqual(h.calls.filter(call=>call.operation==='publicChange'),[]);
});

test('removing a flagged review requires a note, blocks double actions, and shows the confirmed removal',async()=>{
 let complete;const h=harness({resolveReport:()=>new Promise(resolve=>{complete=resolve})});
 let tree=await h.settle();h.button(tree,'Remove review').props.onClick();tree=h.render();
 assert.equal(h.calls.filter(call=>call.operation==='resolve').length,0);
 assert.ok(find(tree,node=>node.props?.role==='alert'&&node.props.children==='Enter a reason before removing this review.'));
 assert.equal(h.focused.length,1);
 find(tree,node=>node.type==='textarea').props.onChange({target:{value:'Private details in this review require removal.'}});
 tree=h.render();const remove=h.button(tree,'Remove review');remove.props.onClick();remove.props.onClick();
 assert.equal(h.calls.filter(call=>call.operation==='resolve').length,1);
 assert.equal(h.button(h.render(),'Keep review and dismiss flag').props.disabled,true);
 assert.deepEqual(h.calls.filter(call=>call.operation==='publicChange'),[]);
 complete({id,status:'resolved',reviewId,reviewStatus:'removed'});tree=await h.settle();
 assert.deepEqual(h.calls.filter(call=>call.operation==='publicChange'),[{operation:'publicChange',args:[]}]);
 assert.ok(find(tree,node=>node.props?.role==='status'&&node.props.children==='Review removed from public view. Flag resolved.'));
 assert.equal(h.button(tree,'Remove review'),undefined);
});

test('an unconfirmed flag decision remains locked until the open queue is checked',async()=>{
 let fail=true;const h=harness({resolveReport:async()=>{if(fail)throw Error('Lost receipt');return {id,status:'resolved',reviewId,reviewStatus:'published'}}});
 let tree=await h.settle();h.button(tree,'Keep review and dismiss flag').props.onClick();tree=await h.settle();
 assert.equal(h.button(tree,'Keep review and dismiss flag').props.disabled,true);
 assert.ok(find(tree,node=>node.props?.role==='alert'&&String(node.props.children).includes('could not be confirmed')));
 h.button(tree,'Check pending queue').props.onClick();tree=await h.settle();
 assert.ok(find(tree,node=>node.props?.role==='status'&&node.props.children==='This flag is still open. Review your note before trying again.'));
 assert.deepEqual(h.calls.filter(call=>call.operation==='publicChange'),[]);
 fail=false;h.button(tree,'Keep review and dismiss flag').props.onClick();tree=await h.settle();
 assert.equal(h.calls.filter(call=>call.operation==='resolve').length,2);
 assert.ok(find(tree,node=>node.props?.role==='status'&&node.props.children==='Flag dismissed. The review remains published.'));
});

test('ordinary accounts cannot read or act on flags, including a stale button after an account switch',async()=>{
 const h=harness();let tree=await h.settle();const stale=h.button(tree,'Keep review and dismiss flag');
 const previousReads=h.calls.filter(call=>call.operation==='queue').length;
 tree=await h.switchAccount(ordinary);
 stale.props.onClick();await tick();
 assert.equal(h.calls.filter(call=>call.operation==='resolve').length,0);
 assert.equal(h.calls.filter(call=>call.operation==='queue').length,previousReads);
 assert.equal(find(tree,node=>node.type==='article'),undefined);
 assert.ok(find(tree,node=>node.props?.role==='status'&&String(node.props.children).includes('does not have operator access')));
 const denied=harness({authorized:false});await denied.settle();assert.equal(denied.calls.length,0);
});

test('only confirmed publication of a pending review or revision invalidates public discovery',async()=>{
 for(const kind of ['review','revision']){
  for(const approve of [true,false]){
   const item={...flag,kind,ownSubmission:false,canApprove:true};
   const h=harness({queueItems:{[kind]:[item]}});
   let tree=await h.settle();
   tree=await h.openTab(kind==='review'?'Pending reviews':'Review edits');
   find(tree,node=>node.type==='textarea').props.onChange({target:{value:'Synthetic decision recorded for this review.'}});
   h.button(h.render(),approve?'Approve':'Reject with my note').props.onClick();await h.settle();
   const changes=h.calls.filter(call=>call.operation==='publicChange');
   assert.deepEqual(changes,approve?[{operation:'publicChange',args:[]}]:[]);
  }
 }
});


test('the suggestions queue requires the flag and verified operator session, and old sessions cannot acquire a token',async()=>{
 const suggestion=tree=>find(tree,node=>node.type?.name==='ListingSuggestionQueue');
 const closed=harness(),denied=harness({suggestionsEnabled:true,authorized:false});
 assert.equal(suggestion(await closed.settle()),undefined);
 assert.equal(suggestion(await denied.settle()),undefined);
 const enabled=harness({suggestionsEnabled:true});
 await enabled.settle();
 const {epoch,getAccessToken}=suggestion(await enabled.openTab('Missing-guide suggestions')).props;
 assert.equal(await getAccessToken(epoch),'synthetic');
 assert.equal(suggestion(await enabled.switchAccount(ordinary)),undefined);
 assert.equal(await getAccessToken(epoch),null);
});

test('a generic selected-public-review link requires current operator access and a deliberate removal reason',async()=>{
 const link={source:{jurisdiction:'OR',sourceId:'OG.9999001'},id:reviewId,profilePath:'/guides/og-9999001'};
 const gate=harness({linkedReview:link,guidePhotosEnabled:true});
 const gallery=tree=>find(tree,node=>node.type?.name==='GuidePhotoReports');
 let admin=await gate.settle();
 assert.ok(find(admin,node=>node.props?.link===link));
 assert.equal(gallery(admin),undefined);
 admin=await gate.openTab('Photo reports');
 assert.ok(gallery(admin));
 admin=await gate.switchAccount(ordinary);
 assert.equal(find(admin,node=>node.props?.link===link),undefined);
 assert.equal(gallery(admin),undefined);
 const panel=harness({linkedReview:link,selectedPanel:true});
 let tree=await panel.settle();
 assert.deepEqual(panel.calls,[{operation:'read',source:link.source,id:reviewId}]);
 assert.equal(find(tree,n=>n.type==='a').props.href,link.profilePath+'#review-'+reviewId);
 assert.equal(panel.button(tree,'Remove selected review').props.disabled,true);
 find(tree,n=>n.type==='textarea').props.onChange({target:{value:'Moderator reviewed and confirmed the issue.'}});
 const button=panel.button(panel.render(),'Remove selected review');button.props.onClick();button.props.onClick();
 tree=await panel.settle();
 assert.equal(panel.calls.filter(c=>c.operation==='remove').length,1);
 assert.equal(panel.button(tree,'Remove selected review'),undefined);
 assert.ok(find(tree,n=>n.props?.children==='Review removed from public view.'));
});

// ---- Patch 31: attention summary, claims-first tabs and one-click claim decisions ----
const claimId='20000000-0000-4000-8000-000000000031';
const claimItem={id:claimId,kind:'claim',guideName:'Claimed guide',guideProfilePath:'/guides/og-9999001',reviewId:null,
 createdAt:'2026-11-26T18:00:00Z',description:'Oregon listing: OG.9999001',canApprove:true,
 claim:{jurisdiction:'OR',sourceId:'OG.9999001',claimantName:'Pat Guide',businessName:'Pat Charters',evidence:'My website names me as the captain.',proofPending:false}};
const textOf=node=>node==null||typeof node==='boolean'?'':typeof node!=='object'?String(node):[node.props?.children].flat(Infinity).map(textOf).join('');

test('the summary counts every enabled queue and opens pending claims first',async()=>{
 const h=harness({claimsEnabled:true,suggestionsEnabled:true,queueItems:{claim:[claimItem],report:[flag]},
  sideFetch:async url=>Response.json(url.startsWith('/api/website-requests')?{items:[{status:'new'},{status:'contacted'}]}:{items:[]})});
 const tree=await h.settle();
 assert.equal(h.tab(tree,'Pending claims').props['aria-pressed'],true);
 assert.equal(h.tab(tree,'Flagged reviews').props['aria-pressed'],false);
 assert.ok(find(tree,node=>node.type==='h2'&&node.props.children==='Pending claims'));
 const count=label=>textOf(find(h.tab(tree,label),n=>n.props?.className==='admin-queue-count'));
 assert.deepEqual(['Pending claims','Pending reviews','Review edits','Flagged reviews','Missing-guide suggestions','New website requests'].map(count),['1','0','0','1','0','1']);
 assert.equal(h.tab(tree,'Guide trip changes'),undefined);assert.equal(h.tab(tree,'Photo reports'),undefined);
 // Patch 49: the overall waiting counter moved from "Needs your attention" into the Pulse bar at the top of the page.
 assert.equal(pulseWaiting(tree),3);
 assert.equal(find(tree,n=>n.type==='h2'&&n.props.children==='Needs your attention'),undefined);
 assert.equal(find(tree,n=>n.props?.role==='status'&&/items? (is|are) waiting/.test(String(n.props.children))),undefined);
 assert.equal(find(tree,n=>n.type==='main').props.children[0].type,AdminPulse,'the Pulse bar is the first thing on the page');
 // Counts reuse the existing queue reads: first page of each main queue, and each side queue's own endpoint.
 assert.deepEqual(h.calls.filter(c=>c.operation==='queue'&&c.limit===100).map(c=>c.kind).sort(),['claim','report','review','revision']);
 assert.deepEqual(h.calls.filter(c=>c.operation==='sideCount').map(c=>c.url).sort(),['/api/listing-suggestions','/api/website-requests']);
 // The claim card shows the listing link (new tab), claimant, business, evidence and the plain submitted date.
 const card=find(tree,n=>n.type==='article');
 const link=find(card,n=>n.type==='a');
 assert.equal(link.props.href,'/guides/og-9999001');assert.equal(link.props.target,'_blank');assert.match(link.props.rel,/noopener/);
 const facts=textOf(find(card,n=>n.type==='dl'));
 for(const part of ['Pat Guide','Pat Charters','OG.9999001'])assert.ok(facts.includes(part),part);
 // Patch 38: the evidence (website answer + note) renders through ClaimEvidenceFacts inside the same list.
 assert.equal(find(find(card,n=>n.type==='dl'),n=>n.type===ClaimEvidenceFacts).props.evidence,'My website names me as the captain.');
 assert.match(textOf(find(card,n=>n.props?.className==='admin-claim-when')),/^Submitted Nov 2[67], 2026 · Waiting \d+ (day|week)s?$/);
});

test('a claim is approved with one click and no note, and the count drops',async()=>{
 const h=harness({claimsEnabled:true,queueItems:{claim:[claimItem]}});
 let tree=await h.settle();
 h.button(tree,'Approve').props.onClick();tree=await h.settle();
 assert.deepEqual(h.calls.filter(c=>c.operation==='decide'),[{operation:'decide',kind:'claim',id:claimId,approve:true,reason:''}]);
 assert.ok(find(tree,n=>n.props?.role==='status'&&n.props.children==='Decision confirmed: approved.'));
 assert.equal(textOf(find(h.tab(tree,'Pending claims'),n=>n.props?.className==='admin-queue-count')),'0');
});

test('a note starter fills the optional note, which is sent with the approval',async()=>{
 const h=harness({claimsEnabled:true,queueItems:{claim:[claimItem]}});
 let tree=await h.settle();
 h.button(tree,'Website names the guide and matches the listing.').props.onClick();tree=h.render();
 assert.equal(find(tree,n=>n.type==='textarea').props.value,'Website names the guide and matches the listing.');
 assert.equal(h.calls.filter(c=>c.operation==='decide').length,0,'a starter never decides by itself');
 h.button(tree,'Approve').props.onClick();await h.settle();
 assert.equal(h.calls.find(c=>c.operation==='decide').reason,'Website names the guide and matches the listing.');
});

test('a claim is rejected with one preset click; a typed note is appended; a blank custom rejection is refused',async()=>{
 const preset='Couldn’t verify you’re this guide — please send a link or document';
 let h=harness({claimsEnabled:true,queueItems:{claim:[claimItem]}});
 let tree=await h.settle();
 h.button(tree,preset).props.onClick();await h.settle();
 assert.deepEqual(h.calls.filter(c=>c.operation==='decide').map(c=>[c.approve,c.reason]),[[false,preset]]);
 h=harness({claimsEnabled:true,queueItems:{claim:[claimItem]}});
 tree=await h.settle();
 h.button(tree,'Reject with my note').props.onClick();tree=h.render();
 assert.equal(h.calls.filter(c=>c.operation==='decide').length,0);
 assert.ok(find(tree,n=>n.props?.role==='alert'&&n.props.children==='Enter a reason before rejecting.'));
 find(tree,n=>n.type==='textarea').props.onChange({target:{value:'Same captain claimed twice.'}});
 h.button(h.render(),'Duplicate claim').props.onClick();await h.settle();
 assert.deepEqual(h.calls.filter(c=>c.operation==='decide').map(c=>c.reason),['Duplicate claim. Same captain claimed twice.']);
});

test('a pending review approves in one click with no note; an emailed #claims link and empty queues choose sensibly',async()=>{
 const review={...flag,kind:'review',ownSubmission:false,canApprove:true};
 const h=harness({queueItems:{review:[review]}});
 let tree=await h.settle();
 assert.equal(h.tab(tree,'Pending reviews').props['aria-pressed'],true);
 assert.equal(textOf(tree).includes('20 characters'),false,'no 20-character instruction remains');
 h.button(tree,'Approve').props.onClick();tree=await h.settle();
 assert.deepEqual(h.calls.filter(c=>c.operation==='decide'),[{operation:'decide',kind:'review',id,approve:true,reason:''}]);
 assert.ok(find(tree,n=>n.props?.role==='status'&&n.props.children==='Decision confirmed: published.'));
 assert.deepEqual(h.calls.filter(c=>c.operation==='publicChange'),[{operation:'publicChange',args:[]}]);
 assert.equal(textOf(find(h.tab(tree,'Pending reviews'),n=>n.props?.className==='admin-queue-count')),'0');
 const linked=harness({claimsEnabled:true,hash:'#claims',queueItems:{report:[flag]}});
 tree=await linked.settle();
 assert.equal(linked.tab(tree,'Pending claims').props['aria-pressed'],true);
 assert.ok(find(tree,n=>n.type==='p'&&n.props.children==='No pending claims.'));
 const clear=harness({claimsEnabled:true,queueItems:{report:[]}});
 tree=await clear.settle();
 assert.equal(clear.tab(tree,'Pending claims').props['aria-pressed'],true);
 assert.equal(pulseWaiting(tree),0);
});

test('a review edit approves in one click with no note',async()=>{
 const edit={...flag,kind:'revision',ownSubmission:false,canApprove:true};
 const h=harness({queueItems:{revision:[edit]}});
 let tree=await h.settle();
 assert.equal(h.tab(tree,'Review edits').props['aria-pressed'],true);
 h.button(tree,'Approve').props.onClick();tree=await h.settle();
 assert.deepEqual(h.calls.filter(c=>c.operation==='decide'),[{operation:'decide',kind:'revision',id,approve:true,reason:''}]);
 assert.ok(find(tree,n=>n.props?.role==='status'&&n.props.children==='Decision confirmed: approved.'));
});

test('reviews and edits reject with one preset click; a typed note is appended; a blank custom rejection is refused',async()=>{
 const presets={review:['Doesn’t describe a real trip','Personal attack or off-topic','Duplicate review'],
  revision:['Doesn’t describe the same trip','Personal attack or off-topic','Duplicate edit']};
 for(const kind of ['review','revision']){
  const item={...flag,kind,ownSubmission:false,canApprove:true};
  let h=harness({queueItems:{[kind]:[item]}});
  let tree=await h.settle();
  const legend=find(tree,n=>n.type==='legend');
  assert.equal(legend.props.children,'Reject in one click');
  for(const preset of presets[kind])assert.ok(h.button(tree,preset),kind+': '+preset);
  h.button(tree,presets[kind][0]).props.onClick();tree=await h.settle();
  assert.deepEqual(h.calls.filter(c=>c.operation==='decide').map(c=>[c.kind,c.approve,c.reason]),[[kind,false,presets[kind][0]]]);
  assert.ok(find(tree,n=>n.props?.role==='status'&&n.props.children==='Decision confirmed: rejected.'));
  assert.deepEqual(h.calls.filter(c=>c.operation==='publicChange'),[],'a rejection never invalidates public data');
  h=harness({queueItems:{[kind]:[item]}});
  tree=await h.settle();
  h.button(tree,'Reject with my note').props.onClick();tree=h.render();
  assert.equal(h.calls.filter(c=>c.operation==='decide').length,0);
  assert.ok(find(tree,n=>n.props?.role==='alert'&&n.props.children==='Enter a reason before rejecting.'));
  assert.equal(h.focused.length,1,'focus moves to the note');
  find(tree,n=>n.type==='textarea').props.onChange({target:{value:'Posted twice by the same angler.'}});
  h.button(h.render(),presets[kind][2]).props.onClick();await h.settle();
  assert.deepEqual(h.calls.filter(c=>c.operation==='decide').map(c=>c.reason),[presets[kind][2]+'. Posted twice by the same angler.']);
 }
});

test('a review note starter fills the optional note; an over-long combined reason is refused',async()=>{
 const review={...flag,kind:'review',ownSubmission:false,canApprove:true};
 let h=harness({queueItems:{review:[review]}});
 let tree=await h.settle();
 h.button(tree,'Reads as a firsthand account of a real trip.').props.onClick();tree=h.render();
 assert.equal(find(tree,n=>n.type==='textarea').props.value,'Reads as a firsthand account of a real trip.');
 assert.equal(h.calls.filter(c=>c.operation==='decide').length,0,'a starter never decides by itself');
 h.button(tree,'Approve').props.onClick();await h.settle();
 assert.equal(h.calls.find(c=>c.operation==='decide').reason,'Reads as a firsthand account of a real trip.');
 h=harness({queueItems:{review:[review]}});
 tree=await h.settle();
 find(tree,n=>n.type==='textarea').props.onChange({target:{value:'x'.repeat(495)}});
 h.button(h.render(),'Duplicate review').props.onClick();tree=h.render();
 assert.equal(h.calls.filter(c=>c.operation==='decide').length,0);
 assert.ok(find(tree,n=>n.props?.role==='alert'&&n.props.children==='Shorten your note so the reason fits in 500 characters.'));
 // Your own submission still cannot be decided, and a review missing required details still cannot be approved.
 const own=harness({queueItems:{review:[{...review,ownSubmission:true}]}});
 tree=await own.settle();
 assert.equal(own.button(tree,'Approve'),undefined);
 assert.ok(textOf(tree).includes('Another moderator must make the decision.'));
 const incomplete=harness({queueItems:{review:[{...review,canApprove:false}]}});
 tree=await incomplete.settle();
 assert.equal(incomplete.button(tree,'Approve').props.disabled,true);
});

test('attention helpers format dates and waiting time plainly and pick claims first',()=>{
 const a=attentionModule(),now=Date.parse('2026-12-09T12:00:00Z');
 assert.equal(a.submittedDate('2026-11-26T18:00:00Z','UTC'),'Nov 26, 2026');
 assert.equal(a.submittedDate('not a date'),'Unknown date');
 assert.deepEqual(['2026-12-09T11:59:40Z','2026-12-09T11:00:00Z','2026-12-09T09:00:00Z','2026-12-08T12:00:00Z','2026-12-04T12:00:00Z','2026-11-25T12:00:00Z']
  .map(iso=>a.waitingFor(iso,now)),['Just submitted','Waiting 1 hour','Waiting 3 hours','Waiting 1 day','Waiting 5 days','Waiting 2 weeks']);
 assert.equal(a.isOverdue('2026-12-06T12:00:00Z',now),true);assert.equal(a.isOverdue('2026-12-07T12:00:00Z',now),false);
 const all=['claim','review','revision','report','suggestions','trips','photos','websites'];
 assert.equal(a.defaultQueue(all,{claim:2,report:5}),'claim');
 assert.equal(a.defaultQueue(all,{claim:0,trips:1,report:null}),'trips');
 assert.equal(a.defaultQueue(['review','report'],{}),'review');
 assert.equal(a.countText(100,100),'100+');assert.equal(a.countText(null,100),'?');assert.equal(a.countText(undefined,100),'…');
 assert.equal(a.queueFromHash('#claims'),'claim');assert.equal(a.queueFromHash('#nope'),null);
});

// ---- Patch 34: People tab and the profile-confirmation tool moved out of the top ----
test('profile confirmation is a quiet tool below the summary, closed by default, reopened by its search',async()=>{
 const search={query:'',matches:[],total:0};
 const editor=tree=>find(tree,n=>n.type?.name==='ProfileConfirmationEditor');
 const h=harness({confirmationSearch:search,queueItems:{report:[flag]}});
 let tree=await h.settle();
 assert.equal(editor(tree),undefined,'not shown at the top of the page');
 assert.equal(h.tab(tree,'Flagged reviews').props['aria-pressed'],true);
 assert.equal(h.tab(tree,'Confirm a profile').props['aria-pressed'],false);
 tree=await h.openTab('Confirm a profile');
 assert.equal(editor(tree).props.search,search);
 assert.equal(find(tree,n=>n.type==='h2'&&n.props.children==='Flagged reviews'),undefined);
 // Submitting the confirmation search reloads /admin?confirmGuide=…#guide-confirmation and lands back on the tool.
 const searched={query:'Pat',matches:[],total:0};
 for(const options of [{confirmationSearch:searched},{confirmationSearch:search,hash:'#guide-confirmation'}]){
  const again=harness({...options,queueItems:{report:[flag]}});
  tree=await again.settle();
  assert.equal(again.tab(tree,'Confirm a profile').props['aria-pressed'],true);
  assert.ok(editor(tree));
 }
});

test('the People tab is an admin tool that is never opened by default and loses its token on account switch',async()=>{
 const people=tree=>find(tree,n=>n.type?.name==='AdminPeople');
 const h=harness({queueItems:{report:[]}});
 let tree=await h.settle();
 assert.equal(people(tree),undefined);
 assert.equal(h.tab(tree,'People').props['aria-pressed'],false);
 assert.equal(h.tab(tree,'Pending reviews').props['aria-pressed'],true,'an empty site still opens a queue, not People');
 tree=await h.openTab('People');
 const {epoch,getAccessToken}=people(tree).props;
 assert.equal(await getAccessToken(epoch),'synthetic');
 tree=await h.switchAccount(ordinary);
 assert.equal(people(tree),undefined);assert.equal(h.tab(tree,'People'),undefined);
 assert.equal(await getAccessToken(epoch),null);
 const linked=harness({hash:'#people'});
 assert.ok(people(await linked.settle()));
});
