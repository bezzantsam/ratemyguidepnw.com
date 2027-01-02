import * as tripCatalog from '../lib/trip-features/catalog.mjs';
import * as reviewSpecies from '../lib/guide-offerings/review-species.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url),ts=require('typescript');
function StarRating(){}
function compile(path,imports={}) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};vm.runInNewContext(code,{exports,require:name=>imports[name]??require(name)});return exports;
}
const model=compile('components/launch/trip-responses.ts',{'../../lib/guide-offerings/review-species.mjs':reviewSpecies});
function plain(value){return JSON.parse(JSON.stringify(value))}
function find(node,predicate){if(!node||typeof node!=='object')return;if(predicate(node))return node;for(const child of [node.props?.children].flat(Infinity)){const found=find(child,predicate);if(found)return found}}

test('unanswered, not applicable, false and zero remain distinct',()=>{
  assert.equal(model.encodeTripResponses({}).value,null);
  const result=model.encodeTripResponses({teaching_requested:'value:no',children_present:'na',actual_duration_minutes:'value:0',conversation_preference:'value:quiet'});
  assert.equal(result.error,null);
  assert.deepEqual(plain(result.value),{version:1,answers:{teaching_requested:{state:'answered',value:false},children_present:{state:'not_applicable'},actual_duration_minutes:{state:'answered',value:0},conversation_preference:{state:'answered',value:'quiet'}}});
  assert.equal(Object.hasOwn(result.value.answers,'guide_patience'),false);
});

test('unknown, incomplete and out-of-range answers fail rather than being dropped',()=>{
  for(const draft of [{invented:'value:x'},{effort:'value:0'},{actual_duration_minutes:'value:'},{actual_duration_minutes:'value:1441'},{dog_present:'value:maybe'},{setting:'value:mountain'}]) assert.ok(model.encodeTripResponses(draft).error);
});

test('editing round trips recognized answers and rejects unknown or malformed versions',()=>{
  const original={version:1,answers:{dog_present:{state:'answered',value:false},children_present:{state:'not_applicable'},actual_duration_minutes:{state:'answered',value:0}}};
  const decoded=model.decodeTripResponses(original);
  assert.deepEqual(plain(model.encodeTripResponses(decoded).value),original);
  assert.equal(model.decodeTripResponses({version:4,answers:{}}),null);
  assert.equal(model.decodeTripResponses({version:1,answers:{new_field:{state:'answered',value:'x'}}}),null);
  assert.equal(model.decodeTripResponses({version:1,answers:{dog_present:{state:'not_applicable',value:false}}}),null);
});

test('optional controls start unanswered and never collect names or free text',()=>{
  const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,react:{useId:()=>':test:'},'./trip-responses':model});
  let draft={};const render=()=>views.TripFields({fields:model.TRIP_FIELDS,draft,onChange:value=>{draft=value}});
  assert.equal(views.TripDetails({draft,onChange:()=>{}}).type,'details');
  let tree=render();
  const dog=find(tree,n=>n.type==='select'&&n.props.id.endsWith('-dog_present'));
  assert.equal(dog.props.value,'');dog.props.onChange({target:{value:'value:no'}});
  tree=render();const duration=find(tree,n=>n.type==='select'&&n.props.id.endsWith('-actual_duration_minutes'));
  duration.props.onChange({target:{value:'value'}});
  assert.ok(model.encodeTripResponses(draft).error);
  tree=render();find(tree,n=>n.type==='input'&&n.props.id.endsWith('-actual_duration_minutes-minutes')).props.onChange({target:{value:'0'}});
  assert.equal(model.encodeTripResponses(draft).value.answers.dog_present.value,false);
  assert.equal(model.encodeTripResponses(draft).value.answers.actual_duration_minutes.value,0);
  assert.equal(find(render(),n=>n.type==='textarea'),undefined);
});


test('survey ratings reuse organization once and keep blank and numeric zero separate',()=>{
  assert.equal(model.TRIP_FIELDS.filter(field=>field.key==='organization').length,1);
  const draft={organization:'value:4',kindness:'value:5',fishiness:'value:2',fish_landed:'value:0'};
  const payload=model.encodeTripResponses(draft).value;
  assert.deepEqual(plain(model.decodeTripResponses(payload)),draft);
  assert.equal(payload.answers.fish_landed.value,0);
  const skipped=model.encodeTripResponses({...draft,fish_landed:''}).value;
  assert.equal(Object.hasOwn(skipped.answers,'fish_landed'),false);
  const unavailable=model.encodeTripResponses({...draft,fish_landed:'na'}).value;
  assert.deepEqual(plain(unavailable.answers.fish_landed),{state:'not_applicable'});
  assert.deepEqual(Array.from(model.describeTripResponses(payload)),[
    'Kindness: 5 / 5','Organization: 4 / 5','Finding fish: 2 / 5','Fish landed by the group: 0',
  ]);
  for(const entry of ['value:-1','value:2.5','value:2147483648','value:','value:unknown']) {
    assert.ok(model.encodeTripResponses({fish_landed:entry}).error,entry);
  }
  assert.equal(model.encodeTripResponses({fish_landed:'value:2147483647'}).value.answers.fish_landed.value,2147483647);
});


test('cleared survey ratings and catch display as unanswered without changing stored state',()=>{
  const doc={version:1,answers:{kindness:{state:'not_applicable'},organization:{state:'not_applicable'},
    fishiness:{state:'not_applicable'},fish_landed:{state:'not_applicable'},children_present:{state:'not_applicable'}}};
  const draft=model.decodeTripResponses(doc);
  assert.deepEqual(plain(model.encodeTripResponses(draft).value),doc);
  assert.deepEqual(Array.from(model.describeTripResponses(doc)),[
    'Were children on the trip? Not applicable','Kindness: Unanswered','Organization: Unanswered',
    'Finding fish: Unanswered','Fish landed by the group: Unanswered',
  ]);
  const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,react:{useId:()=>':test:'},'./trip-responses':model});
  const tree=views.TripFields({fields:[...model.REVIEW_TRIP_RATINGS,model.FISH_LANDED_FIELD],draft,onChange:()=>{}});
  for(const key of ['kindness','organization','fishiness','fish_landed']) {
    const field=find(tree,node=>node.key===key&&node.type===StarRating)??find(tree,node=>node.type==='input'&&node.props.id.endsWith('-'+key));
    assert.equal(field.props.value,'');
    assert.equal(field.props.notApplicableLabel,undefined);
  }
  assert.equal(find(tree,node=>node.type==='option'&&node.props.value==='na'),undefined);
});

test('species picker adds and removes multiple canonical targets and edits legacy singles',()=>{
  const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,'./trip-responses':model});
  const field=model.TRIP_FIELDS.find(item=>item.kind==='species');
  let entry='value:chinook';
  const render=()=>views.SpeciesChoices({field,entry,onChange:value=>{entry=value}});
  const change=(species,checked)=>find(render(),n=>n.type==='label'&&n.props.children[1]===species).props.children[0].props.onChange({target:{checked}});
  for(const key of Object.keys(reviewSpecies.legacySpecies)){
    const doc={version:1,answers:{target_species:{state:'answered',value:key}}};
    assert.deepEqual(plain(model.encodeTripResponses(model.decodeTripResponses(doc)).value),doc);
  }
  for(const species of ['Halibut','Lingcod','Rockfish','Sturgeon','Walleye'])change(species,true);
  change('Rockfish',false);
  assert.deepEqual(plain(entry),['Chinook Salmon','Halibut','Lingcod','Sturgeon','Walleye']);
  const encoded=model.encodeTripResponses({target_species:entry}).value;
  assert.equal(encoded.version,2);
  assert.deepEqual(plain(model.decodeTripResponses(encoded)),{target_species:plain(entry)});
  assert.match(model.describeTripResponses(encoded)[0],/Chinook Salmon, Halibut, Lingcod, Sturgeon, Walleye/);
  change('Unknown',true);assert.deepEqual(plain(entry),['Unknown']);
  change('Lingcod',true);assert.deepEqual(plain(entry),['Lingcod']);
  change('Not applicable',true);assert.equal(entry,'na');
  change('Not applicable',false);assert.equal(entry,'');
  assert.equal(model.encodeTripResponses({target_species:entry}).value,null);
});

test('angler editing preserves retired targets and historic albacore while offering one Tuna and a named black cod choice',()=>{
 const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,'./trip-responses':model});
 const field=model.TRIP_FIELDS.find(item=>item.kind==='species');
 let entry=['Flatfish','Albacore tuna','Tuna'];
 const render=()=>views.SpeciesChoices({field,entry,onChange:next=>{entry=next}});
 const label=(name,tree=render())=>find(tree,node=>node.type==='label'&&node.props.children[1]===name);
 const other=find(render(),node=>node.type==='details'&&node.props.children[0].props.children[0]==='Other species');
 const check=(name,on)=>label(name).props.children[0].props.onChange({target:{checked:on}});
 assert.equal(label('Flatfish'),undefined);assert.equal(label('Albacore tuna'),undefined);
 assert.equal(label('Tuna').props.children[0].props.checked,true);
 assert.ok(label('Sablefish (black cod)',other));
 check('Sablefish (black cod)',true);
 assert.deepEqual(plain(model.encodeTripResponses({target_species:entry}).value.answers.target_species.value),['Flatfish','Albacore tuna','Tuna','Sablefish (black cod)']);
 check('Tuna',false);check('Tuna',true);
 find(render(),node=>node.type==='button'&&node.props.children.includes('Flatfish')).props.onClick();
 assert.deepEqual(plain(entry),['Sablefish (black cod)','Tuna']);
});

test('boat and forward-facing sonar answers round trip and only observed use opens follow-ups',()=>{
  const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,react:{useId:()=>':test:'},'./trip-responses':model});
  let draft={};
  const control=key=>find(views.TripFields({fields:model.TRIP_FIELDS,draft,onChange:value=>{draft=value}}),n=>n.key===key&&n.type===StarRating||n.type==='select'&&n.props.id.endsWith('-'+key));
  const choose=(key,value)=>{
    const field=control(key);
    if(field.type===StarRating)field.props.onChange(value.replace('value:',''));else field.props.onChange({target:{value}});
  };
  assert.equal(control('forward_sonar_skill'),undefined);
  for(const [key,value] of Object.entries({boat_cover:'value:yes',boat_heat:'value:no',boat_seating:'na',boat_comfort:'value:4',
    forward_sonar:'value:used',forward_sonar_skill:'value:5',forward_sonar_explanation:'value:2'}))choose(key,value);
  const doc=model.encodeTripResponses(draft).value;
  assert.equal(doc.version,2);assert.deepEqual(plain(model.decodeTripResponses(doc)),plain(draft));
  assert.deepEqual(Array.from(model.describeTripResponseEntries(doc),item=>item.answer),['Yes','No','Not applicable','4 / 5','On board and used','5 / 5','2 / 5']);
  choose('forward_sonar_explanation','na');
  assert.equal(model.encodeTripResponses(draft).value.answers.forward_sonar_explanation.state,'not_applicable');
  for(const state of ['value:unused','value:absent','value:unknown','na','']){
    choose('forward_sonar',state);assert.equal(control('forward_sonar_explanation'),undefined);
    assert.equal(Object.hasOwn(draft,'forward_sonar_skill'),false);
  }
  assert.ok(model.encodeTripResponses({...draft,forward_sonar_skill:'value:5'}).error);
  assert.deepEqual(plain(model.encodeTripResponses({},2).value),{version:2,answers:{}});
});

test('marine suggestions precede freshwater targets without reordering recorded species',()=>{
 const views=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,'./trip-responses':model});
 const field=model.TRIP_FIELDS.find(candidate=>candidate.kind==='species');
 const selected=['Walleye','Halibut'];
 const picker=views.SpeciesChoices({field,entry:selected,onChange:()=>{}});
 const group=find(picker,node=>node.props.className==='trip-species-choices');
 const labels=Array.from(group.props.children,node=>node.props.children[1]);
 assert.ok(labels.includes('Walleye')&&labels.includes('Halibut'));
 assert.ok(labels.indexOf('Halibut')<labels.indexOf('Walleye'));
 assert.ok(labels.indexOf('Rockfish')<labels.indexOf('Walleye'));
 assert.deepEqual(plain(model.encodeTripResponses({target_species:selected}).value.answers.target_species.value),selected);
});

test('water search only narrows the choices; the angler must select the named water and can clear it',()=>{
 const waters=[
  {id:'or-wilson-river',state:'OR',name:'Wilson River'},
  {id:'wa-cook-creek-quinault',state:'WA',name:'Cook Creek (Quinault Reservation)'},
  {id:'wa-quinault-river',state:'WA',name:'Quinault River'},
 ];
 let query='',value=null;
 const view=compile('components/launch/FishingPlacePicker.tsx',{
   react:{useId:()=>':water:',useState:initial=>initial===null?[null,()=>{}]:[query,next=>{query=next}]},
   '@/lib/trip-features/waters.mjs':{
     fishingRegions:[{id:'wa-olympic-peninsula',state:'WA',name:'Olympic Peninsula'}],
     searchFishingRegions:(state,text)=>state==='WA'&&text==='OP'?[{id:'wa-olympic-peninsula',state:'WA',name:'Olympic Peninsula'}]:[],
     fishingPlaceById:id=>id==='wa-olympic-peninsula'?{id,state:'WA',name:'Olympic Peninsula'}:waters.find(water=>water.id===id),
     namedWaters:waters,namedWaterById:id=>waters.find(water=>water.id===id),
     sharedWaterName:()=>undefined,
     selectableNamedWaters:(state,text)=>waters.filter(water=>water.state===state&&water.name.toLowerCase().includes(text.toLowerCase())),
   },
 });
 const render=()=>view.FishingPlacePicker({value,onChange:next=>{value=next}});
 const filter=()=>find(render(),node=>node.type==='input'),select=()=>find(render(),node=>node.type==='select');
 filter().props.onChange({target:{value:'Cook Creek'}});
 let stopped=false;filter().props.onKeyDown({key:'Enter',preventDefault(){stopped=true}});
 assert.equal(stopped,true);assert.equal(value,null);
 assert.ok(find(render(),node=>node.type==='option'&&node.props.children==='Cook Creek (Quinault Reservation)'));
 select().props.onChange({target:{value:'wa-cook-creek-quinault'}});
 filter().props.onChange({target:{value:'missing'}});
 assert.equal(select().props.value,'wa-cook-creek-quinault');
 assert.ok(find(render(),node=>node.props.role==='status'));
 select().props.onChange({target:{value:''}});assert.equal(value,null);
 filter().props.onChange({target:{value:'OP'}});assert.equal(value,null);
 assert.ok(find(render(),node=>node.type==='optgroup'&&node.props.label.includes('Fishing areas')));
 select().props.onChange({target:{value:'wa-olympic-peninsula'}});assert.equal(value,'wa-olympic-peninsula');
 value='wa-formerly-listed-water';assert.ok(find(render(),node=>node.type==='option'&&node.props.disabled));
});


test('catch care stays optional and independent with exact version-three answers',()=>{
  const details=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,
    react:{useId:()=>':test:'},'./trip-responses':model});
  let draft={};
  const view=details.TripDetails({draft,onChange:value=>{draft=value}});
  const section=find(view,node=>node.type==='details'&&node.props.children?.[0]?.props?.children==='Catch care (optional)');
  assert.ok(section);
  const fields=()=>details.TripFields({fields:model.CATCH_CARE_FIELDS,draft,onChange:value=>{draft=value}});
  const select=(tree,key)=>find(tree,node=>node.type==='select'&&node.props.id.endsWith('-'+key));
  const choices=control=>control.props.children.flat(Infinity).filter(Boolean).map(option=>option.props.children);
  assert.deepEqual(Array.from(choices(select(fields(),'catch_iced'))),['Not answered','Not applicable (no fish kept)','Yes','No','Unsure']);
  const stars=()=>find(fields(),node=>node.key==='catch_care'&&node.type===StarRating);
  assert.equal(stars().props.value,'');assert.equal(stars().props.notApplicableLabel,undefined);
  assert.equal(model.encodeTripResponses(draft).value,null);
  stars().props.onChange('4');assert.equal(stars().props.value,'4');
  select(fields(),'catch_iced').props.onChange({target:{value:'na'}});
  const result=model.encodeTripResponses({...draft,target_species:['Halibut'],boat_heat:'value:yes'}).value;
  assert.deepEqual(plain(result),{version:3,answers:{catch_care:{state:'answered',value:4},catch_iced:{state:'not_applicable'},
    target_species:{state:'answered',value:['Halibut']},boat_heat:{state:'answered',value:true}}});
  assert.deepEqual(Array.from(model.describeTripResponses(result)).slice(0,2),[
    'Did the crew put your catch on ice? Not applicable (no fish kept)','How well was your catch cared for? 4 / 5']);
  select(fields(),'catch_iced').props.onChange({target:{value:''}});
  assert.deepEqual(plain(model.encodeTripResponses(draft,3).value),{version:3,answers:{catch_care:{state:'answered',value:4}}});
  stars().props.onChange('');
  assert.deepEqual(plain(model.encodeTripResponses(draft,3).value),{version:3,answers:{}});
  assert.equal(model.decodeTripResponses({version:2,answers:{catch_iced:{state:'answered',value:'yes'}}}),null);
  assert.equal(model.decodeTripResponses({version:3,answers:{catch_care:{state:'not_applicable'}}}),null);
  for(const value of ['yes','no','unsure']){
    const encoded=model.encodeTripResponses({catch_iced:'value:'+value}).value;
    assert.equal(model.decodeTripResponses(encoded).catch_iced,'value:'+value);
  }
  assert.ok(model.encodeTripResponses({catch_care:'value:6'}).error);
  assert.ok(model.encodeTripResponses({catch_iced:'value:free text'}).error);
});

test('a shared review water keeps the old reach on edit and defaults a fresh choice to the guide state',async()=>{
 const waterCatalog=await import('../lib/trip-features/waters.mjs');
 const view=compile('components/launch/FishingPlacePicker.tsx',{
  react:{useId:()=>':water:',useState:value=>[value,()=>{}]},
  '@/lib/trip-features/waters.mjs':waterCatalog,
 });
 let saved='wa-lower-columbia-river';
 const render=()=>view.FishingPlacePicker({value:saved,defaultState:'OR',onChange:id=>{saved=id}});
 const menu=()=>find(render(),node=>node.type==='select'&&!node.props.required);
 const state=()=>find(render(),node=>node.type==='select'&&node.props.required);
 assert.equal(menu().props.value,'Columbia River');
 assert.equal(state().props.value,'WA');
 assert.equal(saved,'wa-lower-columbia-river');
 menu().props.onChange({target:{value:'Buoy 10'}});
 assert.equal(saved,'wa-buoy-10');
 menu().props.onChange({target:{value:''}});
 menu().props.onChange({target:{value:'Columbia River'}});
 assert.equal(saved,'or-columbia-river');
 state().props.onChange({target:{value:'WA'}});
 assert.equal(saved,'wa-columbia-river');
});

test('the smoking answer keeps yes, no and not sure apart and never appears among the extra questions',()=>{
  const details=compile('components/launch/TripDetails.tsx',{'./StarRating':{default:StarRating},'../../lib/trip-features/catalog.mjs':tripCatalog,
    react:{useId:()=>':test:'},'./trip-responses':model});
  const control=find(details.TripFields({fields:[model.GUIDE_SMOKED_FIELD],draft:{},onChange(){}}),node=>node.type==='select');
  assert.equal(control.props.value,'');
  assert.deepEqual(Array.from(control.props.children.flat(Infinity).filter(Boolean),option=>option.props.children),['Not answered','Yes','No','Not sure']);
  for(const [value,label] of [['yes','Yes'],['no','No'],['unsure','Not sure']]){
    const doc=model.encodeTripResponses({guide_smoked:'value:'+value}).value;
    assert.deepEqual(plain(doc),{version:3,answers:{guide_smoked:{state:'answered',value}}});
    assert.deepEqual(plain(model.decodeTripResponses(doc)),{guide_smoked:'value:'+value});
    assert.deepEqual(Array.from(model.describeTripResponses(doc)),['Did the guide smoke during your trip? '+label]);
  }
  assert.ok(model.encodeTripResponses({guide_smoked:'na'}).error);
  assert.equal(model.decodeTripResponses({version:2,answers:{guide_smoked:{state:'answered',value:'no'}}}),null);
  const more=details.TripDetails({draft:{},onChange(){}});
  const listed=[];
  (function walk(node){if(!node||typeof node!=='object')return;if(node.type===details.TripFields)listed.push(...node.props.fields);[node.props?.children].flat(Infinity).forEach(walk)})(more);
  assert.ok(listed.length);assert.equal(listed.includes(model.GUIDE_SMOKED_FIELD),false);
});
