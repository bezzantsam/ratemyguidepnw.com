import {washingtonClaimSource} from '../backend-launch/wa-claim-source.mjs';
import {selectableTripGearOptions} from '../captain-fishing/catalog.mjs';
import {getMarineElectronicsProduct} from '../trip-features/marine-electronics.mjs';

const OR_ID=/^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$/;
const WA_ID=/^wa-[0-9]{3,9}$/;
// A national profile card (jurisdiction US): its permanent card id, as in lib/national-profiles/profile-ids.json.
const US_ID=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_BATCH={items:[],nextCursor:null};
const json=(value,status=200)=>Response.json(value,{status,headers:{
 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
}});
const failure=(status,error)=>json({error},status);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fields=(value,keys)=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const integer=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
const source=(jurisdiction,id)=>typeof id==='string'&&(
 jurisdiction==='OR'?OR_ID.test(id):jurisdiction==='WA'?WA_ID.test(id):jurisdiction==='US'&&id.length<=100&&US_ID.test(id));

async function readBody(req){
 const reader=req.body?.getReader();
 if(!reader)return null;
 let size=0;
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let prepared='';
 for(;;){
  const {value,done}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>32768){await reader.cancel();throw new Error('payload too large')}
  prepared+=decoder.decode(value,{stream:true});
 }
 return JSON.parse(prepared+decoder.decode());
}

const ownerEquipmentGear=new Set(selectableTripGearOptions().map(option=>option.id));
function validEquipmentChanges(changes) {
 if(!Array.isArray(changes)||changes.length<1||changes.length>26)return false;
 if(!changes.every(change=>object(change)&&fields(change,['kind','id','present'])&&
  typeof change.present==='boolean'&&typeof change.id==='string'&&(
   change.kind==='gear'?ownerEquipmentGear.has(change.id):
   change.kind==='electronics'&&Boolean(getMarineElectronicsProduct(change.id)))))return false;
 return new Set(changes.map(({kind,id})=>`${kind}:${id}`)).size===changes.length;
}

function valid(operation,input){
 const owner=source(input.jurisdiction,input.sourceId);
 // Owner equipment follows the Oregon path; a national card uses it too. Washington has none.
 const equipmentOwner=(input.jurisdiction==='OR'||input.jurisdiction==='US')&&owner;
 const revision=integer(input.expectedRevision,0,999999999);
 switch(operation){
  case 'owner_get':return owner&&fields(input,['jurisdiction','sourceId']);
  case 'owner_save':return owner&&revision&&object(input.draft)&&fields(input,['jurisdiction','sourceId','expectedRevision','draft']);
  case 'owner_equipment_get':return equipmentOwner&&fields(input,['jurisdiction','sourceId']);
  case 'owner_equipment_set':return equipmentOwner&&fields(input,['jurisdiction','sourceId','scopeId',
   'expectedPublishedVersion','expectedEquipmentRevision','changes'])&&typeof input.scopeId==='string'&&UUID.test(input.scopeId)&&
   integer(input.expectedPublishedVersion,1,2147483647)&&integer(input.expectedEquipmentRevision,0,2147483647)&&
   validEquipmentChanges(input.changes);
  case 'owner_submit':return owner&&revision&&fields(input,['jurisdiction','sourceId','expectedRevision']);
  case 'moderator_list':return fields(input,['offset','limit'])&&integer(input.offset,0,100000)&&integer(input.limit,1,50);
  // Patch 36: trip changes approve in one click (blank note allowed); returning them to the guide needs a reason.
  case 'moderator_decide':return fields(input,['proposalId','approve','reason'])&&typeof input.proposalId==='string'&&UUID.test(input.proposalId)&&
   typeof input.approve==='boolean'&&typeof input.reason==='string'&&(input.approve||input.reason.trim().length>=1)&&input.reason.length<=500;
  case 'public_profile':return fields(input,['jurisdiction','sourceId'])&&source(input.jurisdiction,input.sourceId);
  case 'public_batch':return fields(input,['afterSourceId','limit'])&&integer(input.limit,1,100)&&
   (input.afterSourceId===null||(typeof input.afterSourceId==='string'&&OR_ID.test(input.afterSourceId)));
  case 'public_wa_batch':return fields(input,['afterSourceId','limit'])&&integer(input.limit,1,100)&&
   (input.afterSourceId===null||(typeof input.afterSourceId==='string'&&WA_ID.test(input.afterSourceId)));
  default:return false;
 }
}

function dbFailure(code){
 switch(code){
  case '42501':return failure(403,'forbidden');
  case 'P0002':return failure(404,'not_found');
  case '22023':case '22P02':case '23502':case '23514':return failure(400,'invalid_input');
  case '23505':case 'P0001':return failure(409,'conflict');
  case 'P4091':return failure(409,'equipment_category_unavailable');
  case 'P5030':return failure(503,'launch_unavailable');
  case 'P5031':return failure(503,'trip_features_unavailable');
  default:return failure(503,'service_unavailable');
 }
}

/** nationalProfiles: published national card id -> profile path. Without it no national (US) card is accepted. */
export async function handleGuideOfferings(req,createClient,env,washingtonListings,nationalProfiles=new Map()){
 if(req.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json')return failure(415,'json_required');
 let body;
 try{body=await readBody(req)}catch{return failure(400,'invalid_input')}
 if(!object(body))return failure(400,'invalid_input');
 const {operation,...input}=body;
 if(!valid(operation,input))return failure(400,'invalid_input');
 // A blank approval note is recorded as a neutral default (the database applies the same default to a direct call).
 if(operation==='moderator_decide'&&input.approve&&!input.reason.trim())input.reason='Approved by site admin';
 // Only a published national card reaches the database.
 if(input.jurisdiction==='US'&&!nationalProfiles.has(input.sourceId))
  return operation==='public_profile'?json({profile:null}):failure(404,'not_found');
 const ownerEquipment=operation==='owner_equipment_get'||operation==='owner_equipment_set';
 if(ownerEquipment&&(env.RMG_OWNER_EQUIPMENT_UPDATES_ENABLED!=='true'||env.RMG_TRIP_DISCOVERY_ENABLED!=='true'))
  return failure(503,'trip_features_unavailable');
 const waBatch=operation==='public_wa_batch';
 const waProfile=operation==='public_profile'&&input.jurisdiction==='WA';
 const publicRead=operation==='public_profile'||operation==='public_batch'||waBatch;
 if(env.RMG_GUIDE_OFFERINGS_ENABLED!=='true'){
  return publicRead?json(operation==='public_profile'?{profile:null}:EMPTY_BATCH):failure(503,'launch_unavailable');
 }
 const waRead=env.RMG_CLAIMS_ENABLED==='true'&&env.RMG_WA_CLAIMS_ENABLED==='true'&&typeof washingtonListings==='function';
 if(waBatch&&!waRead)return json(EMPTY_BATCH);
 const listing=waProfile&&waRead?washingtonListings().find(row=>row.sourceId===input.sourceId):undefined;
 if(waProfile&&!listing)return json({profile:null});
 if(!publicRead&&input.jurisdiction==='WA'){
  if(!waRead)return failure(400,'invalid_input');
  const versioned=washingtonClaimSource(input.sourceId,env,id=>washingtonListings?.()?.find(row=>row.sourceId===id)?.listingSha256);
  if(!versioned)return failure(403,'forbidden');
  input.sourceId=versioned;
 }
 const token=publicRead?undefined:req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
 if(!publicRead&&!token)return failure(401,'sign_in_required');
 const url=env.NEXT_PUBLIC_SUPABASE_URL,key=env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key)return failure(503,'service_unavailable');
 try{
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
   global:{headers:token?{Authorization:`Bearer ${token}`}:{}}});
  if(token){
   const result=await client.auth.getUser(token);
   if(result.error)return !result.error.status||result.error.status>=500?failure(503,'service_unavailable'):failure(401,'sign_in_required');
   const user=result.data?.user;
   if(!user||user.is_anonymous||!user.email_confirmed_at)return failure(401,'sign_in_required');
  }
  const washingtonRead=waBatch||waProfile;
  const rpc=ownerEquipment?'rmg_guide_offerings_owner_equipment_v1':washingtonRead?'rmg_guide_offerings_public_wa_batch_v1':publicRead?'rmg_guide_offerings_public_v1':'rmg_guide_offerings_authorized_v1';
  const params=listing?{p_listings:[listing],p_after:null,p_limit:1}:
   waBatch?{p_listings:washingtonListings(),p_after:input.afterSourceId,p_limit:input.limit}:{p_operation:operation,p_input:input};
  const result=await client.rpc(rpc,params);
  if(result.error)return dbFailure(result.error.code);
  if(!object(result.data))return failure(503,'service_unavailable');
  if(waProfile){
   const {items,nextCursor}=result.data;
   if(!Array.isArray(items)||items.length>1||nextCursor!==null||
    (items.length===1&&(items[0]?.jurisdiction!=='WA'||items[0]?.sourceId!==input.sourceId)))return failure(503,'service_unavailable');
   return json({profile:items[0]??null});
  }
  // A national card's page is derived from the bundled id registry, never taken from the database row.
  if(operation==='moderator_list'&&Array.isArray(result.data.items))return json({...result.data,items:result.data.items.map(item=>
   object(item)&&item.jurisdiction==='US'&&nationalProfiles.has(item.sourceId)?{...item,profilePath:nationalProfiles.get(item.sourceId)}:item)});
  return json(operation==='public_batch'&&waRead?{...result.data,waBatchAvailable:true}:result.data);
 }catch{return failure(503,'service_unavailable')}
}
