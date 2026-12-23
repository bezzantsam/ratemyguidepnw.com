import {publicReviewText} from '../public-review-text.mjs';
import {captainTripWashingtonListings,emptyTripEvidence,projectTripEvidencePage,tripEvidenceWashingtonSources} from './public-trip-evidence.mjs';
import {parseRatingBreakdown} from './rating-breakdown.mjs';
import {validate,validEquipmentTrip,safeReturnTo} from './validation.mjs';
import {washingtonClaimSource} from './wa-claim-source.mjs';
import {washingtonReviewSource} from './wa-review-source.mjs';
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(status,code)=>json({error:code},status);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Match the bounded instant-review writer and allow a full narrative with trip features.
const maxLaunchBodyBytes=32*1024;
async function body(req){
 const reader=req.body?.getReader();if(!reader)return null;
 const parts=[];let size=0;
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxLaunchBodyBytes){await reader.cancel();throw new Error('too_large')}parts.push(value)}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function dbError(error){
 switch(error?.code){case '42501':return fail(403,'forbidden');case 'P0002':return fail(404,'not_found');case '22023':case '22P02':case '23502':case '23514':return fail(400,'invalid_input');case 'P4091':return fail(409,'duplicate_review');case '23505':case 'P0001':return fail(409,'conflict');case 'P4290':return fail(429,'rate_limited');case 'P5030':return fail(503,'launch_unavailable');case 'P5031':return fail(503,'trip_features_unavailable');case 'P5032':return fail(503,'trip_discovery_unavailable');default:return fail(503,'service_unavailable')}
}
const publicReviewColumns='id,quality,intensity,would_book_again,body,trip_month,published_at,relationship_disclosure,trip_responses,communication,professionalism,safety,equipment,knowledge,effort,value_rating';
async function withCatchPhotoIds(client,rows,enabled){
 if(!enabled)return {rows};
 if(!rows.length)return {rows,catchPhotosEnabled:true};
 try{
  const ids=rows.map(row=>row.id);
  const result=await client.from('rmg_public_review_catch_photo_ids_v1').select('review_id,photo_id').in('review_id',ids);
  if(result.error||!Array.isArray(result.data))return {rows};
  const byReview=new Map(result.data.filter(p=>p&&uuid.test(p.review_id)&&uuid.test(p.photo_id)).map(p=>[p.review_id,p.photo_id]));
  return {rows:rows.map(row=>byReview.has(row.id)?{...row,catch_photo_id:byReview.get(row.id)}:row),catchPhotosEnabled:true};
 }catch{return {rows}}
}
const args=(x)=>({p_jurisdiction:x.jurisdiction,p_source_id:x.sourceId});
async function isAdmin(client){const r=await client.rpc('is_site_admin');return !r.error&&r.data===true}
function moderationItems(rows,catalogNameFor,nationalProfiles){
 return rows.map(item=>{
  const {catalog_source_id:sourceId,catalog_listing_sha256:version,guide_profile_path:_path,author_id:_author,review_author_id:_reviewAuthor,author_email:_email,...row}=item;
  // A national card's page is derived here from the bundled id registry, never taken from the database row.
  const nationalPath=row.jurisdiction==='US'&&typeof row.source_id==='string'?nationalProfiles?.get(row.source_id):undefined;
  if(sourceId==null&&version==null)return nationalPath?{...row,guide_profile_path:nationalPath}:row;
  const name=typeof sourceId==='string'&&sourceId===sourceId.trim()&&/^wa-[0-9]{3,9}$/.test(sourceId)&&
   typeof version==='string'&&version.length===64&&/^[0-9a-f]{64}$/.test(version)?catalogNameFor?.(sourceId,version):undefined;
  return {...row,guide_name:name??null,...(name?{guide_profile_path:'/washington/'+sourceId}:{})};
 });
}
/** nationalProfiles: published national card id -> profile path (lib/national-profiles/profile-ids.json). Without it no US id is accepted. */
/** hooks.claimSubmitted(id): called once a NEW claim has committed (patch 31 owner alert); its failure never affects the reply.
 *  hooks.claimDecided(id): called once a claim decision has committed (migration 70 claimant email); same rule. */
export async function handleLaunch(req, createClient, env, versionFor, catalogNameFor, waDirectorySourceIds=[], nationalProfiles=new Map(), hooks={}){
 const launch=env.RMG_LAUNCH_ENABLED==='true';
 const tripDiscovery=env.RMG_TRIP_DISCOVERY_ENABLED==='true';
 const captainDiscovery=tripDiscovery&&env.RMG_GUIDE_OFFERINGS_ENABLED==='true';
 if(!launch&&!captainDiscovery&&env.RMG_CLAIMS_ENABLED!=='true'&&env.NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED!=='true')return fail(503,'launch_unavailable');
 if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return fail(415,'json_required');
 let x;try{x=await body(req)}catch{return fail(400,'invalid_input')}
 if(!validate(x))return fail(400,'invalid_input');
 const isCaptainTripEvidence=x.operation==='public_captain_trip_evidence';
 const claimOperation=['claim_availability','claim_status','submit_claim'].includes(x.operation)||
  ((x.operation==='operator_queue'||x.operation==='operator_decide')&&x.kind==='claim');
 if((claimOperation&&env.RMG_CLAIMS_ENABLED!=='true')||(!claimOperation&&!launch&&!isCaptainTripEvidence&&x.operation!=='session')||x.operation==='edit_details')return fail(503,'launch_unavailable');
 const instant=x.publish===true||x.operation==='publish_pending_review';
 if(instant&&env.RMG_INSTANT_REVIEWS_ENABLED!=='true')return fail(503,'launch_unavailable');
 const bookingFeatures=env.RMG_TRIP_FEATURES_ENABLED==='true';
 const catchPhotosEnabled=/^[a-f0-9]{64}$/.test(env.RMG_CATCH_PHOTO_KEY??'');
 if(Object.hasOwn(x,'tripFeatures')&&!bookingFeatures)return fail(503,'trip_features_unavailable');
 const isTripEvidence=x.operation==='public_trip_evidence';
 if((Object.hasOwn(x,'tripWaterwayId')||Object.hasOwn(x,'equipmentTrip'))&&!tripDiscovery)return fail(503,'trip_discovery_unavailable');
 if(x.equipmentTrip!=null&&!captainDiscovery)return fail(503,'trip_discovery_unavailable');
 if((isTripEvidence&&!tripDiscovery)||(isCaptainTripEvidence&&!captainDiscovery))return json(emptyTripEvidence);
 const reviewColumns=publicReviewColumns+(bookingFeatures?',trip_features':'')+(tripDiscovery?',trip_waterway_id':'');
 if(x.operation==='safe_return')return json({returnTo:safeReturnTo(x.returnTo)});
 // Patch 22: national cards (US) use the Oregon paths in SQL; only a published card id reaches the database.
 if(x.jurisdiction==='US'){
  if(!nationalProfiles.has(x.sourceId))return ['claim_availability','review_write_availability'].includes(x.operation)?json({available:false}):fail(404,'not_found');
  // Captain-declared details cannot be edited for a national card yet, so there are none to read.
  if(x.operation==='profile_details')return json({details:null,attribution:'captain_declared'});
 }
 const wa=x.jurisdiction==='WA';
 const waClaim=wa&&claimOperation?washingtonClaimSource(x.sourceId,env,versionFor):undefined;
 const claimArgs=()=>waClaim?{p_jurisdiction:'WA',p_source_id:waClaim}:args(x);
 const waTarget=wa?washingtonReviewSource(x.sourceId,env,versionFor):undefined;
 const reviewArgs=()=>waTarget?{p_jurisdiction:'WA',p_source_id:waTarget.sourceId}:args(x);
 const reviewResolver=waTarget&&waTarget.kind!=='prospective'?'rmg_resolve_review_target_v1':'rmg_resolve_guide';
 const ratingBreakdown=x.operation==='public_rating_breakdown';
 const waReviewRead=wa && (ratingBreakdown||['public_reviews','review_detail','own_review_for_guide','review_helpful_read','review_helpful_set'].includes(x.operation));
 if(wa){
  if((x.operation==='claim_availability'&&!waClaim)||(x.operation==='review_write_availability'&&!waTarget))return json({available:false});
  if(x.operation==='profile_details'||(['submit_claim','claim_status'].includes(x.operation)&&!waClaim)||
   (!waTarget&&(waReviewRead||['submit_review','publish_pending_review','report_review'].includes(x.operation))))return fail(403,'forbidden');
 }
 const url=env.NEXT_PUBLIC_SUPABASE_URL,key=env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key)return fail(503,'service_unavailable');
 const isReviewBatch=x.operation==='public_review_summaries';
 const header=isReviewBatch||ratingBreakdown||isTripEvidence||isCaptainTripEvidence?null:req.headers.get('authorization');const token=header?.match(/^Bearer ([^\s]+)$/i)?.[1];
 if(!isReviewBatch&&!ratingBreakdown&&!isTripEvidence&&!isCaptainTripEvidence&&!['public_reviews','review_detail','review_helpful_read','profile_details','review_write_availability','claim_availability'].includes(x.operation)&&!token)return fail(401,'sign_in_required');
 try{
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{headers:token?{Authorization:`Bearer ${token}`}:{}}});
  if(token){
   const result=await client.auth.getUser(token);
   if(result.error){const status=result.error.status;return !status||status>=500?fail(503,'service_unavailable'):fail(401,'sign_in_required')}
   if(!result.data.user||result.data.user.is_anonymous||!result.data.user.email_confirmed_at)return fail(401,'sign_in_required');
  }
  if(isCaptainTripEvidence){
   const sources=wa?captainTripWashingtonListings(waDirectorySourceIds,env,versionFor):new Map();
   if(wa&&!sources.size)return json(emptyTripEvidence);
   if(sources.size>512)return fail(503,'service_unavailable');
   const result=await client.rpc('rmg_public_captain_trip_evidence_v1',{p_jurisdiction:x.jurisdiction,
    p_after_source_id:x.afterSourceId,p_limit:x.limit,p_wa_listings:[...sources.values()]});
   if(result.error)return dbError(result.error);
   const page=projectTripEvidencePage(result.data,x.jurisdiction,x.limit,sources,true);
   return page?json(page):fail(503,'service_unavailable');
  }
  if(isTripEvidence){
   const sources=wa?tripEvidenceWashingtonSources(waDirectorySourceIds,env,versionFor):new Map();
   if(wa&&!sources.size)return json(emptyTripEvidence);
   if(sources.size>256)return fail(503,'service_unavailable');
   const result=await client.rpc('rmg_public_trip_evidence_v1',{p_jurisdiction:x.jurisdiction,
    p_after_cursor:x.afterCursor,p_limit:x.limit,p_wa_sources:[...sources.values()]});
   if(result.error)return dbError(result.error);
   const page=projectTripEvidencePage(result.data,x.jurisdiction,x.limit,sources);
   return page?json(page):fail(503,'service_unavailable');
  }
  if(isReviewBatch){
   const allowed=new Set();
   const guides=[];
   for(const guide of x.guides){
    const key=guide.jurisdiction+':'+guide.sourceId;
    if(allowed.has(key))continue;
    if(guide.jurisdiction==='OR'){
     guides.push(guide);
    }else if(guide.jurisdiction==='US'){
     // Patch 23b: only a published national card is summarised.
     if(!nationalProfiles.has(guide.sourceId))continue;
     guides.push(guide);
    }else{
     const target=washingtonReviewSource(guide.sourceId,env,versionFor);
     if(!target||target.kind==='prospective')continue;
     guides.push({...guide,sourceId:target.sourceId});
    }
    allowed.add(key);
   }
   const result=await client.rpc('rmg_public_review_summaries_v1',{p_guides:guides});
   if(result.error)return dbError(result.error);
   if(!Array.isArray(result.data?.items)||result.data.items.length>allowed.size)return fail(503,'service_unavailable');
   const items=[];
   for(const item of result.data.items){
    if(!item||!['OR','WA','US'].includes(item.jurisdiction)||typeof item.sourceId!=='string'||!allowed.delete(item.jurisdiction+':'+item.sourceId)||
     !Number.isSafeInteger(item.count)||item.count<0||
     (item.count===0?item.averageQuality!==null:
      !(Number.isFinite(item.averageQuality)&&item.averageQuality>=1&&item.averageQuality<=5))){
     return fail(503,'service_unavailable');
    }
    const {jurisdiction,sourceId,count,averageQuality}=item;
    items.push({jurisdiction,sourceId,count,averageQuality});
   }
   return json({items});
  }
  if(x.operation==='session'){
   const role=await client.rpc('is_site_admin');
   if(role.error||typeof role.data!=='boolean')return fail(503,'service_unavailable');
   if(launch||!role.data||(env.RMG_CLAIMS_ENABLED==='true'&&env.NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED!=='true'))return json({authenticated:true,operator:role.data});
   const queue=await client.from('admin_pending_reviews').select('id',{head:true}).limit(1);
   if(queue.error)return dbError(queue.error);
   return json({authenticated:true,operator:true,reviewQueueReady:true});
  }
  if(waReviewRead){
   const ready=await client.rpc('rmg_review_write_availability',reviewArgs());
   if(ready.error)return dbError(ready.error);
   if(ready.data?.available!==true)return fail(403,'forbidden');
  }
  if(x.operation==='review_write_availability'){
   const r=await client.rpc('rmg_review_write_availability',reviewArgs());
   return r.error?dbError(r.error):typeof r.data?.available==='boolean'?json({available:r.data.available}):fail(503,'service_unavailable');
  }
  if(x.operation==='own_review_for_guide'){
   const r=await client.rpc('rmg_own_review_for_guide',reviewArgs());
   if(r.error)return dbError(r.error);
   if(r.data===null)return json({review:null});
   if(typeof r.data?.id!=='string'||!uuid.test(r.data.id)||!['pending','published','rejected','removed'].includes(r.data.status))
    return fail(503,'service_unavailable');
   const review={id:r.data.id,status:r.data.status};
   if(captainDiscovery&&Object.hasOwn(r.data,'equipmentTrip')){
    if(r.data.equipmentTrip!==null&&!validEquipmentTrip(r.data.equipmentTrip))return fail(503,'service_unavailable');
    review.equipmentTrip=r.data.equipmentTrip;
   }
   return json({review});
  }
  if(x.operation==='profile_details'){
   const r=await client.rpc('rmg_profile_details',args(x));
   return r.error?dbError(r.error):json({details:r.data,attribution:'captain_declared'});
  }
  if(x.operation==='review_detail'){
   const mapped=await client.rpc(reviewResolver,reviewArgs());if(mapped.error)return dbError(mapped.error);
   const r=await client.from('public_angler_reviews').select(reviewColumns).eq('guide_id',mapped.data).eq('id',x.id).maybeSingle();
   if(r.error||!r.data)return r.error?dbError(r.error):fail(404,'not_found');
   const photo=await withCatchPhotoIds(client,[r.data],catchPhotosEnabled);
   const row=photo.rows[0];
   const displayBody=publicReviewText(x.sourceId,row.id,row.body);
   if(token && displayBody!==row.body){
    const own=await client.rpc('rmg_own_review_for_guide',reviewArgs());
    if(own.error)return dbError(own.error);
    if(own.data?.id===row.id)return json({review:row});
   }
   return json({review:{...row,body:displayBody}});
  }
  if(x.operation==='review_helpful_read'||x.operation==='review_helpful_set'){
   const reading=x.operation==='review_helpful_read';
   const r=reading?await client.rpc('rmg_review_helpful_read_v1',{...reviewArgs(),p_ids:x.reviewIds}):
    await client.rpc('rmg_review_helpful_set_v1',{...reviewArgs(),p_id:x.reviewId,p_helpful:x.helpful});
   if(r.error)return dbError(r.error);
   const wanted=new Set((reading?x.reviewIds:[x.reviewId]).map(id=>id.toLowerCase()));
   const rows=reading?r.data:[r.data];
   if(!Array.isArray(rows)||!rows.every(row=>row&&wanted.delete(row.id)&&Number.isSafeInteger(row.count)&&row.count>=0&&
     typeof row.voted==='boolean'&&typeof row.own==='boolean'))return fail(503,'service_unavailable');
   return json({items:rows.map(({id,count,voted,own})=>({id,count,voted,own}))});
  }
  if(ratingBreakdown){
   const result=await client.rpc('rmg_public_rating_breakdown_v1',reviewArgs());
   if(result.error)return dbError(result.error);
   const items=parseRatingBreakdown(result.data);
   return items?json({items}):fail(503,'service_unavailable');
  }
  if(x.operation==='public_reviews'){
   const mapped=await client.rpc(reviewResolver,reviewArgs());if(mapped.error)return dbError(mapped.error);
   const [summary,reviews]=await Promise.all([client.rpc('rmg_review_summary',reviewArgs()),client.from('public_angler_reviews').select(reviewColumns).eq('guide_id',mapped.data).order('published_at',{ascending:false}).limit(100)]);
   if(summary.error||reviews.error)return dbError(summary.error||reviews.error);
   const photo=await withCatchPhotoIds(client,reviews.data,catchPhotosEnabled);
   const publicRows=photo.rows.map(row=>({...row,body:publicReviewText(x.sourceId,row.id,row.body)}));
   return json({summary:summary.data,reviews:publicRows,limit:100,...(photo.catchPhotosEnabled?{catchPhotosEnabled:true}:{})});
  }
  if(['operator_queue','operator_decide','resolve_report','remove_review','admin_people'].includes(x.operation)){
   if(!await isAdmin(client))return fail(403,'forbidden');
   // Patch 34: the admin People list. The database re-checks site-admin access (42501 otherwise).
   if(x.operation==='admin_people'){
    const r=await client.rpc('rmg_admin_people_v1',{p_limit:x.limit,p_offset:x.offset});
    if(r.error)return dbError(r.error);
    const d=r.data;
    if(!d||!Array.isArray(d.people)||d.people.length>x.limit||d.offset!==x.offset||d.limit!==x.limit||!Number.isSafeInteger(d.total))return fail(503,'service_unavailable');
    return json({total:d.total,offset:d.offset,limit:d.limit,people:d.people});
   }
   if(x.operation==='resolve_report'){
    const explicitAction=Object.hasOwn(x,'action');
    const r=explicitAction?await client.rpc('rmg_resolve_report_v2',{p_id:x.id,p_action:x.action,p_reason:x.reason.trim()}):
     await client.rpc('rmg_resolve_report',{p_id:x.id});
    if(r.error)return dbError(r.error);
    const receipt=r.data;
    if(typeof receipt?.id!=='string'||receipt.id.toLowerCase()!==x.id.toLowerCase()||receipt.status!=='resolved')return fail(503,'service_unavailable');
    if(explicitAction&&(typeof receipt.review_id!=='string'||!uuid.test(receipt.review_id)||
     !['pending','published','rejected','removed'].includes(receipt.review_status)||
     (x.action==='remove'&&receipt.review_status!=='removed')))return fail(503,'service_unavailable');
    return json(receipt);
   }
   if(x.operation==='remove_review'){
    const r=await client.rpc('rmg_remove_review_v1',{p_id:x.id,p_reason:x.reason.trim()});
    if(r.error)return dbError(r.error);
    return typeof r.data?.id==='string'&&r.data.id.toLowerCase()===x.id.toLowerCase()&&r.data.status==='removed'
     ?json(r.data):fail(503,'service_unavailable');
   }
   if(x.operation==='operator_queue'){
    const pagination={p_offset:x.offset,p_limit:x.limit};
    const result=x.kind==='report'?await client.rpc('rmg_report_queue',pagination):
     x.kind==='revision'?await client.rpc('rmg_revision_queue',pagination):
     x.kind==='claim'?await client.rpc('rmg_claim_queue_v1',pagination):
     await client.from('admin_pending_reviews').select('*').order('created_at',{ascending:true}).order('id',{ascending:true}).range(x.offset,x.offset+x.limit-1);
    if(result.error)return dbError(result.error);
    if(!Array.isArray(result.data))return fail(503,'service_unavailable');
    const items=moderationItems(result.data,catalogNameFor,nationalProfiles);
    return json({items,offset:x.offset,limit:x.limit});
   }
   // Patch 31/36: claims, reviews and review edits approve in one click. A blank approval note is recorded as a
   // neutral default (the database applies the same default to a direct call).
   const params={p_id:x.id,p_approve:x.approve,p_reason:x.approve&&!x.reason.trim()?'Approved by site admin':x.reason};
   const r=x.kind==='claim'?await client.rpc('rmg_decide_claim_v1',params):x.kind==='revision'?await client.rpc('rmg_decide_revision',params):await client.rpc('rmg_decide_submission',{p_kind:x.kind,...params});
   if(r.error)return dbError(r.error);
   if(x.kind==='claim'){
    try{hooks.claimDecided?.(x.id.toLowerCase())}catch{
     // A scheduling failure must be observable without changing the committed decision receipt.
     try{console.error(JSON.stringify({event:'claim_notice',claim:x.id.toLowerCase(),step:'schedule',error:'exception'}))}catch{}
    }
   }
   return json(r.data);
  }
  let name,params;
  switch(x.operation){
   case 'publish_pending_review':params={...reviewArgs(),p_review_id:x.reviewId,p_firsthand:x.firsthandAttested};break;
   case 'report_review':name='rmg_report_review';params={...reviewArgs(),p_review_id:x.reviewId,p_reason:x.reason};break;
   case 'submit_review':name='rmg_submit_review_v2';params={...reviewArgs(),p_quality:x.quality,p_intensity:x.intensity??null,p_rebook:x.wouldBookAgain??null,p_body:x.body??null,p_firsthand:x.firsthandAttested,p_relationship:x.relationship,p_trip_responses:x.tripResponses??null,p_trip_month:x.tripMonth??null};break;
   case 'submit_revision':name='rmg_submit_revision_v2';params={p_review_id:x.reviewId,p_quality:x.quality,p_intensity:x.intensity??null,p_rebook:x.wouldBookAgain??null,p_body:Object.hasOwn(x,'body')?(x.body??''):null,p_firsthand:x.firsthandAttested,p_relationship:x.relationship,p_trip_responses:x.tripResponses??null,p_trip_month_specified:Object.hasOwn(x,'tripMonth'),p_trip_month:x.tripMonth??null};break;
   case 'claim_availability':name='rmg_claim_availability_v1';params=claimArgs();break;
   case 'claim_status':name='rmg_claim_status_v1';params=claimArgs();break;
   case 'submit_claim':name='rmg_submit_claim_v1';params={...claimArgs(),p_name:x.claimantName,p_business:x.businessName,p_evidence:x.evidence};break;
   case 'own_status':name='rmg_own_status';params={p_kind:x.kind,p_id:x.id};break;
   case 'my_submissions':name='rmg_my_submissions';params={p_offset:x.offset,p_limit:x.limit};break;
   default:return fail(400,'invalid_input');
  }
  if(x.ratingVersion===1){
   name=x.operation==='submit_review'?'rmg_submit_review_v3':'rmg_submit_revision_v3';
   params.p_ratings=x.ratings??{};
  }
  if(instant){
   if(Object.hasOwn(x,'tripFeatures')){
    params.p_trip_features=x.tripFeatures;
    if(!tripDiscovery)params.p_booking_only=true;
   }
   if(Object.hasOwn(x,'equipmentTrip'))params.p_equipment_trip=x.equipmentTrip;
   if(Object.hasOwn(x,'tripWaterwayId'))params.p_trip_waterway_id=x.tripWaterwayId;
   const r=await client.rpc('rmg_instant_review_v1',{p_operation:x.operation,p_request_id:x.requestId,p_input:params});
   if(r.error)return dbError(r.error);
   const {id,status,revisionId}=r.data??{};
   const revision=x.operation==='submit_revision';
   if(typeof id!=='string'||!uuid.test(id)||status!=='published'||
    (x.reviewId&&x.reviewId.toLowerCase()!==id.toLowerCase())||
    (revision?(typeof revisionId!=='string'||!uuid.test(revisionId)):revisionId!==undefined))return fail(503,'service_unavailable');
   return json(revision?{id,status,revisionId}:{id,status});
  }
  const r=await client.rpc(name,params);
  if(r.error)return dbError(r.error);
  if(x.operation==='submit_claim'&&r.data?.existing===false&&typeof r.data.id==='string'&&uuid.test(r.data.id)){
   try{hooks.claimSubmitted?.(r.data.id.toLowerCase())}catch{
    // A scheduling failure must be observable without changing the committed claim receipt.
    try{console.error(JSON.stringify({event:'claim_alert',claim:r.data.id.toLowerCase(),step:'schedule',error:'exception'}))}catch{}
   }
  }
  if(x.operation==='report_review'&&(!r.data||typeof r.data.id!=='string'||!uuid.test(r.data.id)||r.data.status!=='submitted'||typeof r.data.existing!=='boolean'))return fail(503,'service_unavailable');
  return x.operation==='my_submissions'?json({items:r.data,offset:x.offset,limit:x.limit}):json(r.data);
 }catch{return fail(503,'service_unavailable')}
}
