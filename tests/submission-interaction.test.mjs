import * as waterCatalog from '../lib/trip-features/waters.mjs';
import * as contextOptions from '../lib/trip-features/context-options.mjs';
import * as fishingCatalog from '../lib/captain-fishing/catalog.mjs';
import * as reviewSpecies from '../lib/guide-offerings/review-species.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const ts=require('typescript');
const receiptId='10000000-0000-4000-8000-000000000001';
const equipmentTripPicker={EquipmentTripPicker:()=>null};
const trip=compile('components/launch/trip-responses.ts',{'../../lib/guide-offerings/review-species.mjs':reviewSpecies});
const details={TripDetails:function TripDetails(){},TripFields:function TripFields(){}};
function OverallRating(){}
function TripFeaturesEditor(){}
function RestroomQuestion(){}
function FishingPlacePicker(){}
function StarRating(){}
function compile(path, imports={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,crypto:globalThis.crypto,require:name=>imports[name]??require(name)});
  return exports;
}
function compileSubmissionViews(hooks,model) {
  return compile('components/launch/SubmissionViews.tsx',{
    react:hooks.react,
    '@/lib/trip-features/waters.mjs':waterCatalog,
    '../../lib/trip-features/context-options.mjs':contextOptions,
    '../../lib/captain-fishing/catalog.mjs':fishingCatalog,
    './EquipmentTripPicker':equipmentTripPicker,
    './FishingPlacePicker':{FishingPlacePicker},
    './submission-model':model,
    './trip-responses':trip,
    './TripDetails':details,
    './TripFeaturesEditor':{TripFeaturesEditor,RestroomQuestion},
    './review-draft-storage':{},
    '@/components/launch/OverallRating':{default:OverallRating},
    './StarRating':{default:StarRating},
  });
}
function hookHarness() {
  const cells=[];let cursor=0;
  return {
    reset(){cursor=0},
    react:{
      useId:()=>':test:',
      useEffect(){cursor++},
      useState(initial){const slot=cursor++;if(!(slot in cells))cells[slot]=typeof initial==='function'?initial():initial;return [cells[slot],value=>{cells[slot]=typeof value==='function'?value(cells[slot]):value}]},
      useRef(initial){const slot=cursor++;if(!(slot in cells))cells[slot]={current:initial};return cells[slot]},
    },
  };
}
function find(element, predicate) {
  if (!element || typeof element!=='object') return undefined;
  if (predicate(element)) return element;
  for(const child of [element.props?.children].flat(Infinity)) {const match=find(child,predicate);if(match)return match}
  return undefined;
}
function equipmentSection(form) {
  const hasSummary=(node,label)=>node.type==='details'&&[node.props.children].flat().some(child=>
    child?.type==='summary'&&child.props.children===label);
  const details=find(form,node=>hasSummary(node,'Add details (optional)'));
  return find(details,node=>hasSummary(node,'Boat, electronics and fishing details')||
    hasSummary(node,'Equipment, ports, prices and catch'));
}
function openEquipmentEditor(render) {
  const section=equipmentSection(render());
  assert.ok(section,'The optional trip details contain an equipment disclosure');
  const mounted=find(section,node=>node.type===TripFeaturesEditor);
  if(mounted)return mounted;
  section.props.onToggle({currentTarget:{open:true}});
  const editor=find(equipmentSection(render()),node=>node.type===TripFeaturesEditor);
  assert.ok(editor,'Opening the equipment disclosure mounts the angler editor');
  return editor;
}
function setup(onSubmit,allowTripResponses=false,props={}) {
  const hooks=hookHarness();
  const model=compile('components/launch/submission-model.ts');
  const views=compileSubmissionViews(hooks,model);
  const render=()=>{hooks.reset();return views.ReviewSubmission({onSubmit,allowTripResponses,...props})};
  return {render,views};
}

test('optional trip answers are validated and passed without inventing unanswered values',async()=>{
  let captured;const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true);
  enterReview(render);
  find(render(),node=>node.type===details.TripDetails).props.onChange({dog_present:'value:no',children_present:'na',actual_duration_minutes:'value:0'});
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(captured.tripResponses.answers.dog_present.value,false);
  assert.equal(captured.tripResponses.answers.children_present.state,'not_applicable');
  assert.equal(captured.tripResponses.answers.actual_duration_minutes.value,0);
  assert.equal(Object.hasOwn(captured.tripResponses.answers,'guide_patience'),false);
});
function enterReview(render,booking='no') {
  const tree=render();
  find(tree,node=>node.type===OverallRating).props.onChange('5');
  for(const [suffix,value] of [['-intensity','3'],['-body','A firsthand description of the fishing trip. '.repeat(3)]]) {
    const control=find(tree,node=>node.props?.id?.endsWith(suffix));
    if(!control&&suffix==='-intensity')continue;
    assert.ok(control,suffix);
    control.props.onChange({target:{value}});
  }
  if(booking)find(tree,node=>node.props?.id?.endsWith('-again')).props.onChange({target:{value:booking}});
}

test('submission sends user answers once and shows only the confirmed receipt',async()=>{
  let calls=0,resolveSubmission,captured;
  const {render,views}=setup(draft=>{calls++;captured=draft;return new Promise(resolve=>{resolveSubmission=resolve})},true);
  enterReview(render);
  const form=render();
  const first=form.props.onSubmit({preventDefault(){}});
  const second=form.props.onSubmit({preventDefault(){}});
  assert.equal(calls,1);
  assert.equal(captured.quality,5);
  assert.equal(captured.intensity,3);
  assert.equal(captured.wouldBookAgain,false);
  assert.equal(captured.firsthand,true);
  assert.equal(captured.relationship,'none');
  resolveSubmission({id:receiptId,status:'pending'});
  await Promise.all([first,second]);
  const result=render();
  assert.equal(result.type,views.SubmissionStatus);
  assert.equal(result.props.receipt.status,'pending');
});

test('automatic publication and approved edits show their confirmed public outcome without a moderation wait',async()=>{
  const review=setup(async()=>({id:receiptId,status:'published'}));
  enterReview(review.render);
  await review.render().props.onSubmit({preventDefault(){}});
  assert.equal(review.render().type,review.views.SubmissionStatus);
  assert.equal(review.render().props.receipt.status,'published');
  for(const [status,message] of [
    ['approved','Your changes have been published.'],
    ['pending','Your changes are pending review. Your current published review is still visible.'],
  ]){
    const edit=setup(async()=>({id:receiptId,status}),false,{mode:'revision'});
    enterReview(edit.render);
    await edit.render().props.onSubmit({preventDefault(){}});
    assert.equal(edit.render().type,edit.views.SubmissionStatus);
    const statusView=edit.views.SubmissionStatus(edit.render().props);
    assert.equal(statusView.props.role,'status');
    assert.ok(find(statusView,node=>node.type==='p'&&node.props.children===message));
  }
  for(const [mode,status] of [['review','approved'],['review','removed'],['revision','published'],['revision','rejected']]){
    const invalid=setup(async()=>({id:receiptId,status}),false,{mode});
    enterReview(invalid.render);
    await invalid.render().props.onSubmit({preventDefault(){}});
    assert.equal(invalid.render().type,'form');
    assert.match(find(invalid.render(),node=>node.props?.role==='alert').props.children,/could not confirm/i);
  }
});

test('legacy-live create and edit disclose public submission while keeping the existing unmarked wire',async()=>{
  for(const [mode,status,button] of [
    ['review','published','Confirm and publish review'],
    ['revision','approved','Confirm and publish changes'],
  ]){
    const calls=[];
    const {render,views}=setup(async(draft,requestId)=>{calls.push({draft,requestId});return {id:receiptId,status}},false,{mode,legacyLivePublication:true});
    enterReview(render, '');
    const form=render();
    assert.ok(find(form,node=>node.type==='button'&&node.props.children===button));
    assert.ok(find(form,node=>node.type==='p'&&[node.props.children].flat().some(text=>typeof text==='string'&&text.includes('will be public after submission'))));
    await form.props.onSubmit({preventDefault(){}});
    assert.equal(calls.length,1);
    assert.equal(calls[0].requestId,undefined);
    assert.equal(calls[0].draft.ratingVersion,1);
    assert.equal(calls[0].draft.wouldBookAgain,null);
    assert.equal(render().type,views.SubmissionStatus);
    assert.equal(render().props.receipt.status,status);
  }
});

test('an unconfirmed submission stays on the form and offers no false success',async()=>{
  const {render}=setup(async()=>({status:'not-a-real-status'}));
  enterReview(render);
  await render().props.onSubmit({preventDefault(){}});
  const result=render();
  assert.equal(result.type,'form');
  const alert=find(result,node=>node.props?.role==='alert');
  assert.match(alert.props.children,/could not confirm/i);
});

// Patch 38: the claim form moved to ClaimForm.tsx (guided steps); its submission is tested in claim-website-upsell.test.mjs.
test('moderation requires a rejection reason and waits for the actual decision',async()=>{
  const hooks=hookHarness();
  const model=compile('components/launch/submission-model.ts');
  const views=compileSubmissionViews(hooks,model);
  const queue=compile('components/launch/ModerationQueue.tsx',{react:hooks.react,'./submission-model':model,'./SubmissionViews':views});
  let calls=0,resolveDecision,captured;
  const item={id:receiptId,kind:'claim',guideName:'Guide',description:'Evidence',submittedAt:'2026-11-17'};
  const onDecide=(...args)=>{calls++;captured=args;return new Promise(resolve=>{resolveDecision=resolve})};
  const container=queue.ModerationQueue({state:{status:'ready',items:[item]},onDecide});
  const element=find(container,node=>node.props?.item?.id===receiptId);
  const render=()=>{hooks.reset();return element.type(element.props)};
  const reject=()=>find(render(),node=>node.type==='button'&&node.props.children==='Reject');
  reject().props.onClick();
  assert.equal(calls,0);
  assert.match(find(render(),node=>node.props?.role==='alert').props.children,/reason/i);
  find(render(),node=>node.type==='textarea').props.onChange({target:{value:'Evidence does not match.'}});
  const button=reject();
  button.props.onClick();button.props.onClick();
  assert.equal(calls,1);
  assert.equal(captured[0].id,receiptId);
  assert.equal(captured[1],'reject');
  assert.equal(captured[2],'Evidence does not match.');
  resolveDecision({id:receiptId,status:'denied'});
  await new Promise(resolve=>setImmediate(resolve));
  const status=find(render(),node=>node.type===views.SubmissionStatus);
  assert.equal(status.props.receipt.status,'denied');
});


test('stars alone submit only the selected overall rating and the explicit confirmation',async()=>{
  let captured;
  const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true);
  const form=render();
  const button=find(form,node=>node.type==='button'&&node.props.type==='submit');
  assert.equal(button.props.children,'Confirm and submit review');
  assert.equal(find(form,node=>node.props?.id===button.props['aria-describedby']).props.children,'By submitting, I confirm I personally took this trip.');
  await form.props.onSubmit({preventDefault(){}});
  assert.equal(captured,undefined);
  find(form,node=>node.type===OverallRating).props.onChange('5');
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(captured.quality,5);
  assert.equal(captured.wouldBookAgain,null);
  assert.equal(captured.body,'');
  assert.equal(captured.firsthand,true);
  assert.equal(captured.relationship,'none');
  assert.equal(captured.ratings,undefined);
  assert.equal(captured.tripResponses,undefined);
});

test('optional booking and individual ratings send selected answers only',async()=>{
  let captured;
  const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true);
  enterReview(render,'yes');
  const fields=find(render(),node=>node.type?.name==='ReviewDimensionFields');
  fields.props.onChange('safety','4');
  fields.props.onChange('value','2');
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(captured.ratingVersion,1);
  assert.equal(captured.wouldBookAgain,true);
  assert.deepEqual(JSON.parse(JSON.stringify(captured.ratings)),{safety:4,value:2});
});

test('edit starts with real answers, patches an explicit clear, and carries historical trip data',async()=>{
  let captured;
  const initial={quality:3,intensity:null,wouldBookAgain:null,body:'Earlier fishing trip.',firsthand:false,
    tripMonth:'2026-07',relationship:'none',ratings:{communication:3,value:4},
    tripResponses:{version:1,answers:{effort:{state:'answered',value:2},dog_present:{state:'answered',value:false}}}};
  const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true,{mode:'revision',initial});
  const fields=find(render(),node=>node.type?.name==='ReviewDimensionFields');
  assert.equal(fields.props.ratings.value,4);
  assert.equal(fields.props.ratings.communication,3);
  fields.props.onChange('value','');
  fields.props.onChange('knowledge','5');
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(captured.wouldBookAgain,null);
  assert.deepEqual(JSON.parse(JSON.stringify(captured.ratings)),{knowledge:5,value:null});
  assert.deepEqual(JSON.parse(JSON.stringify(captured.tripResponses)),initial.tripResponses);
});


test('revision omits unchanged Yes and No, including after switching back, and sends an actual change',async()=>{
  for(const [before,choices,expected] of [
    [true,[],null],
    [false,[],null],
    [true,['no','yes'],null],
    [true,['no'],false],
    [false,['yes'],true],
    [null,['no'],false],
  ]){
    let captured;
    const initial={quality:3,intensity:null,wouldBookAgain:before,body:'Earlier fishing trip.',firsthand:false,
      tripMonth:null,relationship:'none'};
    const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true,{mode:'revision',initial});
    for(const choice of choices) {
      find(render(),node=>node.props?.id?.endsWith('-again'))
        .props.onChange({target:{value:choice}});
    }
      await render().props.onSubmit({preventDefault(){}});
    assert.equal(captured.wouldBookAgain,expected);
  }
});


test('survey edits distinguish intentional clears from untouched skips and retain earlier answers',async()=>{
  let captured;
  const initial={quality:3,intensity:null,wouldBookAgain:true,body:'Earlier fishing trip.',firsthand:false,
    tripMonth:null,relationship:'none',tripResponses:{version:1,answers:{
      organization:{state:'answered',value:4},fishiness:{state:'answered',value:2},
      fish_landed:{state:'answered',value:0},effort:{state:'answered',value:3}}}};
  const {render}=setup(async draft=>{captured=draft;return {id:receiptId,status:'pending'}},true,{mode:'revision',initial});
  const catchField=find(render(),node=>node.type===details.TripFields&&node.props.fields[0].key==='fish_landed');
  assert.equal(catchField.props.draft.fish_landed,'value:0');
  // The blank optional fields were removed from the draft by their controls.
  catchField.props.onChange({fishiness:'value:2',effort:'value:3'});
  await render().props.onSubmit({preventDefault(){}});
  const answers=JSON.parse(JSON.stringify(captured.tripResponses.answers));
  assert.deepEqual(answers,{
    organization:{state:'not_applicable'},fishiness:{state:'answered',value:2},
    fish_landed:{state:'not_applicable'},effort:{state:'answered',value:3},
  });
  assert.equal(Object.hasOwn(answers,'kindness'),false);
});

test('angler editor preloads features, preserves untouched answers, and submits intentional clears',async()=>{
 const {anglerFeatures}=await import('./angler-trip-features-fixture.mjs');
 const initial={quality:4,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null,tripFeatures:anglerFeatures};
 const formOptions={initial,mode:'revision',instantPublication:true,allowTripFeatures:true};
 const capture=()=>{
   let submitted;
   const {render}=setup(async value=>{submitted=value;return {id:receiptId,status:'approved'}},true,formOptions);
   return {render,submitted:()=>submitted};
 };
 const edit=capture(),editor=openEquipmentEditor(edit.render);
 assert.equal(editor.props.role,'angler');assert.deepEqual(editor.props.value,anglerFeatures);
 await edit.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(edit.submitted(),'tripFeatures'),false);
 const changed=capture();
 openEquipmentEditor(changed.render).props.onChange({});
 await changed.render().props.onSubmit({preventDefault(){}});
 assert.equal(changed.submitted().tripFeatures,null);
 const fresh=setup(async()=>({id:receiptId,status:'published'}),true,{instantPublication:true,allowTripFeatures:true});
 openEquipmentEditor(fresh.render).props.onChange(anglerFeatures);
 assert.deepEqual(find(fresh.render(),node=>node.type===TripFeaturesEditor).props.value,anglerFeatures);
 for(const options of [{instantPublication:false,allowTripFeatures:true},{instantPublication:true,allowTripFeatures:false}]){
   const disabled=setup(async()=>({id:receiptId,status:'pending'}),true,options);
   assert.equal(equipmentSection(disabled.render()),undefined);
   assert.equal(find(disabled.render(),node=>node.type===TripFeaturesEditor),undefined);
 }
});

test('a definitive feature pause preserves selections and lets an angler publish stars without them',async()=>{
 const {anglerFeatures}=await import('./angler-trip-features-fixture.mjs');
 let submissions=0;const {render}=setup(async draft=>{
   submissions++;
   if(draft.tripFeatures)throw Object.assign(Error('feature paused'),{code:'trip_features_unavailable'});
   return {id:receiptId,status:'published'};
 },true,{instantPublication:true,allowTripFeatures:true,onCheckBeforeRetry:async()=>{throw Error('unexpected retry check')}});
 find(render(),node=>node.type===OverallRating).props.onChange('4');
 openEquipmentEditor(render).props.onChange(anglerFeatures);
 await render().props.onSubmit({preventDefault(){}});
 assert.equal(submissions,1);
 assert.deepEqual(find(render(),node=>node.type===TripFeaturesEditor).props.value,anglerFeatures);
 const omit=find(render(),node=>node.type==='button'&&node.props.children==='Discard saved trip feature changes');
 assert.ok(omit);omit.props.onClick();
 await render().props.onSubmit({preventDefault(){}});
 assert.equal(submissions,2);
});

test('named water is optional, retains untouched published water, and allows author change or clear',async()=>{
 const initial={quality:5,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null,
  tripWaterwayId:'or-wilson-river',tripResponses:{version:2,answers:{target_species:{state:'answered',value:['Halibut']}}}};
 for(const replacement of [undefined,'wa-quinault-river',null]){
   let sent;
   const {render}=setup(async value=>{sent=value;return {id:receiptId,status:'approved'}},true,
     {initial,mode:'revision',instantPublication:true,allowNamedWater:true});
   const field=find(render(),node=>node.type===FishingPlacePicker);
   assert.equal(field.props.value,'or-wilson-river');
   if(replacement!==undefined)field.props.onChange(replacement);
   await render().props.onSubmit({preventDefault(){}});
   assert.equal(Object.hasOwn(sent,'tripWaterwayId'),replacement!==undefined);
   assert.equal(sent.tripWaterwayId,replacement);
   assert.deepEqual(JSON.parse(JSON.stringify(sent.tripResponses)),initial.tripResponses);
 }
 const hidden=setup(async()=>({id:receiptId,status:'pending'}),true,{allowNamedWater:true,instantPublication:false});
 assert.equal(find(hidden.render(),node=>node.type===FishingPlacePicker),undefined);
});

test('a confirmed discovery pause retains the selected place and lets the reviewer publish without changing it',async()=>{
 const received=[];
 const {render}=setup(async draft=>{
  received.push(draft);
  if(draft.tripWaterwayId)throw Object.assign(Error('paused'),{code:'trip_discovery_unavailable'});
  return {id:receiptId,status:'published'};
 },true,{instantPublication:true,allowNamedWater:true,onCheckBeforeRetry:async()=>{throw Error('unexpected retry check')}});
 find(render(),node=>node.type===OverallRating).props.onChange('4');
 find(render(),node=>node.type===FishingPlacePicker).props.onChange('wa-quinault-reservation');
 await render().props.onSubmit({preventDefault(){}});
 assert.equal(find(render(),node=>node.type===FishingPlacePicker).props.value,'wa-quinault-reservation');
 const discard=find(render(),node=>node.type==='button'&&node.props.children==='Discard saved trip location change');
 discard.props.onClick();
 await render().props.onSubmit({preventDefault(){}});
 assert.equal(received.length,2);
 assert.equal(Object.hasOwn(received[1],'tripWaterwayId'),false);
 assert.equal(received[1].quality,4);
});

test('observed methods, gear and month share one angler feature patch and keep a legacy date editable',async()=>{
 const options={instantPublication:true,allowTripFeatures:true,allowNamedWater:true};
 const observed={methodIds:['trolling'],gearIds:['forward-facing-sonar'],fishedMonth:6};
 let sent;
 const accept=async draft=>{sent=draft;return {id:receiptId,status:'published'}};
 const date=render=>find(render(),node=>node.type==='input'&&node.props.type==='month');
 const {render}=setup(accept,true,options);
 find(render(),node=>node.type===OverallRating).props.onChange('5');
 assert.equal(openEquipmentEditor(render).props.allowObservedFishing,true);
 assert.equal(openEquipmentEditor(render).props.allowObservedMonth,true);assert.equal(date(render),undefined);
 openEquipmentEditor(render).props.onChange(observed);
 find(render(),node=>node.type===FishingPlacePicker).props.onChange('wa-quinault-river');
 find(render(),node=>node.type===details.TripDetails).props.onChange({target_species:['Halibut']});
 await render().props.onSubmit({preventDefault(){}});
 assert.deepEqual(sent.tripFeatures,observed);assert.equal(sent.tripWaterwayId,'wa-quinault-river');assert.equal(sent.tripMonth,null);
 assert.deepEqual(Array.from(sent.tripResponses.answers.target_species.value),['Halibut']);assert.equal(sent.quality,5);
 const initial={quality:4,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:'2024-05'};
 const edit=setup(async draft=>{sent=draft;return {id:receiptId,status:'approved'}},true,{...options,initial,mode:'revision'});
 assert.equal(openEquipmentEditor(edit.render).props.allowObservedMonth,false);assert.equal(date(edit.render).props.value,'2024-05');
 date(edit.render).props.onChange({target:{value:'2025-06'}});
 await edit.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.tripMonth,'2025-06');assert.equal(Object.hasOwn(sent,'tripFeatures'),false);
 const both=setup(async draft=>{sent=draft;return {id:receiptId,status:'approved'}},true,
  {...options,initial:{...initial,tripFeatures:observed},mode:'revision'});
 assert.equal(date(both.render),undefined);assert.equal(openEquipmentEditor(both.render).props.value.fishedMonth,6);
 openEquipmentEditor(both.render).props.onChange({methodIds:['trolling'],gearIds:['forward-facing-sonar']});
 assert.equal(date(both.render),undefined);
 await both.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.tripMonth,null);assert.equal(Object.hasOwn(sent.tripFeatures,'fishedMonth'),false);
 const booking=setup(accept,true,{...options,allowNamedWater:false});
 assert.equal(openEquipmentEditor(booking.render).props.allowObservedFishing,false);assert.ok(date(booking.render));
 const paused=setup(accept,true,{...options,allowNamedWater:false,initial:{...initial,tripFeatures:observed},mode:'revision'});
 assert.equal(date(paused.render),undefined);
 assert.ok(find(paused.render(),node=>node.type==='p'&&Array.isArray(node.props.children)&&node.props.children.includes('June')));
});

test('discarding a paused observation keeps the angler’s booking details and previous observations',async()=>{
 const booking={price:{cents:25000,basis:'per_person'}};
 const {anglerEquipmentFeatures}=await import('./angler-trip-features-fixture.mjs');
 const original={methodIds:['bottom-fishing'],boatLengthFt:22.4,beginnerFriendly:false,electronicsIds:anglerEquipmentFeatures.electronicsIds};
 const initial={quality:4,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null,tripFeatures:original};
 const received=[];
 const {render}=setup(async draft=>{
  received.push(draft);
  if(received.length===1)throw Object.assign(Error('paused'),{code:'trip_discovery_unavailable'});
  return {id:receiptId,status:'approved'};
 },true,{initial,mode:'revision',instantPublication:true,allowNamedWater:true,allowTripFeatures:true});
 openEquipmentEditor(render).props.onChange({...booking,gearIds:['gps-anchor'],fishedMonth:6,boatLengthFt:25,beginnerFriendly:true});
 find(render(),node=>node.type===FishingPlacePicker).props.onChange('wa-quinault-river');
 await render().props.onSubmit({preventDefault(){}});
 find(render(),node=>node.type==='button'&&node.props.children==='Discard saved fishing observation changes').props.onClick();
 find(render(),node=>node.type==='button'&&node.props.children==='Discard saved trip location change').props.onClick();
 await render().props.onSubmit({preventDefault(){}});
 assert.deepEqual(JSON.parse(JSON.stringify(received[1].tripFeatures)),{...booking,...original});
});

test('boat amenities have one optional survey input and stay independent of stored gear',async()=>{
 const flags={instantPublication:true,allowTripFeatures:true,allowNamedWater:true};
 const base={quality:5,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null};
 const amenities=render=>openEquipmentEditor(render).props.boatAmenities.props;
 let sent;
 const capture=async draft=>{sent=draft;return {id:receiptId,status:'approved'}};
 const initial={...base,tripFeatures:{gearIds:['clam-guns','marine-radar']},
  tripResponses:{version:2,answers:{boat_heat:{state:'answered',value:false}}}};
 const edit=setup(capture,true,{...flags,initial,mode:'revision'});
 assert.equal(find(edit.render(),node=>node.type===details.TripDetails).props.showBoatAmenities,false);
 assert.deepEqual(Array.from(amenities(edit.render).fields,field=>field.key),['boat_cover','boat_heat','forward_sonar','forward_sonar_skill','forward_sonar_explanation']);
 assert.equal(amenities(edit.render).draft.boat_cover,undefined);
 assert.equal(amenities(edit.render).draft.boat_heat,'value:no');
 await edit.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(sent,'tripFeatures'),false);
 assert.equal(Object.hasOwn(sent.tripResponses.answers,'boat_cover'),false);
 assert.equal(sent.tripResponses.answers.boat_heat.value,false);

 const changed=setup(capture,true,{...flags,initial,mode:'revision'});
 amenities(changed.render).onChange({boat_heat:'value:yes'});
 assert.deepEqual(Array.from(openEquipmentEditor(changed.render).props.value.gearIds),['clam-guns','marine-radar']);
 await changed.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(sent,'tripFeatures'),false);
 assert.equal(Object.hasOwn(sent.tripResponses.answers,'boat_cover'),false);
 assert.equal(sent.tripResponses.answers.boat_heat.value,true);

 const priorCover={...initial,tripResponses:{version:2,answers:{
  ...initial.tripResponses.answers,boat_cover:{state:'answered',value:true},
 }}};
 const cleared=setup(capture,true,{...flags,initial:priorCover,mode:'revision'});
 assert.equal(amenities(cleared.render).draft.boat_cover,'value:yes');
 amenities(cleared.render).onChange({boat_heat:'value:no'});
 await cleared.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(sent,'tripFeatures'),false);
 assert.equal(Object.hasOwn(sent.tripResponses.answers,'boat_cover'),false);
 assert.equal(sent.tripResponses.answers.boat_heat.value,false);

 const legacy=setup(capture,true,{...flags,initial,mode:'revision',allowNamedWater:false});
 assert.equal(find(legacy.render(),node=>node.type===details.TripDetails).props.showBoatAmenities,true);
 assert.equal(openEquipmentEditor(legacy.render).props.boatAmenities,false);
});

test('stars alone and a single boat observation need no other optional answers',async()=>{
 const flags={instantPublication:true,allowTripFeatures:true,allowNamedWater:true};
 let sent;
 const capture=async draft=>{sent=draft;return {id:receiptId,status:'published'}};
 const stars=setup(capture,true,flags);
 assert.ok(equipmentSection(stars.render()));
 assert.equal(find(stars.render(),node=>node.type===TripFeaturesEditor),undefined);
 find(stars.render(),node=>node.type===OverallRating).props.onChange('5');
 await stars.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.quality,5);
 for(const key of ['tripFeatures','tripResponses','tripWaterwayId'])assert.equal(Object.hasOwn(sent,key),false);

 const observed=setup(capture,true,flags);
 find(observed.render(),node=>node.type===OverallRating).props.onChange('5');
 const editor=openEquipmentEditor(observed.render);
 editor.props.boatAmenities.props.onChange({boat_cover:'value:yes',boat_heat:'na'});
 await observed.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(sent,'tripFeatures'),false);
 assert.equal(sent.tripResponses.answers.boat_cover.value,true);
 assert.equal(sent.tripResponses.answers.boat_heat.state,'not_applicable');
});

test('a booking retry while discovery is closed discards each new observation edit independently',async()=>{
 const {anglerEquipmentFeatures}=await import('./angler-trip-features-fixture.mjs');
 const previous={boatLengthFt:22.4,electronicsIds:anglerEquipmentFeatures.electronicsIds};
 const booking={price:{cents:25000,basis:'per_person'}};
 const cases=[
  {...booking,electronicsIds:previous.electronicsIds},
  {...booking,...previous,beginnerFriendly:false},
  {...booking,boatLengthFt:previous.boatLengthFt},
 ];
 for(const tripFeatures of cases){
  const received=[];
  const initial={quality:4,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',
   tripMonth:null,tripFeatures:previous};
  const {render}=setup(async draft=>{received.push(draft);return {id:receiptId,status:'approved'}},true,{
   initial,mode:'revision',instantPublication:true,allowNamedWater:false,allowTripFeatures:true,
  });
  openEquipmentEditor(render).props.onChange(tripFeatures);
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(received.length,0);
  find(render(),node=>node.type==='button'&&node.props.children==='Discard saved fishing observation changes').props.onClick();
  await render().props.onSubmit({preventDefault(){}});
  assert.equal(received.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(received[0].tripFeatures)),{...booking,...previous});
 }
});

// Every place the form asks about sonar: the survey question wherever it is rendered, and the electronics checkbox.
function sonarPrompts(render) {
 const editor=openEquipmentEditor(render),form=render();
 const more=find(form,node=>node.type===details.TripDetails);
 const asked=fields=>Array.from(fields??[]).some(field=>field.key==='forward_sonar');
 const suggested=find(more.props.inlineQuestions,node=>node.type===details.TripFields);
 return {electronics:asked(editor.props.boatAmenities?.props?.fields),suggested:asked(suggested?.props.fields),
  tellUsMore:!asked(more.props.inlineFields),checkbox:!editor.props.inlineSonar};
}

test('forward-facing sonar is asked exactly once, whatever the trip',()=>{
 const flags={instantPublication:true,allowTripFeatures:true,allowNamedWater:true};
 const accept=async()=>({id:receiptId,status:'published'});
 const plain=setup(accept,true,flags);
 assert.deepEqual(sonarPrompts(plain.render),{electronics:true,suggested:false,tellUsMore:false,checkbox:false});
 find(plain.render(),node=>node.type===details.TripDetails).props.onChange({target_species:['Walleye']});
 assert.deepEqual(sonarPrompts(plain.render),{electronics:false,suggested:true,tellUsMore:false,checkbox:false});
 // Without the electronics choices, the question keeps its place in the trip details.
 const older=setup(accept,true,{...flags,allowNamedWater:false});
 const more=find(older.render(),node=>node.type===details.TripDetails);
 assert.equal(openEquipmentEditor(older.render).props.allowObservedFishing,false);
 assert.equal(more.props.inlineFields.some(field=>field.key==='forward_sonar'),false);
});

test('a sonar checkbox saved earlier shows as used, supports follow-ups and can be corrected',async()=>{
 const initial={quality:5,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null,
  tripFeatures:{gearIds:['forward-facing-sonar','marine-radar']}};
 let sent;
 const open=()=>setup(async draft=>{sent=draft;return {id:receiptId,status:'approved'}},true,
  {initial,mode:'revision',instantPublication:true,allowTripFeatures:true,allowNamedWater:true});
 const question=render=>openEquipmentEditor(render).props.boatAmenities.props;

 const untouched=open();
 assert.equal(question(untouched.render).draft.forward_sonar,'value:used');
 question(untouched.render).onChange({...question(untouched.render).draft,boat_heat:'value:yes'});
 await untouched.render().props.onSubmit({preventDefault(){}});
 assert.equal(Object.hasOwn(sent.tripResponses.answers,'forward_sonar'),false,'an unrelated answer adds no sonar answer');
 assert.equal(Object.hasOwn(sent,'tripFeatures'),false);

 const rated=open();
 question(rated.render).onChange({...question(rated.render).draft,forward_sonar_skill:'value:4'});
 await rated.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.tripResponses.answers.forward_sonar.value,'used');
 assert.equal(sent.tripResponses.answers.forward_sonar_skill.value,4);

 const corrected=open();
 question(corrected.render).onChange({forward_sonar:'value:unused'});
 await corrected.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.tripResponses.answers.forward_sonar.value,'unused');
 assert.deepEqual(Array.from(sent.tripFeatures.gearIds),['marine-radar']);
});

const smoking=render=>find(render(),node=>node.type===details.TripFields&&Array.from(node.props.fields).some(field=>field.key==='guide_smoked'));

test('the smoking question waits for its switch, starts unanswered and is sent only as answered',async()=>{
 let sent;
 const capture=async draft=>{sent=draft;return {id:receiptId,status:'pending'}};
 assert.equal(smoking(setup(capture,true).render),undefined);
 assert.equal(smoking(setup(capture,false,{allowSmokingQuestion:true}).render),undefined);
 const {render}=setup(capture,true,{allowSmokingQuestion:true});
 enterReview(render);
 assert.equal(smoking(render).props.draft.guide_smoked,undefined);
 smoking(render).props.onChange({guide_smoked:'value:unsure'});
 await render().props.onSubmit({preventDefault(){}});
 assert.deepEqual(JSON.parse(JSON.stringify(sent.tripResponses)),{version:3,answers:{guide_smoked:{state:'answered',value:'unsure'}}});
 const skipped=setup(capture,true,{allowSmokingQuestion:true});
 enterReview(skipped.render);
 await skipped.render().props.onSubmit({preventDefault(){}});
 assert.equal(sent.tripResponses,undefined);
});

test('a saved smoking answer stays editable if the question is switched off',()=>{
 const initial={quality:5,intensity:null,wouldBookAgain:null,body:'',firsthand:false,relationship:'none',tripMonth:null,
  tripResponses:{version:3,answers:{guide_smoked:{state:'answered',value:'no'}}}};
 const {render}=setup(async()=>({id:receiptId,status:'approved'}),true,{initial,mode:'revision'});
 assert.equal(smoking(render).props.draft.guide_smoked,'value:no');
});
