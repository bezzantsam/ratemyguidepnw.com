import * as marineElectronics from '../lib/trip-features/marine-electronics.mjs';
import * as boatCatalog from '../lib/trip-features/catalog.mjs';
import * as portCatalog from '../lib/trip-features/ports.mjs';
import * as waterCatalog from '../lib/trip-features/waters.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createElement} from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import * as catalog from '../lib/captain-fishing/catalog.mjs';
import * as tripFeaturesValidation from '../lib/trip-features/model.mjs';

function load(path,dependencies={},globals={}) {
  const exports={};
  const {outputText}=ts.transpileModule(readFileSync(path,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  });
  runInNewContext(outputText,{exports,URL,URLSearchParams,require:id=>dependencies[id],...globals});
  return exports;
}

const query=load('lib/directory-query.ts',{'./trip-features/marine-electronics.mjs':marineElectronics,'./trip-features/catalog.mjs':boatCatalog,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog,'./captain-fishing/catalog.mjs':catalog});
const url=load('lib/directory-url.ts',{'./directory-query':query,'./trip-features/ports.mjs':portCatalog,'./trip-features/waters.mjs':waterCatalog});
const source={jurisdiction:'OR',sourceId:'OG.0002193'};
const secondSource={jurisdiction:'OR',sourceId:'OG.0000047'};
const estuary={
  id:'p1',title:'Fixture estuary sturgeon',jurisdiction:'OR',waterway:'Columbia River Estuary',
  launchArea:'Astoria',species:['Sturgeon'],months:[5],vesselId:null,
  bookingStyle:'call_to_confirm',duration:'half_day',methodIds:['plunking'],gearIds:['manual-downriggers'],
};
const nearshore={
  id:'p2',title:'Fixture nearshore bottomfish',jurisdiction:'WA',waterway:'Pacific Ocean',
  launchArea:'Ilwaco',species:['Lingcod','Rockfish'],months:[7],vesselId:null,
  bookingStyle:'per_seat',duration:'full_day',methodIds:['bottom-fishing'],gearIds:['electric-fishing-reels'],
};
const profile=({ ...source, publishedVersion:1, attribution:'captain_declared', vessels:[], offerings:[estuary,nearshore] });
const listing={
  id:source.sourceId,name:'Fixture Captain',business:'Shared Fixture Outfit',states:['Oregon'],
  areas:[],advertisedWaters:[],searchAliases:[],captainTrips:profile.offerings,
};
const otherListing={...listing,id:secondSource.sourceId,name:'Another Captain',captainTrips:[]};
const baseline={state:'All',sourceZone:'All areas',advertisedWater:'All advertised waters',query:''};
const holderModels=[
  ['folbe-advantage','Folbe Advantage'],
  ['folbe-advantage-jr','Folbe Advantage Jr.'],
  ['scotty-striker','Scotty Striker'],
  ['tempress-fish-on-original','TEMPRESS Original Fish-On!'],
];
const holderIds=holderModels.map(([id])=>id);
const holderLabels=holderModels.map(([,label])=>label);

test('legacy gear remains readable while retired bookmarks fail closed without leaking labels',async()=>{
  const legacy=['clam-guns','clam-shovels','clam-rakes','crab-pots','shrimp-pots','crab-rings',
    'pot-pullers','manual-pot-pullers','electric-pot-pullers','baitcasting-tackle'];
  const trip={...nearshore,gearIds:legacy};
  const row={...listing,captainTrips:[trip]};
  const {client,signal}=projection(()=>({profile:{...profile,offerings:[trip]}}));
  assert.deepEqual(Array.from((await client.fetchCaptainTripsForProfile(source,signal)).offerings[0].gearIds),legacy);
  const menu=query.directoryMethodGroups(['Clam tube','Clam digging','Crab ring fishing','Pot fishing','Spey casting']);
  assert.deepEqual(Array.from(menu.gear),[
    'Forward-facing sonar (LiveScope)','Fish finder','GPS anchor (Spot-Lock)','Marine radar','Thermal camera','Marine autopilot',
    'Downriggers','Electric reels','Trolling rod holders','Offshore outboard bracket',...holderLabels,'Covered boat','Heated boat','Onboard toilet (head)',
  ]);
  assert.ok(menu.methods.includes('Spey casting'));
  for(const method of ['Clam tube','Clam digging','Crab ring fishing','Pot fishing']){
    assert.ok(!menu.methods.includes(method));
    assert.equal(url.parseDirectoryState('?method='+encodeURIComponent(method),[row]).unavailableFilter,true);
    assert.equal(query.matchingCaptainTrips(row,{...baseline,method}).length,0);
  }
  for(const id of legacy){
    const state=url.parseDirectoryState('?gear='+id+'&state=Washington',[row]);
    assert.equal(state.gear,undefined);
    assert.equal(state.unavailableFilter,true);
    assert.equal(url.directoryUrl(state),'/guides?state=Washington&unavailable=1');
    assert.equal(url.safeDirectoryReturn(url.directoryUrl(state)),url.directoryUrl(state));
    assert.equal(query.filterDirectoryEntries([row],{...baseline,unavailableFilter:state.unavailableFilter}).length,0);
    assert.equal(query.matchingCaptainTrips(row,{...baseline,gear:id}).length,0);
  }
});

test('approved gear marks equivalent sonar as one choice without matching ordinary sonar',()=>{
  const sonar={...estuary,gearIds:['forward-facing-sonar']};
  const finder={...nearshore,gearIds:['fishfinders']};
  const captain={...listing,captainTrips:[sonar,finder]};
  const editorial={...otherListing,advertisedMethods:['LiveScope','Fish finder','Downriggers']};
  const ids=filters=>Array.from(query.filterDirectoryEntries([captain,editorial],{...baseline,...filters}),entry=>entry.id);
  for(const term of ['LiveScope','Lowrance ActiveTarget','MEGA Live']){
    assert.deepEqual(ids({query:term,advertisedWater:'Astoria'}),[captain.id]);
    assert.deepEqual(ids({query:'Ilwaco '+term}),[]);
    assert.equal(url.parseDirectoryState('?gear='+encodeURIComponent(term),[captain]).gear,'forward-facing-sonar');
  }
  assert.deepEqual(ids({query:'sonar',advertisedWater:'Ilwaco'}),[captain.id]);
  assert.deepEqual(ids({query:'Fish finder',advertisedWater:'Astoria'}),[]);
  assert.deepEqual(ids({query:'Fixture Captain',gear:'fishfinders',identityOnly:true}),[captain.id]);
  assert.deepEqual(ids({query:'Fixture nearshore bottomfish',gear:'fishfinders',identityOnly:true}),[]);
  assert.deepEqual(ids({gear:'forward-facing-sonar',state:'Washington'}),[]);
  assert.deepEqual(ids({gear:'fishfinders',state:'Washington'}),[captain.id]);
});

test('Mercury Skyhook search uses the existing GPS-anchor filter and explicit trip gear',()=>{
  const captain={...listing,captainTrips:[{...estuary,gearIds:['gps-anchor']},nearshore]};
  const ids=filters=>Array.from(query.filterDirectoryEntries([captain],{...baseline,...filters}),entry=>entry.id);
  for(const term of ['Skyhook','Mercury Skyhook','Mercury Sky-Hook']){
    assert.equal(url.parseDirectoryState('?gear='+encodeURIComponent(term),[captain]).gear,'gps-anchor');
    assert.deepEqual(ids({query:term,advertisedWater:'Astoria'}),[captain.id]);
    assert.deepEqual(ids({query:term,advertisedWater:'Ilwaco'}),[]);
  }
  assert.equal(catalog.resolveFishingOptionId('Mercury','gear'),undefined);
});

test('plain FLIR is a search shortcut only, scoped to explicit thermal-camera gear',()=>{
  assert.equal(catalog.resolveFishingSearchOptionId('FLIR','gear'),'thermal-camera');
  assert.equal(catalog.resolveFishingSearchOptionId('  flir '),'thermal-camera');
  assert.equal(catalog.resolveFishingSearchOptionId('FLIR','method'),undefined);
  assert.equal(catalog.resolveFishingSearchOptionId('FLIR visible-light camera','gear'),undefined);
  assert.equal(catalog.resolveFishingOptionId('FLIR','gear'),undefined);
  assert.equal(catalog.resolveFishingOptionId('FLIR M364C','gear'),'thermal-camera');
  assert.deepEqual(catalog.projectFishingOptionIds(['FLIR'],'gear'),[]);
  assert.equal(catalog.validFishingSelection([],['FLIR']),false);
  const captain={...listing,captainTrips:[{...estuary,gearIds:['thermal-camera']},nearshore]};
  const gear=catalog.resolveFishingSearchOptionId('FLIR','gear');
  assert.equal(query.matchingCaptainTrips(captain,{...baseline,gear,advertisedWater:'Astoria'}).length,1);
  assert.equal(query.matchingCaptainTrips(captain,{...baseline,gear,advertisedWater:'Ilwaco'}).length,0);
});

test('captain launch areas, including selected ports, cannot stand in for a named fishing water',()=>{
  const trip={...nearshore,waterway:'Columbia River',launchArea:'Quinault River',species:['Halibut'],
    tripFeatures:{ports:[{state:'WA',name:'Westport Marina'},{state:'WA',name:'Queets River'}]}};
  const row={...listing,captainTrips:[trip]};
  const count=filters=>query.filterDirectoryEntries([row],{...baseline,state:'Washington',...filters}).length;
  for(const water of ['wa-quinault-river','wa-queets-river','wa-olympic-peninsula']){
    assert.equal(count({advertisedWater:water,species:'Halibut'}),0,water);
  }
  for(const term of ['Quinalt River halibut','halibut Quinault River','Queets River Halibut']){
    assert.equal(count({query:term}),0,term);
  }
  assert.deepEqual(Array.from(query.captainTripFacets(row,'Washington').waters),['Columbia River']);
  assert.equal(count({advertisedWater:'wa-columbia-river',species:'Halibut'}),1);
  assert.equal(count({query:'Westport Marina halibut',advertisedWater:'wa-columbia-river'}),1);
  assert.equal(count({advertisedWater:'Westport Marina',species:'Halibut'}),1);
  assert.equal(url.parseDirectoryState('?state=Washington&water=Ilwaco',[listing]).waterway,'Ilwaco');
});

test('downrigger aliases share one display choice while keeping the original URL key',()=>{
  for(const param of ['method','gear']){
    for(const alias of ['downriggers','manual-downriggers','electric-downriggers','manual downrigger','electric downrigger']){
      const state=url.parseDirectoryState('?'+param+'='+encodeURIComponent(alias),[listing]);
      assert.equal(state.gear,param==='gear'?'downriggers':undefined);
      assert.equal(state.method,param==='method'?'Downriggers':'All methods');
      assert.equal(state.unavailableFilter,undefined);
      assert.equal(url.directoryUrl(state),param==='gear'?'/guides?gear=downriggers':'/guides?method=Downriggers');
      assert.equal(query.matchingCaptainTrips(listing,{...baseline,gear:state.gear,method:state.method}).length,1);
    }
  }
  const trip={...estuary,gearIds:['electric-downriggers','downriggers','manual-downriggers']};
  assert.equal(query.matchingCaptainTrips({...listing,captainTrips:[trip]},{...baseline,gear:'downriggers'}).length,1);
  const fishFinder={...nearshore,gearIds:['fishfinders']};
  const twoTrips={...listing,captainTrips:[estuary,fishFinder]};
  const both=url.parseDirectoryState('?method=downriggers&gear=fishfinders',[twoTrips]);
  assert.equal(url.directoryUrl(both),'/guides?method=Downriggers&gear=fishfinders');
  assert.equal(query.matchingCaptainTrips(twoTrips,{...baseline,method:both.method,gear:both.gear}).length,0);
  const oneTrip={...twoTrips,captainTrips:[{...estuary,gearIds:['fishfinders','electric-downriggers']}]};
  assert.equal(query.matchingCaptainTrips(oneTrip,{...baseline,method:both.method,gear:both.gear}).length,1);
});

test('legacy shellfish methods support broad approved activity without exposing method or gear labels',()=>{
  const row={...listing,captainTrips:[
    {...estuary,species:['Sturgeon'],methodIds:['clam-digging'],gearIds:['clam-guns']},
    {...nearshore,species:['Rockfish'],methodIds:['crab-ring-fishing'],gearIds:['crab-rings']},
    {...nearshore,id:'p3',species:['Spot shrimp'],methodIds:['pot-fishing'],gearIds:['shrimp-pots']},
  ]};
  const ids=filters=>Array.from(query.matchingCaptainTrips(row,{...baseline,...filters}),trip=>trip.id);
  assert.deepEqual(Array.from(query.captainTripFacets(row,'All').methods),[]);
  assert.equal(url.parseDirectoryState('?species=Clamming',[row]).species,'Clamming');
  assert.deepEqual(ids({species:'Clamming'}),['p1']);
  assert.deepEqual(ids({query:'Astoria clam digging'}),['p1']);
  assert.deepEqual(ids({species:'Crabbing'}),['p2']);
  assert.deepEqual(ids({species:'Dungeness crab'}),[]);
  assert.deepEqual(ids({species:'Razor clamming'}),[]);
  assert.deepEqual(ids({method:'Pot fishing'}),[]);
});

test('captain pickers show only launch gear and retain raw legacy choices until a displayed choice is changed',()=>{
  let search='',expanded=true,hook=0;
  const jsx=(type,props)=>({type,props});
  const {FishingChoices}=load('components/launch/CaptainFishingChoices.tsx',{
    react:{useState:()=>[hook++===0?search:expanded,()=>{}]},
    'react/jsx-runtime':{jsx,jsxs:jsx},
    '@/lib/captain-fishing/catalog.mjs':catalog,
  });
  function findAll(node,predicate){
    if(Array.isArray(node))return node.flatMap(child=>findAll(child,predicate));
    if(!node||typeof node!=='object')return [];
    return [...(predicate(node)?[node]:[]),...findAll(node.props?.children,predicate)];
  }
  const hidden=['clam-guns','clam-shovels','clam-rakes','crab-pots','shrimp-pots','crab-rings','pot-pullers',
    'manual-pot-pullers','electric-pot-pullers','spinning-tackle','fly-tackle'];
  let gearIds=[...hidden,'fishfinders','manual-downriggers','electric-downriggers'];
  let methodIds=['pot-fishing','crab-ring-fishing','clam-digging','bottom-fishing'];
  function choices(kind) {
    hook=0;
    const ids=kind==='gear'?gearIds:methodIds;
    const view=FishingChoices({kind,ids:Object.freeze(ids),disabled:false,onChange:next=>{
      if(kind==='gear')gearIds=Array.from(next);else methodIds=Array.from(next);
    }});
    return findAll(view,node=>node.type==='label'&&node.props.children[0]?.props?.type==='checkbox');
  }
  const label=row=>row.props.children[1];
  const control=(rows,name)=>rows.find(row=>label(row)===name).props.children[0].props;
  hook=0;
  const gearView=FishingChoices({kind:'gear',ids:gearIds,disabled:false,onChange(){}});
  const modelPicker=findAll(gearView,node=>node.type==='details'&&
    findAll(node,child=>child.type==='summary'&&
      child.props.children.includes('Trolling rod holder models')).length===1)[0];
  assert.equal(modelPicker.props.open,undefined);
  assert.deepEqual(findAll(modelPicker,node=>node.type==='label').map(label),holderLabels);
  const gear=choices('gear');
  assert.deepEqual(gear.map(label),[
    'Forward-facing sonar (LiveScope)','Fish finder','GPS anchor (Spot-Lock)','Marine radar','Thermal camera','Marine autopilot',
    'Downriggers','Electric reels','Trolling rod holders','Offshore outboard bracket',...holderLabels,
  ]);
  assert.equal(control(gear,'Fish finder').checked,true);
  assert.equal(control(gear,'Forward-facing sonar (LiveScope)').checked,false);
  assert.equal(control(gear,'Downriggers').checked,true);
  control(gear,'Forward-facing sonar (LiveScope)').onChange({target:{checked:true}});
  assert.deepEqual(gearIds,[...hidden,'fishfinders','manual-downriggers','electric-downriggers','forward-facing-sonar']);
  control(choices('gear'),'Downriggers').onChange({target:{checked:false}});
  assert.deepEqual(gearIds,[...hidden,'fishfinders','forward-facing-sonar']);
  control(choices('gear'),'Marine radar').onChange({target:{checked:true}});
  control(choices('gear'),'Thermal camera').onChange({target:{checked:true}});
  assert.deepEqual(gearIds,[...hidden,'fishfinders','forward-facing-sonar','marine-radar','thermal-camera']);
  const oldGear=[...gearIds];
  control(choices('gear'),'Folbe Advantage Jr.').onChange({target:{checked:true}});
  assert.deepEqual(gearIds,[...oldGear,'folbe-advantage-jr']);
  assert.equal(control(choices('gear'),'Trolling rod holders').checked,false);
  assert.equal(control(choices('gear'),'Folbe Advantage').checked,false);
  control(choices('gear'),'Folbe Advantage Jr.').onChange({target:{checked:false}});
  assert.deepEqual(gearIds,oldGear);
  const methods=choices('method');
  assert.ok(methods.every(row=>!['Pot fishing','Crab ring fishing','Clam digging'].includes(label(row))));
  control(methods,'Trolling').onChange({target:{checked:true}});
  assert.deepEqual(methodIds,['pot-fishing','crab-ring-fishing','clam-digging','bottom-fishing','trolling']);
  search='clam';
  assert.equal(choices('method').length,0);

  let unavailableIds=[];
  gearIds=['fishfinders','manual-downriggers','electric-downriggers','clam-guns'];
  function equipment(){
    hook=0;
    const view=FishingChoices({kind:'gear',ids:gearIds,disabled:false,onChange:ids=>{gearIds=Array.from(ids);},
      availability:{unavailableIds,onChange:(selected,unavailable)=>{
        gearIds=Array.from(selected);
        unavailableIds=Array.from(unavailable);
      }}});
    return findAll(view,node=>node.type==='label'&&node.props.children[0]?.props?.type==='checkbox');
  }
  const statusControl=(name,negative=false)=>control(equipment().filter(row=>label(row)===name).slice(negative?1:0),name);
  statusControl('Fish finder').onChange({target:{checked:false}});
  assert.deepEqual(unavailableIds,[]);
  statusControl('Thermal camera',true).onChange({target:{checked:true}});
  assert.deepEqual(unavailableIds,['thermal-camera']);
  statusControl('Downriggers',true).onChange({target:{checked:true}});
  assert.deepEqual(gearIds,['clam-guns']);
  assert.deepEqual(unavailableIds,['thermal-camera','downriggers']);
  statusControl('Thermal camera').onChange({target:{checked:true}});
  assert.deepEqual(unavailableIds,['downriggers']);
  assert.deepEqual(gearIds,['clam-guns','thermal-camera']);
  statusControl('Downriggers',true).onChange({target:{checked:false}});
  assert.deepEqual(unavailableIds,[]);
  assert.deepEqual(gearIds,['clam-guns','thermal-camera']);
});

test('public comfort comes from one linked boat and electronics aliases stay scoped to actual technology',()=>{
  assert.deepEqual(catalog.fishingGearGroups.map(({label,options})=>[label,options.map(({id})=>id)]),[
    ['Electronics',['forward-facing-sonar','fishfinders','gps-anchor','marine-radar','thermal-camera','marine-autopilot']],
    ['Fishing gear',['downriggers','electric-fishing-reels','trolling-rod-holders','offshore-outboard-bracket']],
    ['Trolling rod holder models',holderIds],
    ['Boat comfort',['covered-boat','heated-boat','onboard-restroom']],
  ]);
  for(const [alias,id] of [
    ['Garmin LiveScope','forward-facing-sonar'],['Lowrance ActiveTarget 2','forward-facing-sonar'],
    ['Humminbird MEGA Live 2','forward-facing-sonar'],['fishfinder','fishfinders'],
    ['Minn Kota Spot-Lock','gps-anchor'],['Garmin Force Anchor Lock','gps-anchor'],
    ['Lowrance Ghost Anchor Mode','gps-anchor'],['MotorGuide Pinpoint GPS','gps-anchor'],
    ['Raymarine Quantum 2 radar','marine-radar'],['Simrad HALO20 radar','marine-radar'],
    ['FLIR M364C','thermal-camera'],['covered vessel','covered-boat'],['heated vessel','heated-boat'],
  ]){
    assert.equal(catalog.resolveFishingOptionId(alias,'gear'),id);
    assert.equal(catalog.resolveFishingOptionId(alias,'method'),undefined);
  }
  for(const brand of ['Garmin','Lowrance','Humminbird','Minn Kota','MotorGuide','Raymarine','Simrad']){
    assert.equal(catalog.resolveFishingOptionId(brand,'gear'),undefined);
  }
  assert.deepEqual(catalog.selectableTripGearOptions().map(({id})=>id),
    ['forward-facing-sonar','fishfinders','gps-anchor','marine-radar','thermal-camera','marine-autopilot',
     'downriggers','electric-fishing-reels','trolling-rod-holders','offshore-outboard-bracket',...holderIds]);
  assert.deepEqual(catalog.vesselComfortGearIds(null),[]);
  assert.deepEqual(catalog.vesselComfortGearIds({covered:true,heated:false}),['covered-boat']);
  assert.deepEqual(catalog.vesselComfortGearIds({covered:false,heated:true}),['heated-boat']);
  assert.deepEqual(catalog.vesselComfortGearIds({covered:true,heated:true}),['covered-boat','heated-boat']);
  assert.equal(catalog.validFishingSelection([],['marine-radar','thermal-camera']),true);
  assert.equal(catalog.validFishingSelection([],['covered-boat']),false);
  assert.equal(catalog.validFishingSelection([],['heated-boat']),false);
});

test('trolling holders, offshore brackets and autopilots require gear reported on the matching trip',()=>{
  const gear=[
    ['trolling-rod-holders','salmon trolling rod holder'],
    ['offshore-outboard-bracket','offshore motor bracket'],
    ['marine-autopilot','kicker autopilot'],
  ];
  for(const [id,term] of gear){
    assert.equal(catalog.validDraft({methodIds:[],gearIds:[id],revision:0}),true);
    assert.equal(tripFeaturesValidation.validTripFeatures({gearIds:[id]},'angler'),true);
    assert.equal(catalog.resolveFishingOptionId(term,'method'),undefined);
    assert.equal(url.parseDirectoryState('?gear='+encodeURIComponent(term),[listing]).gear,id);
    const trip={...nearshore,waters:['Pacific Ocean'],gearIds:[id]};
    for(const row of [
      {...listing,captainTrips:[trip]},
      {...listing,captainTrips:[],anglerTrips:[trip]},
    ]){
      const matches=filters=>query.filterDirectoryEntries([row],{...baseline,...filters}).length;
      assert.equal(matches({query:term,month:7}),1);
      assert.equal(matches({features:[id],state:'Washington'}),1);
      assert.equal(matches({query:term,month:5}),0);
      assert.equal(matches({features:gear.map(([other])=>other)}),0);
    }
    const untagged={...otherListing,advertisedMethods:['Trolling'],captainTrips:[nearshore]};
    assert.equal(query.filterDirectoryEntries([untagged],{...baseline,query:term}).length,0);
  }
  for(const ambiguous of ['Scotty','Stryker','kicker bracket','rod rack','Garmin','chartplotter']){
    assert.equal(catalog.resolveFishingSearchOptionId(ambiguous,'gear'),undefined);
  }
});

test('rod holder validators retain exact gear and expand to the parent only for matching',()=>{
  const parent='trolling-rod-holders';
  for(const [id,label] of holderModels){
    assert.equal(catalog.validDraft({gearIds:[id],methodIds:[],revision:0}),true);
    assert.equal(tripFeaturesValidation.validTripFeatures({gearIds:[id]},'angler'),true);
    assert.equal(tripFeaturesValidation.validGuideTripFeaturesDraft({unavailableGearIds:[parent]},[id]),false);
    assert.equal(tripFeaturesValidation.validGuideTripFeaturesDraft({unavailableGearIds:[id]},[parent]),true);
    assert.deepEqual(catalog.projectFishingOptionIds([id],'gear'),[id]);
    assert.deepEqual(catalog.matchingFishingGearIds([id]),[id,parent]);
    assert.equal(catalog.resolveFishingOptionId(label,'gear'),id);
    assert.deepEqual(catalog.matchingFishingGearIds([parent]),[parent]);
    for(const sibling of holderIds.filter(other=>other!==id))
      assert.equal(catalog.matchingFishingGearIds([sibling]).includes(id),false);
  }
  assert.equal(catalog.resolveFishingOptionId('Folbe JR Advantage rod holder','gear'),'folbe-advantage-jr');
  assert.equal(catalog.resolveFishingOptionId('Scotty 240 Striker','gear'),'scotty-striker');
  assert.equal(catalog.resolveFishingOptionId('TEMPRESS 72012','gear'),'tempress-fish-on-original');
  for(const text of ['Stryker','Scotty','Fish-On','Folbe','rod holder extension','rod rack'])
    assert.equal(catalog.resolveFishingSearchOptionId(text,'gear'),undefined);
});

test('two approved trips never combine location, state, species, method, gear or month',()=>{
  const ids=overrides=>Array.from(query.filterDirectoryEntries([listing,otherListing],{...baseline,...overrides}),entry=>entry.id);
  const estuarySearch={state:'Oregon',advertisedWater:'Astoria',species:'Sturgeon',method:'Plunking',gear:'downriggers',month:5};
  const nearshoreSearch={state:'Washington',advertisedWater:'Pacific Ocean',species:'Rockfish',method:'Bottom fishing',gear:'electric-fishing-reels',month:7};
  assert.deepEqual(ids(estuarySearch),[listing.id]);
  assert.deepEqual(ids(nearshoreSearch),[listing.id]);
  assert.deepEqual(ids({query:'Astoria lingcod'}),[]);
  assert.deepEqual(ids({query:'Ilwaco rockfish'}),[listing.id]);
  for(const wrong of [
    {state:'Washington'},{advertisedWater:'Pacific Ocean'},{species:'Lingcod'},
    {method:'Bottom fishing'},{gear:'electric-fishing-reels'},{month:7},{query:'Rockfish'},
  ])assert.deepEqual(ids({...estuarySearch,...wrong}),[],JSON.stringify(wrong));
  assert.equal(query.matchingCaptainTrips({...listing,captainTrips:[{...estuary,months:[]}]},{...baseline,month:5}).length,0);
});

test('identity-only directory queries preserve trip filters in bookmarked URLs',()=>{
  const search='?q=Fixture+Captain&state=Washington&water=Ilwaco&species=Rockfish&gear=electric+reels&month=7';
  const state=url.parseDirectoryState(search,[listing,otherListing],[],true);
  assert.equal(state.waterway,'Ilwaco');
  assert.equal(state.species,'Rockfish');
  assert.equal(state.month,7);
  assert.equal(state.gear,'electric-fishing-reels');
  const selected={...baseline,...state,advertisedWater:state.waterway,identityOnly:true};
  assert.equal(query.matchingCaptainTrips(listing,selected).length,1);
  assert.equal(query.matchingCaptainTrips(listing,{...selected,query:'Fixture nearshore bottomfish'}).length,0);
  assert.equal(query.matchingCaptainTrips(listing,{...selected,species:'Sturgeon'}).length,0);
  assert.equal(url.parseDirectoryState(search.replace('&gear=electric+reels',''),[listing],[],true).waterway,'All advertised waters');
});

test('editorial facets stay independent and pending/removed trips are never inferred from them',()=>{
  const editorial={...listing,advertisedSpecies:['Coho Salmon'],advertisedMethods:['Fly fishing'],fishingTags:['Coho Salmon']};
  const matches=filters=>query.filterDirectoryEntries([editorial],{...baseline,...filters}).length;
  assert.equal(matches({species:'Coho Salmon',method:'Fly fishing'}),1);
  assert.equal(matches({species:'Coho Salmon',method:'Plunking'}),0);
  assert.equal(matches({species:'Coho Salmon',gear:'downriggers'}),0);
  assert.equal(query.filterDirectoryEntries([{...editorial,captainTrips:[]}],{...baseline,query:'Ilwaco rockfish'}).length,0);
  assert.equal(query.filterDirectoryEntries([{...editorial,captainTrips:[]}],{...baseline,species:'Coho Salmon'}).length,1);
});

test('existing URL fields and aliases coexist with trip-only filters',()=>{
  const state=url.parseDirectoryState('?state=Washington&water=Ilwaco&species=Rockfish&method=bottomfishing&gear=electric+reels&month=7',[listing]);
  assert.equal(state.waterway,'Ilwaco');
  assert.equal(state.method,'Bottom fishing');
  assert.equal(state.gear,'electric-fishing-reels');
  assert.equal(state.month,7);
  const share=url.directoryUrl(state);
  assert.equal(url.safeDirectoryReturn(share),share);
  assert.equal(url.parseDirectoryState(share.split('?')[1],[listing]).page,1);
  const legacy=url.parseDirectoryState('?method=automatic+pot+puller&page=2',[listing]);
  assert.equal(legacy.method,'All methods');
  assert.equal(legacy.unavailableFilter,true);
  assert.equal(Object.hasOwn(legacy,'month'),false);
  assert.equal(Object.hasOwn(legacy,'gear'),false);
  assert.equal(url.parseDirectoryState('?month=7&month=8',[listing]).month,undefined);
});

function projection(respond) {
  const calls=[];
  const client=load('lib/public-captain-trips.ts',{'./captain-fishing/catalog.mjs':catalog,'./trip-features/model.mjs':tripFeaturesValidation},{
    fetch:async (path,options)=>{
      assert.equal(path,'/api/guide-offerings');
      assert.equal(options.method,'POST');
      assert.equal(options.mode,'same-origin');
      assert.equal(options.credentials,'same-origin');
      assert.equal(options.redirect,'error');
      assert.equal(options.cache,'no-store');
      assert.deepEqual(Object.entries(options.headers),[['Content-Type','application/json']]);
      const body=JSON.parse(options.body);
      calls.push(body);
      return {ok:true,json:async()=>respond(body)};
    },
  });
  return {calls,client,signal:new AbortController().signal};
}

test('published trip hints use current labels and show only that boat’s documented fish care',async()=>{
  const boat={id:'v1',label:'First boat',type:'Jet',covered:true,heated:true,maxAnglers:4,
    fishCare:['Icing','Bleeding','Filleting','Bagging']};
  const otherBoat={...boat,id:'v2',label:'Second boat',fishCare:[]};
  const exactHolder=catalog.fishingGearGroups.find(group=>group.id==='rod-holder-models')?.options[0];
  const holderId=exactHolder?.id??'trolling-rod-holders';
  const trip={...estuary,vesselId:'v1',methodIds:['crab-ring-fishing','pot-fishing','jigging'],
    gearIds:['clam-guns','manual-downriggers','electric-downriggers','fishfinders',holderId],
    tripFeatures:{filleting:{status:'unavailable'},bagging:{status:'extra'}}};
  const {client,signal}=projection(()=>({profile:{...profile,vessels:[boat,otherBoat],offerings:[
    trip,{...nearshore,vesselId:'v2'},{...estuary,id:'p3',vesselId:null}]}}));
  const published=await client.fetchCaptainTripsForProfile(source,signal);
  const deps={...captainFeaturesForm().deps,'react/jsx-runtime':jsxRuntime,'@/lib/public-captain-trips':client};
  const editor=load('components/launch/TripFeaturesEditor.tsx',deps);
  const {default:Cards}=load('components/CaptainTripCards.tsx',{...deps,'./launch/TripFeaturesEditor':editor,
    react:{useEffect:()=>{},useState:initial=>[initial===null?{key:client.captainTripKey(source),profile:published}:initial,()=>{}]}});
  const html=renderToStaticMarkup(createElement(Cards,source));
  const cards=Array.from(html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g),match=>match[1]);
  assert.equal(cards.length,3);
  const [first,second,unassigned]=cards;
  assert.match(first,/<strong>Targets:<\/strong> Sturgeon, Crabbing/);
  assert.match(first,/<strong>Methods:<\/strong> Jigging<\/p>/);
  assert.match(first,/<strong>Electronics:<\/strong> Fish finder<\/p>/);
  assert.ok(first.includes('<strong>Gear:</strong> Downriggers, '+(exactHolder?.label??'Trolling rod holders')+'</p>'));
  assert.match(first,/<strong>Onboard fish care:<\/strong> Bleeding, Icing<\/p>/);
  assert.match(first,/<dt>Filleting<\/dt><dd>Unavailable<\/dd>/);
  assert.match(first,/<dt>Bagging<\/dt><dd>Extra charge<\/dd>/);
  assert.doesNotMatch(html,/Clam guns|Crab ring fishing|Pot fishing|Electric downriggers|Manual downriggers/);
  assert.match(second,/Second boat/);
  assert.doesNotMatch(second+unassigned,/Onboard fish care|Icing|First boat/);
  assert.doesNotMatch(unassigned,/<strong>Boat:/);
  assert.deepEqual(Array.from(client.captainTripMethodLabels(['jigging','pot-fishing','jigging'])),['Jigging']);
  assert.deepEqual(Array.from(client.captainTripGearLabels(['trolling-rod-holders']).gear),['Trolling rod holders']);
});

test('directory uses batched cursor reads with guide isolation and no profile fan-out',async()=>{
  const {calls,client,signal}=projection(request=>request.afterSourceId
    ?{items:[{...profile,...secondSource,publishedVersion:2,offerings:[]}],nextCursor:null}
    :{items:[profile],nextCursor:source.sourceId});
  const rows=await client.fetchCaptainTripsForDirectory(signal);
  assert.deepEqual(calls,[
    {operation:'public_batch',afterSourceId:null,limit:100},
    {operation:'public_batch',afterSourceId:source.sourceId,limit:100},
  ]);
  assert.equal(rows.get(client.captainTripKey(source)).length,2);
  assert.equal(rows.get(client.captainTripKey(secondSource)).length,0);
  assert.equal(rows.has(client.captainTripKey({jurisdiction:'WA',sourceId:source.sourceId})),false);
});

test('profile projection binds exact identity and replaces approved versions including empty',async()=>{
  let publicVersion=profile;
  const {client,signal}=projection(()=>({profile:publicVersion}));
  const first=await client.fetchCaptainTripsForProfile(source,signal);
  assert.equal(first.publishedVersion,1);
  // A pending proposal never participates in the public read contract.
  publicVersion={...profile,pendingProposal:{offerings:[]}};
  assert.equal((await client.fetchCaptainTripsForProfile(source,signal)).offerings.length,2);
  publicVersion={...profile,publishedVersion:2,offerings:[]};
  assert.equal((await client.fetchCaptainTripsForProfile(source,signal)).offerings.length,0);
  publicVersion={...profile,...secondSource};
  await assert.rejects(client.fetchCaptainTripsForProfile(source,signal),/Mismatched/);
  publicVersion=null;
  assert.equal(await client.fetchCaptainTripsForProfile(source,signal),null);
});

test('malformed or ambiguous batch rows cannot erase another guide’s valid projection',async()=>{
  const suffix={jurisdiction:'OR',sourceId:'OG.0001225.F&F'};
  const {calls,client,signal}=projection(request=>!request.afterSourceId
    ?{items:[{...profile,...suffix},{...profile,sourceId:'bad-id'},{...profile,...secondSource,offerings:[{...estuary,months:[13]}]}],nextCursor:suffix.sourceId}
    :{items:[{...profile,...secondSource},{...profile,...secondSource,publishedVersion:2},profile],nextCursor:null});
  const rows=await client.fetchCaptainTripsForDirectory(signal);
  assert.equal(rows.get(client.captainTripKey(suffix)).length,2);
  assert.equal(rows.get(client.captainTripKey(source)).length,2);
  assert.equal(rows.has(client.captainTripKey(secondSource)),false);
  assert.equal(calls[1].afterSourceId,suffix.sourceId);
});

test('moderator parser keeps empty proposals and rejects malformed, duplicate or orphaned trips',()=>{
  const {client}=projection(()=>null);
  assert.equal(client.parseSubmittedTrips({vessels:[],offerings:[estuary,nearshore]}).offerings.length,2);
  assert.equal(client.parseSubmittedTrips({vessels:[],offerings:[]}).offerings.length,0);
  for(const bad of [[estuary,{...nearshore,months:[13]}],[estuary,estuary],[{...estuary,vesselId:'v1'}]]){
    assert.throws(()=>client.parseSubmittedTrips({vessels:[],offerings:bad}),/Invalid trip contents/);
  }
});

test('captain vessel length stays optional and follows only the selected boat',async()=>{
  const vessel={id:'v1',label:'Fixture boat',type:'Ocean charter boat',covered:false,heated:false,maxAnglers:null,fishCare:[]};
  const vessels=[{...vessel,lengthFt:24.5},{...vessel,id:'v2',label:'Neighbor boat',lengthFt:36}];
  const offerings=[{...estuary,vesselId:'v1'},nearshore];
  let payload={vessels,offerings};
  const {client,signal}=projection(()=>({profile:{...profile,...payload}}));
  const approved=await client.fetchCaptainTripsForProfile(source,signal);
  assert.equal(approved.vessels.find(boat=>boat.id===approved.offerings[0].vesselId).lengthFt,24.5);
  assert.equal(approved.offerings[1].vesselId,null);
  for(const invalid of [3.9,200.1,24.55,'24.5',null]){
    assert.throws(()=>client.parseSubmittedTrips({vessels:[{...vessel,lengthFt:invalid}],offerings}),/Invalid trip contents/);
  }
  payload={vessels:[vessel],offerings};
  const legacy=await client.fetchCaptainTripsForProfile(source,signal);
  assert.equal(Object.hasOwn(legacy.vessels[0],'lengthFt'),false);
});

test('OR and WA captain target selectors project albacore, hide retired Flatfish and preserve historic edits',()=>{
 let typed='';
 const jsx=(type,props)=>({type,props});
 const {TripFields,newTrip}=load('components/launch/CaptainTripFields.tsx',{
  react:{useState:()=>[typed,next=>{typed=next}],useId:()=>':guide:',useRef:()=>({current:null}),useEffect:()=>{}},
  'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/directory-query':query,
  '@/lib/guide-offerings/species.json':{default:JSON.parse(readFileSync('lib/guide-offerings/species.json','utf8'))},
  '@/lib/trip-features/catalog.mjs':boatCatalog,'@/lib/captain-fishing/catalog.mjs':catalog,
  './captain-trips.module.css':{default:{}},'./CaptainFishingChoices':{FishingChoices:()=>null},
 });
 function find(node,predicate){
  if(!node?.props)return;
  if(predicate(node))return node;
  for(const child of [node.props.children].flat(Infinity)){const found=find(child,predicate);if(found)return found}
 }
 for(const state of ['OR','WA']){
  const trip={...newTrip('fixture',state),species:['Albacore tuna','Flatfish']};typed='';
  const render=()=>{
   const fields=TripFields({trip,boats:[],onChange:patch=>Object.assign(trip,patch)});
   const picker=find(fields,node=>node.props.selected===trip.species);return picker.type(picker.props);
  };
  const label=(tree,name)=>find(tree,node=>node.type==='label'&&node.props.children[1]===name);
  assert.equal(label(render(),'Flatfish'),undefined);assert.equal(label(render(),'Albacore tuna'),undefined);
  typed='albacore';assert.equal(label(render(),'Tuna').props.children[0].props.checked,true);
  typed='black cod';
  const other=find(render(),node=>node.type==='details');
  assert.equal(other.props.children[0].props.children[0],'Other species');
  label(other,'Sablefish (black cod)').props.children[0].props.onChange({target:{checked:true}});
  assert.deepEqual([...trip.species],['Albacore tuna','Flatfish','Sablefish (black cod)']);
  typed='';label(render(),'Tuna').props.children[0].props.onChange({target:{checked:false}});
  find(render(),node=>node.type==='button'&&node.props.children.includes('Flatfish')).props.onClick();
  label(render(),'Tuna').props.children[0].props.onChange({target:{checked:true}});
  assert.deepEqual([...trip.species],['Sablefish (black cod)','Tuna']);
 }
});

test('captain length control sends numeric feet and can clear a saved value',()=>{
  const jsx=(type,props)=>({type,props});
  const {BoatFields,TripFields,TripPreview}=load('components/launch/CaptainTripFields.tsx',{
    react:{useId:()=>':boat:',useRef:()=>({current:null}),useEffect:()=>{}},
    'react/jsx-runtime':{jsx,jsxs:jsx},
    '@/lib/guide-offerings/species.json':{default:JSON.parse(readFileSync('lib/guide-offerings/species.json','utf8'))},
    '@/lib/trip-features/catalog.mjs':boatCatalog,
    '@/lib/captain-fishing/catalog.mjs':catalog,
    './CaptainFishingChoices':{FishingChoices:()=>null},
    './TripFeaturesEditor':{TripFeaturesEditor:()=>null,TripFeaturesSummary:()=>null},
    '@/lib/public-captain-trips':projection(()=>null).client,
    './captain-trips.module.css':{default:{}},
  });
  const findLengthInput=node=>Array.isArray(node)?node.map(findLengthInput).find(Boolean):
    node?.props?.['aria-describedby']===':boat:-length-help'?node:node?.props?findLengthInput(node.props.children):undefined;
  const patches=[];
  const boat={id:'v1',label:'Fixture boat',type:'Ocean charter boat',covered:false,heated:false,
    maxAnglers:null,fishCare:[],lengthFt:24.5};
  const length=findLengthInput(BoatFields({boat,used:true,onChange:patch=>patches.push(patch),onRemove:()=>{}})).props;
  assert.equal(length.value,24.5);
  assert.equal(length.inputMode,'decimal');
  length.onChange({target:{value:'25.1',valueAsNumber:25.1}});
  length.onChange({target:{value:'',valueAsNumber:NaN}});
  assert.equal(patches[0].lengthFt,25.1);
  assert.equal(patches[1].lengthFt,null);
  assert.match(JSON.stringify(TripPreview({trip:estuary,boat})),/24\.5 ft/);
  assert.doesNotMatch(JSON.stringify(TripPreview({trip:nearshore})),/24\.5 ft/);
  const display=JSON.stringify(TripPreview({trip:{...estuary,gearIds:['marine-radar','electric-fishing-reels']}}));
  assert.match(display,/Electronics:.*Marine radar/);
  assert.match(display,/Gear:.*Electric reels/);
  const off={...estuary,vesselId:'v1',tripFeatures:{unavailableGearIds:['thermal-camera'],beginnerFriendly:false}};
  assert.match(JSON.stringify(TripPreview({trip:off,boat})),/No longer aboard:.*Thermal camera/);
  const locate=(node,predicate)=>Array.isArray(node)?node.map(child=>locate(child,predicate)).find(Boolean):
    node?.props?(predicate(node)?node:locate(node.props.children,predicate)):undefined;
  const edits=[];
  const tripFields=TripFields({trip:off,boats:[boat],tripFeaturesEnabled:true,onChange:patch=>edits.push(patch),onDone:()=>{}});
  const picker=locate(tripFields,node=>node.props.kind==='gear');
  picker.props.availability.onChange(['thermal-camera'],[]);
  assert.deepEqual(JSON.parse(JSON.stringify(edits[0])),{gearIds:['thermal-camera'],
    tripFeatures:{unavailableGearIds:[],beginnerFriendly:false}});
  const vessel=locate(tripFields,node=>node.props.id===':boat:-boat');
  vessel.props.onChange({target:{value:''}});
  assert.deepEqual(JSON.parse(JSON.stringify(edits[1])),{vesselId:null,
    tripFeatures:{unavailableGearIds:[],beginnerFriendly:false}});
});

test('captain features survive approved and submitted reads while legacy fields stay exact',async()=>{
  const tripFeatures={boat:{brand:'Synthetic Boat',model:'One'},rods:[{brand:'Synthetic Rod'}],
    ports:[{state:'OR',name:'Synthetic Port'},{state:'WA',name:'Synthetic Port'}],
    filleting:{status:'included'},bagging:{status:'extra',fee:{cents:500,basis:'per_fish'}},
    price:{cents:0,basis:'per_boat'}};
  const offerings=[{...estuary,tripFeatures},nearshore];
  const {client,signal}=projection(()=>({profile:{...profile,offerings,pendingProposal:{offerings:[]}}}));
  const approved=await client.fetchCaptainTripsForProfile(source,signal);
  const submitted=client.parseSubmittedTrips({vessels:[],offerings});
  for(const payload of [approved,submitted]){
    assert.deepEqual(JSON.parse(JSON.stringify(payload.offerings)),offerings);
    assert.equal(Object.hasOwn(payload.offerings[1],'tripFeatures'),false);
  }
  const cleared=client.parseSubmittedTrips({vessels:[],offerings:[{...estuary,tripFeatures:null}]});
  assert.equal(cleared.offerings[0].tripFeatures,null);
  for(const invalid of [{...tripFeatures,electronicsIds:[]},{...tripFeatures,limitReached:'yes'},{...tripFeatures,ports:[{state:'BC',name:'Synthetic Port'}]}]){
    assert.throws(()=>client.parseSubmittedTrips({vessels:[],offerings:[{...estuary,tripFeatures:invalid}]}),/Invalid trip contents/);
  }
});

test('owner draft sends existing features unchanged on an unrelated edit and can explicitly clear them',async()=>{
  const tripFeatures={price:{cents:0,basis:'per_person'},bagging:{status:'unsure'}};
  const boat={id:'v1',label:'Fixture boat',type:'Ocean charter boat',covered:false,heated:false,
    maxAnglers:null,fishCare:[],lengthFt:24.5};
  const draft={revision:1,vessels:[boat],offerings:[{...estuary,tripFeatures},nearshore]};
  const requests=[];
  const {createCaptainTripsClient}=load('components/launch/captain-trips-client.ts',{
    '@/lib/trip-features/model.mjs':tripFeaturesValidation,
  },{fetch:async(path,options)=>{
    assert.equal(path,'/api/guide-offerings');
    assert.equal(options.headers.authorization,'Bearer owner-token');
    const request=JSON.parse(options.body);
    requests.push(request);
    const saved=request.operation==='owner_get'?draft:{...request.draft,
      vessels:request.draft.vessels.map(({lengthFt,...boat})=>lengthFt==null?boat:{...boat,lengthFt}),
      revision:request.expectedRevision+1};
    return {ok:true,json:async()=>({draft:saved,proposal:null,publishedVersion:1})};
  }});
  const api=createCaptainTripsClient(source.sourceId,async()=>'owner-token');
  const current=await api.load();
  const edited=await api.save(current.draft.revision,{vessels:current.draft.vessels,offerings:[
    {...current.draft.offerings[0],title:'Changed trip name'},current.draft.offerings[1],
  ]});
  const cleared=await api.save(edited.draft.revision,{vessels:[{...edited.draft.vessels[0],lengthFt:null}],offerings:[
    {...edited.draft.offerings[0],tripFeatures:null},edited.draft.offerings[1],
  ]});
  assert.deepEqual(requests.map(item=>item.sourceId),[source.sourceId,source.sourceId,source.sourceId]);
  assert.deepEqual(requests[1].draft.offerings[0].tripFeatures,tripFeatures);
  assert.equal(requests[1].draft.vessels[0].lengthFt,24.5);
  assert.equal(requests[2].draft.vessels[0].lengthFt,null);
  assert.equal(Object.hasOwn(cleared.draft.vessels[0],'lengthFt'),false);
  assert.equal(requests[2].draft.offerings[0].tripFeatures,null);
  assert.equal(Object.hasOwn(requests[2].draft.offerings[1],'tripFeatures'),false);
});

test('mixed fisheries match only supported broad targets and methods',async()=>{
  const mixed={...nearshore,title:'Nearshore trip',species:[],gearIds:[]};
  const crabbing={...nearshore,title:'Mixed crabbing',species:['Crabbing'],methodIds:[],gearIds:[]};
  const dungeness={...crabbing,species:['Dungeness crab']};
  const {client,signal}=projection(()=>({profile:{...profile,offerings:[mixed]}}));
  const approved=await client.fetchCaptainTripsForProfile(source,signal);
  assert.equal(approved.offerings[0].species.length,0);
  assert.throws(()=>client.parseSubmittedTrips({vessels:[],offerings:[{...mixed,methodIds:['jigging']}]}),/Invalid trip contents/);
  assert.equal(query.canonicalFisheryLabel('mixed groundfish'),'mixed groundfish');
  for(const [trip,filters,wanted] of [
    [mixed,{method:'Bottom fishing'},1],[mixed,{query:'mixed groundfish'},1],
    [mixed,{query:'mixed bottomfish Ilwaco'},1],
    [mixed,{species:'Rockfish'},0],[mixed,{query:'Lingcod'},0],
    [{...mixed,species:['Rockfish'],methodIds:['jigging']},{query:'mixed groundfish'},0],
    [{...mixed,species:['Bottom fishing'],methodIds:[]},{method:'Bottom fishing'},0],
    [crabbing,{species:'Crabbing'},1],[crabbing,{query:'crab'},1],
    [crabbing,{species:'Dungeness crab'},0],[crabbing,{method:'Crab ring fishing'},0],
    [crabbing,{method:'Pot fishing'},0],[crabbing,{gear:'crab-pots'},0],
    [crabbing,{query:'Ilwaco Dungeness crabbing'},0],[dungeness,{query:'Ilwaco Dungeness crabbing'},1],
    [dungeness,{query:'crab'},1],[dungeness,{species:'Crabbing'},1],[dungeness,{species:'Dungeness crab'},1],
    [dungeness,{method:'Crab ring fishing'},0],[dungeness,{method:'Pot fishing'},0],[dungeness,{gear:'crab-pots'},0],
  ])assert.equal(query.matchingCaptainTrips({...listing,captainTrips:[trip]},{...baseline,...filters}).length,wanted,JSON.stringify(filters));
  const dungenessOnly={...listing,captainTrips:[dungeness]};
  assert.deepEqual(Array.from(query.captainTripFacets(dungenessOnly,'All').species),['Dungeness crab']);
  assert.equal(url.parseDirectoryState('?species=Crabbing',[dungenessOnly]).species,'Crabbing');
  assert.equal(url.parseDirectoryState('?species=Dungeness+crab',[dungenessOnly]).species,'Dungeness crab');
});

test('the Oregon batch ignores Washington sources while Oregon guides can list Washington trips',async()=>{
  const unexpected={...profile,jurisdiction:'WA',sourceId:'wa-144'};
  const {client,signal}=projection(request=>request.operation==='public_batch'
    ?{items:[unexpected,profile],nextCursor:null}
    :{profile:request.jurisdiction==='WA'?null:profile});
  const rows=await client.fetchCaptainTripsForDirectory(signal);
  assert.equal(rows.has(client.captainTripKey(unexpected)),false);
  assert.ok(rows.get(client.captainTripKey(source)).some(trip=>trip.jurisdiction==='WA'));
  assert.equal(await client.fetchCaptainTripsForProfile(unexpected,signal),null);
  const wrong=projection(()=>({profile:unexpected}));
  await assert.rejects(wrong.client.fetchCaptainTripsForProfile(source,wrong.signal),/Mismatched public trip profile/);
});

test('an advertised Washington batch joins only exact source profiles to the existing directory result',async()=>{
  const wa={...profile,jurisdiction:'WA',sourceId:'wa-144',offerings:[nearshore]};
  const otherWA={...wa,sourceId:'wa-145',offerings:[]};
  const {calls,client,signal}=projection(request=>{
    if(request.operation==='public_batch')return {items:[profile],nextCursor:null,waBatchAvailable:true};
    if(request.operation==='public_profile')return {profile:wa};
    return request.afterSourceId
      ?{items:[otherWA],nextCursor:null}:{items:[wa,profile],nextCursor:wa.sourceId};
  });
  const rows=await client.fetchCaptainTripsForDirectory(signal);
  assert.deepEqual(Array.from(rows.keys()),['OR:'+source.sourceId,'WA:'+wa.sourceId,'WA:'+otherWA.sourceId]);
  assert.equal(rows.get('WA:'+wa.sourceId)[0].title,nearshore.title);
  assert.equal((await client.fetchCaptainTripsForProfile({jurisdiction:'WA',sourceId:wa.sourceId},signal)).sourceId,wa.sourceId);
  assert.deepEqual(calls.slice(0,3),[
    {operation:'public_batch',afterSourceId:null,limit:100},
    {operation:'public_wa_batch',afterSourceId:null,limit:100},
    {operation:'public_wa_batch',afterSourceId:wa.sourceId,limit:100},
  ]);
});

test('published angler trips contribute and withdraw independently of the captain and registry',()=>{
  const bob={...listing,id:'fixture-bob',name:'Bob Sample',states:['Washington'],captainTrips:[]};
  const single={jurisdiction:'WA',species:['Halibut'],waters:['Queets River'],months:[6],methodIds:['jigging'],gearIds:[]};
  const ids=(entry,filter)=>Array.from(query.filterDirectoryEntries([entry],{...baseline,...filter}),g=>g.id);
  assert.deepEqual(ids(bob,{species:'Halibut'}),[]);
  const published={...bob,anglerTrips:[single]};
  assert.deepEqual(ids(published,{state:'Washington',species:'Halibut'}),[bob.id]);
  assert.deepEqual(ids(published,{query:'Bob halibut'}),[bob.id]);
  assert.deepEqual(ids(published,{query:'OP',species:'Halibut'}),[bob.id]);
  assert.deepEqual(ids(published,{state:'Oregon',species:'Halibut'}),[]);
  const edited={...published,anglerTrips:[{...single,species:['Striped bass']}]};
  assert.deepEqual(ids(edited,{species:'Halibut'}),[]);
  assert.deepEqual(ids(edited,{query:'stripers'}),[bob.id]);
  assert.deepEqual(ids(edited,{query:'Queets stripers'}),[bob.id]);
  assert.deepEqual(ids({...edited,anglerTrips:[]},{query:'stripers'}),[]);
  assert.deepEqual(ids({...edited,anglerTrips:[],advertisedSpecies:['Striped bass']},{query:'striper'}),[bob.id]);
  assert.deepEqual(published.states,['Washington']);
});

test('captain evidence matches one approved trip and keeps angler and listing facts separate',()=>{
 const river={jurisdiction:'WA',waters:['wa-kalama-river'],ports:[],species:['Steelhead'],
  methodIds:['trolling'],gearIds:['forward-facing-sonar'],months:[3]};
 const offshore={jurisdiction:'WA',waters:[],ports:[{state:'WA',name:'Westport Marina'}],
  species:['Halibut'],methodIds:['jigging'],gearIds:[],months:[8]};
 const reported={...offshore,species:['Lingcod'],gearIds:['fishfinders']};
 const oregon={...river,jurisdiction:'OR',waters:[],species:['Walleye']};
 const row={...listing,advertisedSpecies:['Tuna'],captainTrips:[],captainEvidence:[river,offshore,oregon],
  anglerTrips:[reported]};
 const filters={...baseline,state:'Washington',advertisedWater:'wa-kalama-river',species:'Steelhead',
  gear:'forward-facing-sonar',method:'Trolling',month:3};
 const count=f=>query.filterDirectoryEntries([row],{...baseline,state:'Washington',...f}).length;

 assert.deepEqual(Array.from(query.matchingCaptainEvidence(row,filters)),[river]);
 assert.equal(query.matchingAnglerTrips(row,filters).length,0);
 assert.equal(count(filters),1);
 assert.equal(count({query:'Westport Marina halibut'}),1);
 assert.equal(count({advertisedWater:'Westport Marina',species:'Steelhead'}),0);
 assert.equal(count({species:'Halibut',gear:'fishfinders'}),0);
 assert.equal(count({species:'Lingcod',gear:'forward-facing-sonar'}),0);
 assert.equal(count({species:'Halibut',month:3}),0);
 assert.equal(count({species:'Walleye'}),0);
 assert.equal(count({species:'Tuna'}),0);
 assert.equal(count({...filters,identityOnly:true,query:listing.name}),1);
 assert.equal(count({query:'fixture nearshore bottomfish'}),0);
 const facets=query.captainEvidenceFacets(row,'Washington');
 assert.deepEqual(Array.from(facets.species),['Steelhead','Halibut']);
 assert.deepEqual(Array.from(facets.waters),['wa-kalama-river']);
 assert.deepEqual(Array.from(facets.ports),['Westport Marina']);
 assert.deepEqual(query.captainTripFacets(row,'Washington'),facets);
 assert.deepEqual(Array.from(query.anglerTripFacets(row,'Washington').species),['Lingcod']);
 assert.equal(query.directoryEntryInState(row,'Washington'),false);
 assert.equal(query.directoryEntryInState(row,'Washington',true),true);
 assert.deepEqual(row.states,['Oregon']);
 const bookmark=url.parseDirectoryState('?state=Washington&water=Westport+Marina&species=Halibut&month=8',[row],[],false,true);
 assert.equal(bookmark.waterway,'Westport Marina');
 assert.equal(bookmark.species,'Halibut');
 assert.equal(bookmark.month,8);
});

test('an empty captain projection hides stale offerings while omission preserves legacy search',()=>{
 const legacy={...listing,captainTrips:[nearshore]};
 const cleared={...legacy,captainEvidence:[]};
 const filters={...baseline,state:'Washington',advertisedWater:'Ilwaco',species:'Lingcod'};
 assert.equal(query.filterDirectoryEntries([legacy],filters).length,1);
 assert.equal(query.filterDirectoryEntries([cleared],filters).length,0);
 assert.equal(query.matchingCaptainTrips(cleared,filters).length,0);
 assert.equal(query.captainTripFacets(cleared,'Washington').ports.length,0);
 assert.equal(query.directoryEntryInState(cleared,'Washington',true),false);
});

test('separate reported trips cannot manufacture a combined match on water, method, gear or month',()=>{
 const entry={...listing,captainTrips:[],anglerTrips:[
   {jurisdiction:'WA',species:['Steelhead'],waters:['Kalama River'],methodIds:['trolling'],gearIds:[],months:[3]},
   {jurisdiction:'WA',species:['Walleye'],waters:['Lake Roosevelt'],methodIds:[],gearIds:['downriggers'],months:[7]},
 ]};
 const count=f=>query.filterDirectoryEntries([entry],{...baseline,...f}).length;
 assert.equal(count({advertisedWater:'Kalama',species:'Steelhead',month:3}),1);
 assert.equal(count({advertisedWater:'Kalama',species:'Walleye'}),0);
 assert.equal(count({query:'Steelhead',gear:'downriggers'}),0);
 assert.equal(count({method:'Trolling',month:7}),0);
 assert.equal(count({query:'OP',species:'Steelhead'}),0);
 assert.equal(count({state:'Oregon',query:'Kalama River'}),0);
});

test('a regional location includes explicitly linked waters without equating nearby rivers',()=>{
 assert.equal(query.matchesDirectoryWater('Queets River','OP','WA'),true);
 assert.equal(query.matchesDirectoryWater('Quinalt River','Quinault River','WA'),true);
 assert.equal(query.matchesDirectoryWater('Quinault River','Queets River','WA'),false);
 assert.equal(query.matchesDirectoryWater('Queets River (Quinault Reservation)','Queets River','WA'),true);
 assert.equal(query.matchesDirectoryWater('Queets River','Queets River (Quinault Reservation)','WA'),false);
});

test('a species in the operating name does not support an unrelated trip method',()=>{
 const entry={...listing,name:'Halibut Bob',captainTrips:[],anglerTrips:[
  {jurisdiction:'WA',species:['Steelhead'],waters:['Kalama River'],methodIds:['jigging'],gearIds:[],months:[]},
 ]};
 assert.equal(query.filterDirectoryEntries([entry],{...baseline,method:'Jigging',query:'halibut'}).length,0);
});

test('ambiguous Quinault spelling searches return all qualifying trips and do not assign a specific water',()=>{
 const anglerTrips=[{jurisdiction:'WA',species:['Steelhead'],waters:['Quinault River'],methodIds:[],gearIds:[],months:[]}];
 const entry={...listing,captainTrips:[],anglerTrips};
 for(const state of ['All','Washington']){
  for(const queryText of ['Quinault','Quinalt','Quinalt River','Quinalt steelhead']){
   assert.equal(query.filterDirectoryEntries([entry],{...baseline,state,query:queryText}).length,1,queryText);
  }
  assert.equal(query.filterDirectoryEntries([entry],{...baseline,state,query:'Quinalt Lake'}).length,0);
 }
 assert.deepEqual(entry.anglerTrips[0].waters,['Quinault River']);
});

test('discovery URLs accept exact catalog selections and a real zero without treating an area as a named water',()=>{
 const river=waterCatalog.resolveFishingPlace('Quinault River','WA');
 const region=waterCatalog.resolveFishingPlace('Olympic Peninsula','WA');
 assert.ok(river&&region);
 const report={...listing,states:['Washington'],captainTrips:[],anglerTrips:[
  {jurisdiction:'WA',species:['Halibut'],waters:[region.id],methodIds:[],gearIds:[],months:[]}
 ]};
 const params=place=>'?state=Washington&water='+place.id+'&species=Halibut';
 assert.equal(url.parseDirectoryState(params(river),[report],[],false,true).waterway,river.id);
 assert.equal(url.parseDirectoryState(params(river),[],[],false,true).waterway,river.id);
 assert.equal(url.parseDirectoryState(params(river),[report],[],true,true).waterway,'All advertised waters');
 assert.equal(url.parseDirectoryState(params(river).replace('Washington','Oregon'),[report],[],false,true).waterway,'All advertised waters');
 const found=place=>query.filterDirectoryEntries([report],{...baseline,state:'Washington',species:'Halibut',advertisedWater:place.id});
 assert.equal(found(river).length,0);
 assert.equal(found(region).length,1);
});

test('explicit Washington areas match exact selections and contain only catalog-linked waters',()=>{
 const report=(id,place)=>({...listing,id,states:['Washington'],captainTrips:[],anglerTrips:[
  {jurisdiction:'WA',species:['Halibut'],waters:[place],methodIds:[],gearIds:[],months:[]},
 ]});
 const reservation='wa-quinault-reservation';
 const peninsula='wa-olympic-peninsula';
 const child=waterCatalog.resolveFishingPlace('Cook Creek (Quinault Reservation)','WA').id;
 const unrelated=waterCatalog.resolveFishingPlace('Kalama River','WA').id;
 const reports=[report('reservation',reservation),report('peninsula',peninsula),
  report('linked creek',child),report('unrelated',unrelated)];
 const find=id=>Array.from(query.filterDirectoryEntries(reports,{
  ...baseline,state:'Washington',species:'Halibut',advertisedWater:id,
 }),entry=>entry.id).sort();
 assert.deepEqual(find(reservation),['linked creek','reservation']);
 assert.ok(find(peninsula).includes('linked creek'));
 assert.ok(find(peninsula).includes('peninsula'));
 assert.equal(find(peninsula).includes('unrelated'),false);
 assert.deepEqual(find(child),['linked creek']);
 assert.deepEqual(find(unrelated),['unrelated']);
});
test('an angler can add or remove forward-facing sonar without changing guide data',()=>{
 const trip={jurisdiction:'WA',species:['Halibut'],waters:['Queets River'],methodIds:[],gearIds:['forward-facing-sonar'],months:[]};
 const entry={...listing,captainTrips:[],advertisedMethods:['Fish finder'],anglerTrips:[trip]};
 const matches=(row,filters)=>query.filterDirectoryEntries([row],{...baseline,state:'Washington',...filters}).length;
 for(const alias of ['LiveScope','MEGA Live','ActiveTarget']){
   assert.equal(matches(entry,{query:alias,species:'Halibut'}),1);
   assert.equal(matches({...entry,anglerTrips:[]},{query:alias,species:'Halibut'}),0);
 }
 assert.equal(matches(entry,{query:'fish finder',species:'Halibut'}),0);
 const historical={...entry,anglerTrips:[{...trip,gearIds:['manual-downriggers','electric-downriggers','clam-guns']}]};
 assert.equal(matches(historical,{gear:'downriggers'}),1);
 assert.equal(matches(historical,{gear:'clam-guns'}),0);
 assert.equal(matches(historical,{unavailableFilter:true}),0);
});


test('a failed Washington offering page preserves the complete Oregon offering index',async()=>{
  const wa={...profile,jurisdiction:'WA',sourceId:'wa-144',offerings:[nearshore]};
  const {client,signal}=projection(request=>{
    if(request.operation==='public_batch')return {items:[profile],nextCursor:null,waBatchAvailable:true};
    return request.afterSourceId===null?{items:[wa],nextCursor:wa.sourceId}:{items:null};
  });
  let unavailable=0;
  const rows=await client.fetchCaptainTripsForDirectory(signal,()=>unavailable++);
  assert.equal(unavailable,1);
  assert.deepEqual(Array.from(rows.keys()),['OR:'+source.sourceId]);
});

test('broad shrimp and crabbing targets and dory trips work for both contributors',()=>{
 const trip={...nearshore,species:['Shrimping','Dungeness crab'],waters:['Westport'],methodIds:['dory-fishing'],gearIds:[]};
 for(const entry of [{...listing,captainTrips:[trip]},{...listing,captainTrips:[],anglerTrips:[trip]}]){
  const matches=filters=>query.filterDirectoryEntries([entry],{...baseline,...filters}).length;
  assert.equal(matches({species:'Shrimping',method:'Dory fishing'}),1);
  assert.equal(matches({query:'dories'}),1);
  assert.equal(matches({method:'Crabbing'}),1);
  assert.equal(matches({species:'Spot shrimp'}),0);
  assert.equal(matches({gear:'crab-pots'}),0);
 }
});


function captainFeaturesForm(){
  const jsx=(type,props)=>({type,props});
  const deps={react:{useId:()=>':gear:',useRef:()=>({current:null}),useEffect:()=>{},useState:initial=>[initial,()=>{}]},
    'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/captain-fishing/catalog.mjs':catalog,
    '@/lib/trip-features/catalog.mjs':boatCatalog,'@/lib/trip-features/marine-electronics.mjs':marineElectronics,
    '@/lib/trip-features/model.mjs':tripFeaturesValidation,'./TripFeaturesEditor.module.css':{default:{}},
    './captain-trips.module.css':{default:{}},'./CaptainFishingChoices':{FishingChoices:()=>null},
    '@/lib/guide-offerings/species.json':{default:[]},'@/lib/public-captain-trips':projection(()=>null).client};
  const editor=load('components/launch/TripFeaturesEditor.tsx',deps);
  const {TripFields,TripPreview,withoutDraftClearMarkers}=load('components/launch/CaptainTripFields.tsx',{...deps,'./TripFeaturesEditor':editor});
  const find=(node,test)=>Array.isArray(node)?node.map(child=>find(child,test)).find(Boolean):
    node?.props?(test(node)?node:find(node.props.children,test)):undefined;
  return {deps,editor,TripFields,TripPreview,withoutDraftClearMarkers,find};
}

test('removing the final exact model in the captain form sends a draft-only clear, preserving booking details and a first-timer No',async()=>{
  const {deps,editor,TripFields,TripPreview,find}=captainFeaturesForm();
  const initial={...estuary,tripFeatures:{electronicsIds:['garmin-livescope-plus'],beginnerFriendly:false,price:{cents:5000,basis:'per_boat'}}};
  let trip=initial;
  const fields=()=>TripFields({trip,boats:[],tripFeaturesEnabled:true,onChange:patch=>{trip={...trip,...patch}},onDone:()=>{}});
  const render=()=>find(fields(),node=>node.type===editor.TripFeaturesEditor);
  const removeProduct=props=>{
    const picker=find(editor.TripFeaturesEditor(props),node=>node.type?.name==='ElectronicsProducts');
    const selected=find(picker.type(picker.props),node=>node.type?.name==='SelectionList');
    find(selected.type(selected.props),node=>node.type==='button'&&node.props['aria-label'].startsWith('Remove Garmin')).props.onClick();
  };
  removeProduct(render().props);
  const kept={beginnerFriendly:false,price:{cents:5000,basis:'per_boat'}};
  assert.deepEqual(JSON.parse(JSON.stringify(trip.tripFeatures)),{...kept,electronicsIds:[]});
  const preview=find(TripPreview({trip}),node=>node.type===editor.TripFeaturesSummary);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.props.value)),kept);

  const requests=[];
  let normalized=true;
  const {createCaptainTripsClient}=load('components/launch/captain-trips-client.ts',deps,{fetch:async(_path,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    return {ok:true,json:async()=>({publishedVersion:1,proposal:null,draft:{revision:request.expectedRevision+1,
      vessels:[],offerings:[{...trip,tripFeatures:normalized?kept:trip.tripFeatures}]}})};
  }});
  const api=createCaptainTripsClient(source.sourceId,async()=>'owner-token');
  const saved=await api.save(3,{vessels:[],offerings:[trip,nearshore]});
  assert.deepEqual(requests[0].draft.offerings[0].tripFeatures,{...kept,electronicsIds:[]});
  assert.equal(Object.hasOwn(requests[0].draft.offerings[1],'tripFeatures'),false);
  assert.deepEqual(saved.draft.offerings[0].tripFeatures,kept);
  normalized=false;
  await assert.rejects(api.save(3,{vessels:[],offerings:[trip]}),/service_unavailable/);
  const published=projection(()=>({profile:{...profile,offerings:[trip]}}));
  await assert.rejects(published.client.fetchCaptainTripsForProfile(source,published.signal),/Invalid trip contents/);

  // An older booking-only document stays sparse across edits and explicit whole-document clearing.
  trip={...estuary,tripFeatures:kept};
  render().props.onChange({beginnerFriendly:false});
  assert.deepEqual(trip.tripFeatures,{beginnerFriendly:false});
  render().props.onChange({});
  assert.equal(trip.tripFeatures,null);
  trip={...estuary,tripFeatures:{electronicsIds:['garmin-livescope-plus','simrad-halo24']}};
  removeProduct(render().props);
  assert.deepEqual(JSON.parse(JSON.stringify(trip.tripFeatures)),{electronicsIds:['simrad-halo24']});
  trip={...estuary,tripFeatures:{electronicsIds:['garmin-livescope-plus']}};
  removeProduct(render().props);
  assert.deepEqual(JSON.parse(JSON.stringify(trip.tripFeatures)),{electronicsIds:[]});
  let observation;
  removeProduct({role:'angler',allowObservedFishing:true,value:initial.tripFeatures,onChange:value=>{observation=value}});
  assert.deepEqual(JSON.parse(JSON.stringify(observation)),kept);
});


test('captain Yes and No persist and an explicit Skip clears them only on owner_save',async()=>{
  const {deps,editor,TripFields,TripPreview,withoutDraftClearMarkers,find}=captainFeaturesForm();
  const booking={price:{cents:4500,basis:'per_boat'}};
  let trip={...estuary,tripFeatures:booking};
  const inner=()=>find(TripFields({trip,boats:[],tripFeaturesEnabled:true,onChange:patch=>{trip={...trip,...patch}},onDone:()=>{}}),
    node=>node.type===editor.TripFeaturesEditor);
  const select=props=>find(editor.TripFeaturesEditor(props),node=>node.type==='select'&&node.props.id.endsWith('-first-timers'));
  const pick=answer=>select(inner().props).props.onChange({target:{value:answer}});
  const requests=[];
  let stored={...booking,beginnerFriendly:false},echoMarker=false;
  const {createCaptainTripsClient}=load('components/launch/captain-trips-client.ts',deps,{fetch:async(_path,options)=>{
    const request=JSON.parse(options.body),features=request.draft.offerings[0].tripFeatures;
    requests.push(features);
    if(Object.hasOwn(features,'beginnerFriendly')){
      if(features.beginnerFriendly===null&&!echoMarker)delete stored.beginnerFriendly;
      else stored.beginnerFriendly=features.beginnerFriendly;
    }
    return {ok:true,json:async()=>({publishedVersion:1,proposal:null,draft:{revision:request.expectedRevision+1,
      vessels:[],offerings:[{...trip,tripFeatures:{...stored}}]}})};
  }});
  const api=createCaptainTripsClient(source.sourceId,async()=>'owner-token');
  const save=()=>api.save(requests.length,{vessels:[],offerings:[trip]});
  pick('');
  assert.deepEqual(trip.tripFeatures,booking);
  assert.equal((await save()).draft.offerings[0].tripFeatures.beginnerFriendly,false);
  assert.equal(Object.hasOwn(requests[0],'beginnerFriendly'),false);

  for(const answer of ['true','false']){
    pick(answer);
    assert.equal(select(inner().props).props.value,answer);
    assert.equal((await save()).draft.offerings[0].tripFeatures.beginnerFriendly,answer==='true');
    pick('');
    assert.equal(select(inner().props).props.value,'');
    assert.deepEqual(JSON.parse(JSON.stringify(trip.tripFeatures)),{...booking,beginnerFriendly:null});
    const preview=find(TripPreview({trip}),node=>node.type===editor.TripFeaturesSummary);
    assert.deepEqual(JSON.parse(JSON.stringify(preview.props.value)),booking);
    assert.deepEqual(JSON.parse(JSON.stringify(withoutDraftClearMarkers(trip.tripFeatures))),booking);
    const saved=await save();
    assert.equal(requests.at(-1).beginnerFriendly,null);
    assert.equal(Object.hasOwn(saved.draft.offerings[0].tripFeatures,'beginnerFriendly'),false);
    trip=saved.draft.offerings[0];
  }

  pick('false');pick('');echoMarker=true;
  await assert.rejects(save(),/service_unavailable/);
  const publicRead=projection(()=>({profile:{...profile,offerings:[trip]}}));
  assert.throws(()=>publicRead.client.parseSubmittedTrips({vessels:[],offerings:[trip]}),/Invalid trip contents/);
  await assert.rejects(publicRead.client.fetchCaptainTripsForProfile(source,publicRead.signal),/Invalid trip contents/);
  let observed;
  select({role:'angler',allowObservedFishing:true,value:{...booking,beginnerFriendly:false},onChange:value=>{observed=value}})
    .props.onChange({target:{value:''}});
  assert.deepEqual(JSON.parse(JSON.stringify(observed)),booking);
});

test('live-bait tuna searches keep species, technique and departure on a single captain or angler trip',()=>{
 const tuna={...estuary,jurisdiction:'WA',species:['Albacore tuna'],methodIds:['trolling'],gearIds:[],
   waterway:'Pacific Ocean',launchArea:'Westport Marina',tripFeatures:{ports:[{state:'WA',name:'Westport Marina'}]}};
 const bait={...tuna,id:'p2',species:['Halibut'],methodIds:['live-bait-fishing']};
 const ilwaco={...tuna,id:'p3',methodIds:['live-bait-fishing'],launchArea:'Port of Ilwaco',tripFeatures:{ports:[{state:'WA',name:'Port of Ilwaco'}]}};
 const oregon={...tuna,id:'p4',jurisdiction:'OR',launchArea:'Newport',methodIds:['live-bait-fishing'],tripFeatures:{ports:[{state:'OR',name:'Newport'}]}};
 const trips=[tuna,bait,ilwaco,oregon];
 assert.equal(catalog.selectableFishingOptions('method').filter(item=>item.id==='live-bait-fishing').length,1);
 assert.ok(catalog.validFishingSelection(['live-bait-fishing'],[]));
 assert.ok(tripFeaturesValidation.validTripFeatures({methodIds:['live-bait-fishing']},'angler'));
 for(const kind of ['captainTrips','captainEvidence','anglerTrips']){
   const projected=trips.map(trip=>({...trip,waters:[trip.waterway],ports:trip.tripFeatures.ports}));
   const row={...listing,captainTrips:[],[kind]:kind==='captainTrips'?trips:projected};
   const count=(state,queryText)=>query.filterDirectoryEntries([row],{...baseline,state,query:queryText}).length;
   assert.equal(count('Washington','live bait tuna Westport Boat Basin'),0,kind);
   assert.equal(count('Washington','Ilwaco Marina albacore on live bait'),1,kind);
   assert.equal(count('Oregon','Ilwaco live bait tuna'),0,kind);
   assert.equal(count('Oregon','Newport live bait tuna'),1,kind);
 }
 const flat={...listing,captainTrips:[],advertisedSpecies:['Albacore tuna'],advertisedMethods:['Live-bait fishing']};
 assert.equal(query.filterDirectoryEntries([flat],{...baseline,query:'live bait tuna'}).length,0);
});
