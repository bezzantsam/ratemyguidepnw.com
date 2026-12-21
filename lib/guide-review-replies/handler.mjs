import {washingtonClaimSource} from '../backend-launch/wa-claim-source.mjs';
import {washingtonReviewSource} from '../backend-launch/wa-review-source.mjs';
import {nationalSourceId} from '../backend-launch/validation.mjs';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const oregon=/^OG\.[0-9]{7}(?:\.[A-Z0-9&]+)?$/;
const washington=/^wa-[0-9]{3,9}$/;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const error=(status,code)=>json({error:code},status);

async function inputBody(request){
 const reader=request.body?.getReader();
 if(!reader)return null;
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,text='';
 for(;;){
  const {value,done}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>8192){await reader.cancel();return null;}
  text+=decoder.decode(value,{stream:true});
 }
 return JSON.parse(text+decoder.decode());
}

function replyBody(value){
 if(typeof value!=='string')return null;
 const body=value.replace(/\r\n?/g,'\n').trim();
 if(!body||Array.from(body).length>1200||/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(body))return null;
 return body;
}

const reply=(value,ids)=>{
 if(!object(value)||!ids.includes(value.reviewId)||typeof value.body!=='string'||replyBody(value.body)!==value.body)return null;
 return {reviewId:value.reviewId,body:value.body};
};

function dbError(code){
 switch(code){
  case '22023':case '22P02':return error(400,'invalid_input');
  case '42501':return error(403,'forbidden');
  case 'P0002':return error(404,'not_found');
  case 'P5030':return error(503,'replies_unavailable');
  default:return error(503,'service_unavailable');
 }
}

/** nationalProfiles: published national card ids; without it no US id is accepted.
 * @param {{has(id:string):boolean}} [nationalProfiles] */
export async function handleGuideReviewReplies(request,createClient,env,versionFor,pilotEnabled=false,nationalProfiles=new Map()){
 if(!pilotEnabled||env.NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED!=='true'||env.RMG_LAUNCH_ENABLED!=='true')
  return error(503,'replies_unavailable');
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return error(415,'json_required');
 let input;
 try{input=await inputBody(request);}catch{return error(400,'invalid_input');}
 if(!object(input))return error(400,'invalid_input');
 const {operation,jurisdiction,sourceId,reviewIds,reviewId}=input;
 const read=operation==='read',remove=operation==='remove';
 const keys=new Set(['operation','jurisdiction','sourceId',...(read?['reviewIds']:remove?['reviewId']:['reviewId','body'])]);
 if(Object.keys(input).length!==keys.size||Object.keys(input).some(key=>!keys.has(key))||
   typeof sourceId!=='string'||!(jurisdiction==='OR'?oregon.test(sourceId):jurisdiction==='WA'?washington.test(sourceId):
    jurisdiction==='US'&&sourceId.length<=100&&nationalSourceId.test(sourceId))||
   !['read','save','remove'].includes(operation))return error(400,'invalid_input');
 if(read?!(Array.isArray(reviewIds)&&reviewIds.length>=1&&reviewIds.length<=101&&
  reviewIds.every(id=>typeof id==='string'&&uuid.test(id))&&new Set(reviewIds).size===reviewIds.length):
  typeof reviewId!=='string'||!uuid.test(reviewId))return error(400,'invalid_input');
 const body=read||remove?null:replyBody(input.body);
 if(!read&&!remove&&!body)return error(400,'invalid_input');
 const authHeader=request.headers.get('authorization');
 const token=authHeader?.match(/^Bearer ([^\s]+)$/i)?.[1];
 if((authHeader&&!token)||(!read&&!token))return error(401,'sign_in_required');
 // Patch 23a: a published national card reviews and owns under its card id, like an Oregon registration.
 const plain=jurisdiction==='OR'||(jurisdiction==='US'&&nationalProfiles.has(sourceId));
 const reviewSource=plain?sourceId:jurisdiction==='WA'?washingtonReviewSource(sourceId,env,versionFor)?.sourceId:undefined;
 const ownerSource=plain?sourceId:jurisdiction==='WA'?washingtonClaimSource(sourceId,env,versionFor):undefined;
 if(!reviewSource||!ownerSource||env.RMG_CLAIMS_ENABLED!=='true'){
  return read?json({items:[],canReply:false}):error(403,'forbidden');
 }
 const key=env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!key||!env.NEXT_PUBLIC_SUPABASE_URL)return error(503,'service_unavailable');
 try{
  const client=createClient(env.NEXT_PUBLIC_SUPABASE_URL,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
   global:{headers:token?{Authorization:'Bearer '+token}:{}}});
  if(token){
   const session=await client.auth.getUser(token);
   if(session.error?.status>=500||session.error&&!session.error.status)return error(503,'service_unavailable');
   if(session.error||!session.data?.user?.email_confirmed_at||session.data.user.is_anonymous)return error(401,'sign_in_required');
  }
  const args={p_jurisdiction:jurisdiction,p_review_source:reviewSource,p_owner_source:ownerSource};
  const result=read?await client.rpc('rmg_public_guide_review_replies_v1',{...args,p_review_ids:reviewIds}):
   await client.rpc('rmg_manage_guide_review_reply_v1',{...args,p_review_id:reviewId,p_body:body});
  if(result.error)return dbError(result.error.code);
  if(!object(result.data))return error(503,'service_unavailable');
  if(!read){
   if(remove)return result.data.reviewId===reviewId&&result.data.body===null?json({reviewId,body:null}):error(503,'service_unavailable');
   const item=reply(result.data,[reviewId]);
   return item?json(item):error(503,'service_unavailable');
  }
  if(!Array.isArray(result.data.items)||result.data.items.length>reviewIds.length)return error(503,'service_unavailable');
  const items=result.data.items.map(item=>reply(item,reviewIds));
  if(items.some(item=>!item)||new Set(items.map(item=>item.reviewId)).size!==items.length)return error(503,'service_unavailable');
  return json({items,canReply:Boolean(token)&&result.data.canReply===true});
 }catch{return error(503,'service_unavailable');}
}
