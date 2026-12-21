import {washingtonClaimSource} from '../backend-launch/wa-claim-source.mjs';
import {nationalSourceId} from '../backend-launch/validation.mjs';
import {readPhotoUpload,maxUploadBytes,maxPhotoBytes,preparePublicPhoto,supportedType} from '../catch-photo/image.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff'};
const fail=(status,error)=>Response.json({error},{status,headers});
const ok=data=>Response.json(data,{headers});
const rpcName='rmg_manage_guide_photo_v1';
function dbError({code}) {
  if(code==='42501')return fail(403,'forbidden');
  if(code==='P5030'||code==='P0002')return fail(404,'unavailable');
  if(code==='P0001'||code==='23505')return fail(409,'changed');
  if(code==='22023'||code==='23514')return fail(400,'invalid_input');
  return fail(503,'service_unavailable');
}
/** nationalProfiles: published national card ids (lib/national-profiles/profile-ids.json); without it no US id is accepted.
 * @param {{has(id:string):boolean}} [nationalProfiles] */
export async function handleGuidePhotos(request,createClient,env,versionFor,nationalProfiles=new Map()) {
  const key=env.RMG_GUIDE_PHOTO_KEY;
  if(env.RMG_GUIDE_PHOTOS_ENABLED!=='true'||env.RMG_CLAIMS_ENABLED!=='true'||!/^[a-f0-9]{64}$/.test(key??''))return fail(404,'unavailable');
  const url=env.NEXT_PUBLIC_SUPABASE_URL;
  const anon=env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!anon)return fail(503,'service_unavailable');
  const params=new URL(request.url).searchParams,method=request.method;
  const action=method==='GET'?'read':method==='PUT'?'publish':method==='DELETE'?'delete':params.get('action');
  if(!action||!({GET:['read'],PUT:['publish'],DELETE:['delete'],POST:['queue','report','dismiss','remove']}[method]??[]).includes(action))
    return fail(405,'invalid_operation');
  const jurisdiction=params.get('jurisdiction'),source=params.get('sourceId');
  const id=params.get('id'),previous=params.get('previous'),slot=params.get('slot');
  const washingtonPhotos=env.RMG_WA_CLAIMS_ENABLED==='true'&&env.RMG_WA_GUIDE_PHOTOS_ENABLED==='true';
  let args=action==='queue'?{p_jurisdiction:washingtonPhotos?null:'OR'}:{};
  if(action!=='queue') {
    let resolved=source;
    if(jurisdiction==='WA'){
      if(!washingtonPhotos)return fail(404,'unavailable');
      resolved=washingtonClaimSource(source,env,versionFor);
      if(!resolved)return fail(404,'unavailable');
    }else if(jurisdiction==='US'){
      // Patch 23a: a national card works like an Oregon registration; only a published card id reaches the database.
      if(!source||source.length>100||!nationalSourceId.test(source))return fail(400,'invalid_input');
      if(!nationalProfiles.has(source))return fail(404,'unavailable');
    }else if(jurisdiction!=='OR'||!source||source.length>100||!/^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$/.test(source))return fail(400,'invalid_input');
    if((id!==null||action!=='read')&&!uuid.test(id??''))return fail(400,'invalid_input');
    args={p_jurisdiction:jurisdiction,p_source_id:resolved,p_id:id};
  }
  if(['delete','publish'].includes(action)&&(!/^[0-8]$/.test(slot??'')||(previous!==null&&!uuid.test(previous))))return fail(400,'invalid_input');
  const token=action==='read'?null:request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(action!=='read'&&!token)return fail(401,'sign_in_required');
  try{
    const db=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
      global:{headers:token?{Authorization:'Bearer '+token}:{}}});
    if(action==='read'){
      const {data,error}=await db.rpc('rmg_read_guide_photos_v1',args);
      if(error)return dbError(error);
      if(data===null)return fail(404,'unavailable');
      if(!id)return Array.isArray(data)?ok(data):fail(503,'service_unavailable');
      if(typeof data!=='string'||data.length>maxPhotoBytes*1.4)return fail(503,'service_unavailable');
      return new Response(Buffer.from(data,'base64'),{headers:{...headers,'Content-Type':'image/webp'}});
    }
    const {data:auth,error:authError}=await db.auth.getUser(token);
    if(authError?.status>=500)return fail(503,'service_unavailable');
    if(authError||!auth.user?.email_confirmed_at||auth.user.is_anonymous)return fail(401,'sign_in_required');
    if(action==='publish'){
      if(request.headers.get('x-photo-permission')!=='public-v1')return fail(400,'permission_required');
      const type=request.headers.get('content-type');
      if(!supportedType(type))return fail(415,'unsupported_photo');
      if(Number(request.headers.get('content-length'))>maxUploadBytes)return fail(413,'too_large');
      const own=await db.rpc(rpcName,{...args,p_action:'owner'});
      if(own.error)return dbError(own.error);
      if(own.data!==true)return fail(403,'forbidden');
      const input=await readPhotoUpload(request);
      if(!input)return fail(413,'too_large');
      let image;
      try{image=await preparePublicPhoto(input,type)}catch{return fail(422,'invalid_photo')}
      Object.assign(args,{p_previous:previous,p_slot:Number(slot),p_key:key,p_webp:'\\x'+image.toString('hex'),p_rights:true});
    }else if(action==='delete')args.p_slot=Number(slot);
    else if(action==='report'){
      const reason=params.get('reason');
      if(!['permission','privacy','inappropriate','other'].includes(reason))return fail(400,'invalid_input');
      args.p_reason=reason;
    }
    const {data,error}=await db.rpc(rpcName,{...args,p_action:action});
    if(error)return dbError(error);
    return ok(data);
  }catch{return fail(503,'service_unavailable')}
}
