import {legacySpecies,validSpeciesList} from '../guide-offerings/review-species.mjs';
import {fishingPlaceById} from '../trip-features/waters.mjs';
import {tripEvidenceCursor,tripEvidenceSourceId} from './public-trip-evidence.mjs';
import {validTripFeatures} from '../trip-features/model.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=(x,min,max)=>typeof x==='string' && x.trim().length>=min && x.trim().length<=max;
const keys=(x,allowed)=>Object.keys(x).every(k=>allowed.includes(k));
const directorySourceId={
 OR:/^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$/,
 WA:/^wa-[0-9]{3,9}$/,
};
// Patch 22: a national profile card (jurisdiction US) is identified by its permanent card id from
// lib/national-profiles/profile-ids.json, e.g. al-sea-hunter. The route also checks the id is a published card.
export const nationalSourceId=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const identity=x=>['OR','WA','US'].includes(x.jurisdiction)&&text(x.sourceId,1,100)&&
 (x.jurisdiction!=='WA'||(x.sourceId===x.sourceId.trim()&&directorySourceId.WA.test(x.sourceId)))&&
 (x.jurisdiction!=='US'||(x.sourceId.length<=100&&nationalSourceId.test(x.sourceId)));
const optionalReviewBody=value=>value===undefined||value===null||
 (typeof value==='string'&&!value.includes('\0')&&[...value.trim()].length<=3000);
const validId=value=>typeof value==='string'&&uuid.test(value);
const publication=x=>Object.hasOwn(x,'publish')||Object.hasOwn(x,'requestId')
 ?x.publish===true&&validId(x.requestId):true;
const reason=value=>text(value,1,500)&&value.length<=500&&!value.includes('\0');
const idkeys=['operation','jurisdiction','sourceId'];
const optionalIntensity=x=>x===undefined||x===null||(Number.isInteger(x)&&x>=1&&x<=5);
const optionalRebook=x=>x===undefined||x===null||typeof x==='boolean';
const optionalTripMonth=x=>x===undefined||x===null||(typeof x==='string'&&/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(x));
const version3Fields=new Set(['catch_iced','catch_care','guide_smoked']);
const extendedFields=new Set(['boat_cover','boat_heat','boat_seating','boat_comfort','forward_sonar','forward_sonar_skill','forward_sonar_explanation']);
const booleans=new Set(['boat_cover','boat_heat','teaching_requested','children_present','dog_present','dog_previously_disclosed']);
const ratings=new Set(['catch_care','boat_seating','boat_comfort','forward_sonar_skill','forward_sonar_explanation','teaching_experience','guide_patience','effort','attentiveness','organization','kindness','fishiness','cleanliness','response_slow_catch','respect_for_boundaries']);
const durations=new Set(['agreed_duration_minutes','actual_duration_minutes']);
const choices={catch_iced:['yes','no','unsure'],guide_smoked:['yes','no','unsure'],target_species:Object.keys(legacySpecies),forward_sonar:['used','unused','absent','unknown'],setting:['river','ocean','estuary','other','unknown'],duration_change_reason:['weather','safety','customer_request','guide_decision','other','unknown'],conversation_preference:['talkative','quiet','no_preference']};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const reviewDimensions=new Set(['communication','professionalism','safety','equipment','knowledge','effort','value']);
function validReviewRatings(x){
 if(!Object.hasOwn(x,'ratingVersion'))return !Object.hasOwn(x,'ratings')&&optionalRebook(x.wouldBookAgain);
 if(x.ratingVersion!==1)return false;
 const revision=x.operation==='submit_revision';
 if(revision?(Object.hasOwn(x,'wouldBookAgain')&&typeof x.wouldBookAgain!=='boolean'):!optionalRebook(x.wouldBookAgain))return false;
 if(!Object.hasOwn(x,'ratings'))return true;
 return object(x.ratings)&&Object.entries(x.ratings).every(([dimension,score])=>
  reviewDimensions.has(dimension)&&((revision&&score===null)||(Number.isInteger(score)&&score>=1&&score<=5)));
}
export function safeReturnTo(value){
 if(typeof value!=='string'||value.length>1000||!value.startsWith('/')||value.startsWith('//')||/[\\\u0000-\u001f\u007f]/.test(value)||/%2f|%5c/i.test(value))return null;
 try{
  const base='https://return.invalid',u=new URL(value,base);if(u.origin!==base||u.username||u.password)return null;
  const path=decodeURIComponent(u.pathname);
  const profile=/^\/guides\/[a-z0-9-]+$/.test(path)||/^\/washington\/wa-[0-9]+$/.test(path);
  if(!profile&&!(/^\/claim\/(?:OG\.[A-Za-z0-9.&]+|wa-[0-9]+)$/.test(path)||path==='/admin'))return null;
  if(!profile&&(u.search||u.hash))return null;
  if(u.search==='?intent=claim'||u.hash==='#claim-profile') {
   return /^\/guides\/og-[0-9]{7}(?:-[a-z0-9-]+)?$/.test(path)&&
    (!u.search||u.search==='?intent=claim')&&(!u.hash||u.hash==='#claim-profile')?u.pathname+u.search+u.hash:null;
  }
  const query=u.search.match(/^\?review=([0-9a-f-]+)$/i),fragment=u.hash.match(/^#review-([0-9a-f-]+)$/i);
  if(query&&!uuid.test(query[1]))return null;
  if(fragment&&!uuid.test(fragment[1]))return null;
  if(u.search&&u.search!=='?intent=review'&&!query)return null;
  if(u.hash&&u.hash!=='#write-review'&&!fragment)return null;
  if((query&&u.hash==='#write-review')||(fragment&&u.search==='?intent=review'))return null;
  if(query&&fragment&&query[1].toLowerCase()!==fragment[1].toLowerCase())return null;
  return u.pathname+u.search+u.hash;
 }catch{return null}
}
export function validateTripResponses(x){
 if(x===undefined||x===null)return true;
 if(!object(x)||!keys(x,['version','answers'])||![1,2,3].includes(x.version)||!object(x.answers))return false;
 return Object.entries(x.answers).every(([name,answer])=>{
  if((name==='forward_sonar_skill'||name==='forward_sonar_explanation')&&x.answers.forward_sonar?.value!=='used')return false;
  if((x.version===1&&extendedFields.has(name))||(x.version<3&&version3Fields.has(name)))return false;
  if(name!=='fish_landed'&&!booleans.has(name)&&!ratings.has(name)&&!durations.has(name)&&!Object.hasOwn(choices,name))return false;
  if(!object(answer)||!keys(answer,['state','value']))return false;
  if(answer.state==='not_applicable')return name!=='catch_care'&&name!=='guide_smoked'&&!Object.hasOwn(answer,'value');
  if(answer.state!=='answered'||!Object.hasOwn(answer,'value'))return false;
  if(booleans.has(name))return typeof answer.value==='boolean';
  if(ratings.has(name))return Number.isInteger(answer.value)&&answer.value>=1&&answer.value<=5;
  if(name==='fish_landed')return Number.isInteger(answer.value)&&answer.value>=0&&answer.value<=2147483647;
  if(durations.has(name))return Number.isInteger(answer.value)&&answer.value>=0&&answer.value<=1440;
  if(name==='target_species'&&Array.isArray(answer.value))return x.version>=2&&validSpeciesList(answer.value);
  return choices[name].includes(answer.value);
 });
}
function validTripFeatureTransport(x){
 if(!Object.hasOwn(x,'tripFeatures'))return true;
 if(x.publish!==true)return false;
 if(x.tripFeatures===null)return x.operation==='submit_revision';
 if(x.operation==='submit_revision'&&x.tripFeatures?.onboardRestroom===null){
  const {onboardRestroom,...other}=x.tripFeatures;
  return validTripFeatures(other,'angler');
 }
 return validTripFeatures(x.tripFeatures,'angler');
}
const validTripWaterTransport=x=>!Object.hasOwn(x,'tripWaterwayId')||
 (x.publish===true&&(x.tripWaterwayId===null?x.operation==='submit_revision':!!fishingPlaceById(x.tripWaterwayId)));
export function validEquipmentTrip(trip){
 return object(trip)&&
  keys(trip,['offeringId','vesselId','publishedVersion'])&&
  typeof trip.offeringId==='string'&&/^p[1-9][0-9]{0,3}$/.test(trip.offeringId)&&
  typeof trip.vesselId==='string'&&/^v[1-9][0-9]{0,3}$/.test(trip.vesselId)&&
  Number.isInteger(trip.publishedVersion)&&trip.publishedVersion>=1&&trip.publishedVersion<=2147483647;
}
const validEquipmentTripTransport=x=>!Object.hasOwn(x,'equipmentTrip')||
 (x.publish===true&&(x.equipmentTrip===null?x.operation==='submit_revision':validEquipmentTrip(x.equipmentTrip)));
export function validate(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||typeof x.operation!=='string')return false;
 switch(x.operation){
 case 'safe_return': return keys(x,['operation','returnTo'])&&safeReturnTo(x.returnTo)!==null;
 case 'session': return keys(x,['operation']);
 case 'public_captain_trip_evidence':
  return keys(x,['operation','jurisdiction','afterSourceId','limit'])&&['OR','WA'].includes(x.jurisdiction)&&
   Number.isInteger(x.limit)&&x.limit>=1&&x.limit<=100&&
   (x.afterSourceId===null||tripEvidenceSourceId(x.jurisdiction,x.afterSourceId));
 case 'public_trip_evidence':
  return keys(x,['operation','jurisdiction','afterCursor','limit'])&&['OR','WA'].includes(x.jurisdiction)&&
   Number.isInteger(x.limit)&&x.limit>=1&&x.limit<=100&&tripEvidenceCursor(x.jurisdiction,x.afterCursor);
 case 'public_review_summaries':
  return keys(x,['operation','guides'])&&Array.isArray(x.guides)&&x.guides.length<=30&&x.guides.every(guide=>
   object(guide)&&keys(guide,['jurisdiction','sourceId'])&&typeof guide.jurisdiction==='string'&&
   (Object.hasOwn(directorySourceId,guide.jurisdiction)||guide.jurisdiction==='US')&&
   typeof guide.sourceId==='string'&&guide.sourceId.length<=100&&guide.sourceId===guide.sourceId.trim()&&
   (guide.jurisdiction==='US'?nationalSourceId.test(guide.sourceId):directorySourceId[guide.jurisdiction].test(guide.sourceId)));
 case 'public_rating_breakdown':
 case 'public_reviews': return keys(x,idkeys)&&identity(x);
 case 'claim_availability':
 case 'claim_status':
 case 'review_write_availability': return keys(x,idkeys)&&identity(x);
 case 'own_review_for_guide': return keys(x,idkeys)&&identity(x);
 case 'profile_details': return keys(x,idkeys)&&identity(x);
 case 'review_detail': return keys(x,[...idkeys,'id'])&&identity(x)&&typeof x.id==='string'&&uuid.test(x.id);
 case 'review_helpful_read': return keys(x,[...idkeys,'reviewIds'])&&identity(x)&&Array.isArray(x.reviewIds)&&
  x.reviewIds.length>=1&&x.reviewIds.length<=101&&x.reviewIds.every(validId)&&new Set(x.reviewIds).size===x.reviewIds.length;
 case 'review_helpful_set': return keys(x,[...idkeys,'reviewId','helpful'])&&identity(x)&&validId(x.reviewId)&&typeof x.helpful==='boolean';
 case 'report_review': return keys(x,[...idkeys,'reviewId','reason'])&&identity(x)&&typeof x.reviewId==='string'&&uuid.test(x.reviewId)&&['not_firsthand','harassment_or_private_info','other'].includes(x.reason);
 case 'resolve_report':
  if(typeof x.id!=='string'||!uuid.test(x.id))return false;
  if(!Object.hasOwn(x,'action'))return keys(x,['operation','id']);
  return keys(x,['operation','id','action','reason'])&&['keep','remove'].includes(x.action)&&
   text(x.reason,x.action==='remove'?1:0,500);
 case 'remove_review': return keys(x,['operation','id','reason'])&&validId(x.id)&&reason(x.reason);
 case 'publish_pending_review': return keys(x,[...idkeys,'reviewId','requestId','firsthandAttested'])&&
  identity(x)&&validId(x.reviewId)&&validId(x.requestId)&&x.firsthandAttested===true;
 case 'submit_review': return keys(x,[...idkeys,'quality','intensity','wouldBookAgain','body','firsthandAttested','relationship','tripResponses','tripMonth','ratingVersion','ratings','publish','requestId','tripFeatures','tripWaterwayId','equipmentTrip'])&&validEquipmentTripTransport(x)&&publication(x)&&validTripFeatureTransport(x)&&validTripWaterTransport(x)&&identity(x)&&Number.isInteger(x.quality)&&x.quality>=1&&x.quality<=5&&optionalIntensity(x.intensity)&&validReviewRatings(x)&&optionalTripMonth(x.tripMonth)&&optionalReviewBody(x.body)&&x.firsthandAttested===true&&['none','personal','financial','other'].includes(x.relationship)&&validateTripResponses(x.tripResponses);
 case 'submit_claim': return keys(x,[...idkeys,'claimantName','businessName','evidence'])&&identity(x)&&text(x.claimantName,2,120)&&typeof x.businessName==='string'&&x.businessName.length<=160&&text(x.evidence,0,1200); // patch 38: evidence is optional
 case 'submit_revision': return keys(x,['operation','reviewId','quality','intensity','wouldBookAgain','body','firsthandAttested','relationship','tripResponses','tripMonth','ratingVersion','ratings','publish','requestId','tripFeatures','tripWaterwayId','equipmentTrip'])&&validEquipmentTripTransport(x)&&publication(x)&&validTripFeatureTransport(x)&&validTripWaterTransport(x)&&typeof x.reviewId==='string'&&uuid.test(x.reviewId)&&Number.isInteger(x.quality)&&x.quality>=1&&x.quality<=5&&optionalIntensity(x.intensity)&&validReviewRatings(x)&&optionalTripMonth(x.tripMonth)&&optionalReviewBody(x.body)&&x.firsthandAttested===true&&['none','personal','financial','other'].includes(x.relationship)&&validateTripResponses(x.tripResponses);
 case 'own_status': return keys(x,['operation','kind','id'])&&['review','claim','revision'].includes(x.kind)&&typeof x.id==='string'&&uuid.test(x.id);
 case 'my_submissions': return keys(x,['operation','offset','limit'])&&Number.isInteger(x.offset)&&x.offset>=0&&x.offset<=100000&&Number.isInteger(x.limit)&&x.limit>=1&&x.limit<=100;
 case 'edit_details': return keys(x,[...idkeys,'boat','gear','yearsExperience','expertise','species'])&&identity(x)&&typeof x.boat==='string'&&x.boat.length<=250&&typeof x.gear==='string'&&x.gear.length<=500&&(x.yearsExperience===null||(Number.isInteger(x.yearsExperience)&&x.yearsExperience>=0&&x.yearsExperience<=80))&&typeof x.expertise==='string'&&x.expertise.length<=500&&typeof x.species==='string'&&x.species.length<=350;
 case 'operator_queue': return keys(x,['operation','kind','offset','limit'])&&['review','claim','revision','report'].includes(x.kind)&&Number.isInteger(x.offset)&&x.offset>=0&&x.offset<=100000&&Number.isInteger(x.limit)&&x.limit>=1&&x.limit<=100;
 case 'admin_people': return keys(x,['operation','offset','limit'])&&Number.isInteger(x.offset)&&x.offset>=0&&x.offset<=100000&&Number.isInteger(x.limit)&&x.limit>=1&&x.limit<=500;
 // Patch 36: every queue approves in one click (blank note allowed); a rejection needs a non-blank reason.
 case 'operator_decide': return keys(x,['operation','kind','id','approve','reason'])&&['review','claim','revision'].includes(x.kind)&&typeof x.id==='string'&&uuid.test(x.id)&&typeof x.approve==='boolean'&&typeof x.reason==='string'&&x.reason.length<=500&&!x.reason.includes('\0')&&(x.approve||text(x.reason,1,500));
 default:return false;
 }
}
