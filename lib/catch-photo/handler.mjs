import {validate} from '../backend-launch/validation.mjs';
import {washingtonReviewSource} from '../backend-launch/wa-review-source.mjs';
import {maxUploadBytes, maxPhotoBytes, prepareCatchPhoto, readPhotoUpload, supportedType} from './image.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = {'Cache-Control':'private, no-store, max-age=0', 'X-Content-Type-Options':'nosniff'};
const fail = (status, error) => Response.json({error}, {status, headers});

function dbFailure(error) {
  if (error.code === '42501') return fail(403, 'forbidden');
  if (['P0002','P5030'].includes(error.code)) return fail(404, 'unavailable');
  if (error.code === 'P0001') return fail(409, 'photo_changed');
  return fail(503, 'service_unavailable');
}

export async function handleCatchPhoto(req, createClient, env, versionFor) {
  const key = env.RMG_CATCH_PHOTO_KEY;
  if (env.RMG_LAUNCH_ENABLED !== 'true' || !/^[a-f0-9]{64}$/.test(key ?? '')) return fail(404, 'unavailable');
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const publishable = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !publishable) return fail(503, 'service_unavailable');
  const params = new URL(req.url).searchParams;
  const jurisdiction = params.get('jurisdiction'), sourceId = params.get('sourceId'), id = params.get('review');
  const photo = params.get('photo');
  if (!validate({operation:'review_detail',jurisdiction,sourceId,id}) || (photo !== null && !uuid.test(photo))) return fail(400, 'invalid_input');
  const wa = jurisdiction === 'WA' ? washingtonReviewSource(sourceId, env, versionFor) : null;
  if (jurisdiction === 'WA' && !wa) return fail(404, 'unavailable');
  const args = {p_jurisdiction:jurisdiction, p_source_id:wa?.sourceId ?? sourceId};
  const read = req.method === 'POST';
  if (read && !photo) return fail(400, 'invalid_input');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!read && !token) return fail(401, 'sign_in_required');
  try {
    const db = createClient(url,publishable,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
      global:{headers:!read && token ? {Authorization:'Bearer ' + token} : {}}});
    if (read) {
      const result = await db.rpc('rmg_public_catch_photo_v1', {...args,p_review_id:id,p_photo_id:photo});
      if (result.error) return dbFailure(result.error);
      if (!result.data) return fail(404,'unavailable');
      if (typeof result.data !== 'string' || result.data.length > maxPhotoBytes * 1.4) return fail(503,'service_unavailable');
      const bytes = Buffer.from(result.data,'base64');
      return new Response(bytes,{headers:{...headers,'Content-Type':'image/webp'}});
    }
    if (!['PUT','DELETE'].includes(req.method)) return fail(405,'invalid_input');
    const user = await db.auth.getUser(token);
    if (user.error?.status >= 500) return fail(503,'service_unavailable');
    if (user.error || !user.data?.user?.email_confirmed_at || user.data.user.is_anonymous) return fail(401,'sign_in_required');
    const own = await db.rpc('rmg_own_review_for_guide',args);
    if (own.error) return dbFailure(own.error);
    if (own.data?.id !== id || own.data.status !== 'published') return fail(404,'unavailable');
    let image = null;
    if (req.method === 'PUT') {
      const type = req.headers.get('content-type');
      if (!supportedType(type)) return fail(415,'invalid_photo');
      if (Number(req.headers.get('content-length')) > maxUploadBytes) return fail(413,'too_large');
      const input = await readPhotoUpload(req);
      if (!input) return fail(413,'too_large');
      try { image = await prepareCatchPhoto(input,type); }
      catch { return fail(422,'invalid_photo'); }
    }
    const result = await db.rpc('rmg_set_catch_photo_v1',{...args,p_review_id:id,p_previous:photo,
      p_webp:image ? '\\x' + image.toString('hex') : null, p_processor_key:image ? key : null});
    if (result.error) return dbFailure(result.error);
    const photoId = result.data?.photoId;
    if (image ? typeof photoId !== 'string' || !uuid.test(photoId) : photoId !== null) return fail(503,'service_unavailable');
    return Response.json({photoId},{headers});
  } catch { return fail(503,'service_unavailable'); }
}
