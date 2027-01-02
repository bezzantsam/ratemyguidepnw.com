import {legacySpecies,reviewSpecies,validSpeciesList as validList} from '../../lib/guide-offerings/review-species.mjs';

/** Versioned optional answers about the trip, separate from overall quality. */
type Option = Readonly<{value:string;label:string}>;
export type TripField = Readonly<{
  key:string;
  label:string;
  kind:'boolean'|'rating'|'minutes'|'count'|'enum'|'species';
  since?:2|3;
  notApplicableLabel?:string|false;
  requiresSonarUse?:boolean;
  options?:readonly Option[];
}>;
// Previously recorded IDs may outlive an individual picker option.
export const isStoredWaterwayId=(value:unknown):value is string=>
  typeof value==='string'&&value.length<=128&&/^[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
export const FISH_LANDED_MAX=2147483647;
export const REVIEW_TRIP_RATINGS:readonly TripField[]=[
  {key:'kindness',label:'Kindness',kind:'rating'},
  {key:'organization',label:'Organization',kind:'rating'},
  {key:'fishiness',label:'Finding fish',kind:'rating'},
];
export const FISH_LANDED_FIELD:TripField={key:'fish_landed',label:'How many fish did your group land?',kind:'count'};
export const isTripHighlight=(key:string)=>key===FISH_LANDED_FIELD.key||REVIEW_TRIP_RATINGS.some(field=>field.key===key);
const options=(...values:string[]):Option[]=>values.map(value=>({value,label:value.replaceAll('_',' ')}));
export const REVIEW_SPECIES=reviewSpecies;
export const validSpeciesList=(value:unknown):value is string[]=>validList(value);
export const selectedSpecies=(entry:string|string[]|undefined):string[]=>{
  if(Array.isArray(entry))return entry;
  const key=entry?.startsWith('value:')?entry.slice(6):'';
  return Object.hasOwn(legacySpecies,key)?[legacySpecies[key as keyof typeof legacySpecies]]:[];
};
export const CATCH_CARE_FIELDS:readonly TripField[]=[
  {key:'catch_iced',label:'Did the crew put your catch on ice?',kind:'enum',since:3,
    notApplicableLabel:'Not applicable (no fish kept)',
    options:[{value:'yes',label:'Yes'},{value:'no',label:'No'},{value:'unsure',label:'Unsure'}]},
  {key:'catch_care',label:'How well was your catch cared for?',kind:'rating',since:3,notApplicableLabel:false},
];
export const GUIDE_SMOKED_FIELD:TripField={key:'guide_smoked',label:'Did the guide smoke during your trip?',kind:'enum',since:3,
  notApplicableLabel:false,options:[{value:'yes',label:'Yes'},{value:'no',label:'No'},{value:'unsure',label:'Not sure'}]};
export const TRIP_FIELDS:readonly TripField[]=[
  GUIDE_SMOKED_FIELD,
  ...CATCH_CARE_FIELDS,
  {key:'target_species',label:'What species were you targeting?',kind:'species'},
  {key:'setting',label:'What kind of water did you fish?',kind:'enum',options:options('river','ocean','estuary','other','unknown')},
  {key:'boat_cover',label:'Was there cover from the weather on the boat?',kind:'boolean',since:2},
  {key:'boat_heat',label:'Was heat available on the boat?',kind:'boolean',since:2},
  {key:'boat_seating',label:'How would you rate the seating on the boat?',kind:'rating',since:2},
  {key:'boat_comfort',label:'How comfortable was the boat overall?',kind:'rating',since:2},
  {key:'forward_sonar',label:'Was forward-facing sonar (such as LiveScope) on board or used?',kind:'enum',since:2,
    options:[{value:'used',label:'On board and used'},{value:'unused',label:'On board but not used'},{value:'absent',label:'No forward-facing sonar on board'},{value:'unknown',label:'Unsure'}]},
  {key:'forward_sonar_skill',label:'How skillfully did the guide use forward-facing sonar?',kind:'rating',since:2,requiresSonarUse:true},
  {key:'forward_sonar_explanation',label:'How well did the guide explain what appeared on the sonar screen?',kind:'rating',since:2,requiresSonarUse:true},
  {key:'teaching_requested',label:'Did you ask for instruction?',kind:'boolean'},
  {key:'teaching_experience',label:'How was the instruction you received?',kind:'rating'},
  {key:'children_present',label:'Were children on the trip?',kind:'boolean'},
  {key:'guide_patience',label:'How patient was the guide with the children?',kind:'rating'},
  {key:'effort',label:'How would you rate the guide’s effort?',kind:'rating'},
  {key:'attentiveness',label:'How attentive was the guide?',kind:'rating'},
  ...REVIEW_TRIP_RATINGS,
  FISH_LANDED_FIELD,
  {key:'cleanliness',label:'How clean was the equipment and setting?',kind:'rating'},
  {key:'agreed_duration_minutes',label:'What duration did you agree on, in minutes?',kind:'minutes'},
  {key:'actual_duration_minutes',label:'How long was the trip, in minutes?',kind:'minutes'},
  {key:'duration_change_reason',label:'If the duration changed, what reason were you given?',kind:'enum',options:options('weather','safety','customer_request','guide_decision','other','unknown')},
  {key:'response_slow_catch',label:'How did the guide respond when fishing was slow or there was no catch?',kind:'rating'},
  {key:'dog_present',label:'Was a dog present?',kind:'boolean'},
  {key:'dog_previously_disclosed',label:'Was the dog disclosed before the trip?',kind:'boolean'},
  {key:'conversation_preference',label:'What level of conversation did you prefer?',kind:'enum',options:options('talkative','quiet','no_preference')},
  {key:'respect_for_boundaries',label:'How well were your conversational boundaries respected?',kind:'rating'},
];

export type TripDraft=Readonly<Record<string,string|string[]>>;
export type TripAnswer={state:'not_applicable'}|{state:'answered';value:boolean|number|string|string[]};
export type TripSurveyVersion=1|2|3;
export const isTripSurveyVersion=(value:unknown):value is TripSurveyVersion=>value===1||value===2||value===3;
export type TripResponses={version:TripSurveyVersion;answers:Record<string,TripAnswer>};

export const BOAT_AMENITY_FIELDS=TRIP_FIELDS.filter(field=>field.key==='boat_cover'||field.key==='boat_heat');

/** No empty answer is turned into a negative, zero or not-applicable response. */
export function encodeTripResponses(draft:TripDraft,version:TripSurveyVersion=1):{value:TripResponses|null;error:null}|{value:null;error:string} {
  const answers:Record<string,TripAnswer>={};
  if(Object.keys(draft).some(key=>!TRIP_FIELDS.some(field=>field.key===key))) return {value:null,error:'An unrecognized trip answer was provided.'};
  for(const field of TRIP_FIELDS) {
    const entry=draft[field.key]??'';
    if(entry==='') continue;
    if(field.requiresSonarUse&&draft.forward_sonar!=='value:used')return {value:null,error:'Indicate that forward-facing sonar was used before rating it.'};
    if(field.since===3||(field.since===2&&version===1))version=field.since;
    if(Array.isArray(entry)) {
      if(field.kind!=='species'||!validSpeciesList(entry))return {value:null,error:'Choose one or more listed species, or clear the selection.'};
      answers[field.key]={state:'answered',value:[...entry]};if(version===1)version=2;continue;
    }
    if(entry==='na') {
      if(field.notApplicableLabel===false)return {value:null,error:`Choose an answer or leave blank: ${field.label}`};
      answers[field.key]={state:'not_applicable'};continue;
    }
    if(!entry.startsWith('value:')) return {value:null,error:`Complete or clear: ${field.label}`};
    const raw=entry.slice(6);
    let value:boolean|number|string;
    if(field.kind==='boolean') {
      if(raw!=='yes'&&raw!=='no') return {value:null,error:`Choose an answer: ${field.label}`};
      value=raw==='yes';
    } else if(field.kind==='rating') {
      if(!/^[1-5]$/.test(raw)) return {value:null,error:`Choose a rating: ${field.label}`};
      value=Number(raw);
    } else if(field.kind==='count') {
      if(!/^\d{1,10}$/.test(raw)||Number(raw)>FISH_LANDED_MAX) return {value:null,error:'Enter a nonnegative whole number for fish landed, or leave it blank.'};
      value=Number(raw);
    } else if(field.kind==='minutes') {
      if(!/^\d{1,4}$/.test(raw)||Number(raw)>1440) return {value:null,error:`Enter 0 to 1440 minutes: ${field.label}`};
      value=Number(raw);
    } else if(field.kind==='species') {
      if(!Object.hasOwn(legacySpecies,raw))return {value:null,error:'Choose a listed species.'};
      value=raw;
    } else {
      if(!field.options?.some(option=>option.value===raw)) return {value:null,error:`Choose an answer: ${field.label}`};
      value=raw;
    }
    answers[field.key]={state:'answered',value};
  }
  return {value:Object.keys(answers).length||version>1?{version,answers}:null,error:null};
}

/** Fail closed on unknown versions/fields so an edit cannot erase answers it cannot represent. */
export function decodeTripResponses(value:unknown):TripDraft|null {
  if(value===null||value===undefined)return {};
  if(typeof value!=='object'||Array.isArray(value))return null;
  const doc=value as Record<string,unknown>;
  if(!isTripSurveyVersion(doc.version)||Object.keys(doc).some(k=>!['version','answers'].includes(k))||!doc.answers||typeof doc.answers!=='object'||Array.isArray(doc.answers))return null;
  const draft:Record<string,string|string[]>={};
  for(const [key,entry] of Object.entries(doc.answers as Record<string,unknown>)) {
    const field=TRIP_FIELDS.find(item=>item.key===key);
    if(!field||(field.since!==undefined&&doc.version<field.since)||!entry||typeof entry!=='object'||Array.isArray(entry))return null;
    const answer=entry as Record<string,unknown>;
    if(answer.state==='not_applicable'&&Object.keys(answer).length===1)draft[key]='na';
    else if(answer.state==='answered'&&Object.keys(answer).length===2&&Object.hasOwn(answer,'value')) {
      const raw=answer.value;
      if(field.kind==='boolean') {if(typeof raw!=='boolean')return null;draft[key]=`value:${raw?'yes':'no'}`}
      else if(field.kind==='rating'||field.kind==='minutes'||field.kind==='count') {if(typeof raw!=='number'||!Number.isInteger(raw))return null;draft[key]=`value:${raw}`}
      else if(field.kind==='species'&&Array.isArray(raw)){if(doc.version===1||!validSpeciesList(raw))return null;draft[key]=[...raw]}
      else {if(typeof raw!=='string')return null;draft[key]=`value:${raw}`}
    } else return null;
  }
  return encodeTripResponses(draft).error?null:draft;
}

export type TripResponseDescription=Readonly<{key:string;label:string;answer:string}>;

/** Human-readable, attributed answers for a public review or authorized queue. */
export function describeTripResponseEntries(value:unknown):TripResponseDescription[]|null {
  const draft=decodeTripResponses(value);if(!draft)return null;
  const entries:TripResponseDescription[]=[];
  for(const field of TRIP_FIELDS) {
    const entry=draft[field.key];if(!entry)continue;
    if(field.kind==='species'&&entry!=='na'){
      entries.push({key:field.key,label:field.label,answer:selectedSpecies(entry).join(', ')});continue;
    }
    if(typeof entry!=='string')return null;
    const raw=entry.slice(6);
    const unanswered=isTripHighlight(field.key)?'Unanswered':field.notApplicableLabel||'Not applicable';
    const answer=entry==='na'?unanswered:
      field.kind==='boolean'?(raw==='yes'?'Yes':'No'):
      field.kind==='rating'?`${raw} / 5`:
      field.kind==='minutes'?`${raw} minutes`:
      field.kind==='count'?raw:field.options?.find(option=>option.value===raw)?.label;
    if(answer===undefined)return null;
    entries.push({key:field.key,label:field.kind==='count'?'Fish landed by the group':field.label,answer});
  }
  return entries;
}

export function formatTripResponse({label,answer}:TripResponseDescription):string {
  return `${label}${label.endsWith('?')?' ':': '}${answer}`;
}

export function describeTripResponses(value:unknown):string[]|null {
  return describeTripResponseEntries(value)?.map(formatTripResponse)??null;
}
