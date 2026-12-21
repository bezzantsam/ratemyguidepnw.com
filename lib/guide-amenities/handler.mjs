// POST /api/guide-amenities: the "Boat & comfort" checklist (migration 28).
//   owner_get  {jurisdiction, sourceId}                                        claimant (pending or approved claim)
//   owner_save {jurisdiction, sourceId, requestId, expectedRevision, amenities} claimant; idempotent by requestId
//   public_profile {jurisdiction, sourceId}                                    anyone; published (approved-claim) facts only
//   admin_get {claimId} / admin_clear {claimId, requestId}                     site admins
// Washington ids are converted to the exact versioned claim source here, as the claim lane does; the browser never sends it.
import {washingtonClaimSource} from '../backend-launch/wa-claim-source.mjs';
import {validAmenities, validAmenitiesInput} from './schema.mjs';

const OR_ID = /^OG\.[0-9]{7}(\.[A-Z0-9&]+)?$/;
const WA_ID = /^wa-[0-9]{3,9}$/;
const US_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (value, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
const fail = (status, error) => json({error}, status);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactly = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const listingId = (jurisdiction, id) => typeof id === 'string' && (jurisdiction === 'OR' ? OR_ID.test(id) :
  jurisdiction === 'WA' ? WA_ID.test(id) : jurisdiction === 'US' && id.length <= 100 && US_ID.test(id));

export function validRequest(operation, input) {
  switch (operation) {
    case 'owner_get': case 'public_profile':
      return exactly(input, ['jurisdiction', 'sourceId']) && listingId(input.jurisdiction, input.sourceId);
    case 'owner_save':
      return exactly(input, ['jurisdiction', 'sourceId', 'requestId', 'expectedRevision', 'amenities']) &&
        listingId(input.jurisdiction, input.sourceId) && typeof input.requestId === 'string' && UUID.test(input.requestId) &&
        Number.isInteger(input.expectedRevision) && input.expectedRevision >= 0 && input.expectedRevision < 2147483647 &&
        validAmenitiesInput(input.amenities);
    case 'admin_get': return exactly(input, ['claimId']) && typeof input.claimId === 'string' && UUID.test(input.claimId);
    case 'admin_clear': return exactly(input, ['claimId', 'requestId']) && typeof input.claimId === 'string' && UUID.test(input.claimId) &&
      typeof input.requestId === 'string' && UUID.test(input.requestId);
    default: return false;
  }
}

export function dbFailure(error) {
  switch (error?.code) {
    case '42501': return fail(403, 'forbidden');
    case 'P0002': return fail(404, 'not_found');
    case '22023': case '22P02': case '23502': case '23514': return fail(400, 'invalid_input');
    case 'P4090': case '23505': case '40001': return fail(409, 'conflict');
    case 'P4290': return fail(429, 'rate_limited');
    case 'P5030': return fail(503, 'paused');
    default: return fail(503, 'service_unavailable');
  }
}

/** The owner/admin state the database returns, or null when it is not the expected shape. */
export function parseOwnerState(value) {
  if (!object(value) || !['pending', 'approved', 'denied'].includes(value.claimStatus) || !Number.isSafeInteger(value.revision) ||
    value.revision < 0 || !validAmenities(value.amenities) || typeof value.published !== 'boolean' ||
    !(value.updatedAt === null || typeof value.updatedAt === 'string') ||
    (value.published && value.claimStatus !== 'approved')) return null;
  return {claimStatus: value.claimStatus, revision: value.revision, amenities: value.amenities, published: value.published,
    updatedAt: value.updatedAt};
}

export function parsePublicProfile(value) {
  if (!object(value)) return undefined;
  if (value.amenities === null) return {amenities: null};
  if (!validAmenities(value.amenities) || !Object.keys(value.amenities).length || typeof value.updatedAt !== 'string') return undefined;
  return {amenities: value.amenities, updatedAt: value.updatedAt};
}

async function readJson(req) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let out = '', size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) { await reader.cancel(); throw new Error('too_large'); }
    out += decoder.decode(value, {stream: true});
  }
  return JSON.parse(out + decoder.decode());
}

export function amenitiesEnabled(env) { return env.RMG_GUIDE_AMENITIES_ENABLED === 'true'; }

/**
 * versionFor: the Washington listing version lookup the claim lane uses (washingtonReviewVersion).
 * nationalProfiles: published national card id -> profile path; no other US id reaches the database.
 */
export async function handleGuideAmenities(req, createClient, env, versionFor, nationalProfiles = new Map()) {
  if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return fail(415, 'json_required');
  let body;
  try { body = await readJson(req); } catch { return fail(400, 'invalid_input'); }
  if (!object(body)) return fail(400, 'invalid_input');
  const {operation, ...input} = body;
  if (!validRequest(operation, input)) return fail(400, 'invalid_input');
  const publicRead = operation === 'public_profile';
  if (!amenitiesEnabled(env)) return publicRead ? json({amenities: null}) : fail(503, 'paused');
  const owner = operation === 'owner_get' || operation === 'owner_save';
  if (owner && env.RMG_CLAIMS_ENABLED !== 'true') return fail(503, 'paused');
  let sourceId = input.sourceId;
  if (input.jurisdiction === 'US' && !nationalProfiles.has(sourceId)) return publicRead ? json({amenities: null}) : fail(404, 'not_found');
  if (input.jurisdiction === 'WA') {
    sourceId = washingtonClaimSource(sourceId, env, versionFor);
    if (!sourceId) return publicRead ? json({amenities: null}) : fail(403, 'forbidden');
  }
  const token = publicRead ? undefined : req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!publicRead && !token) return fail(401, 'sign_in_required');
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return fail(503, 'service_unavailable');
  try {
    const client = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: token ? {Authorization: `Bearer ${token}`} : {}}});
    if (token) {
      const result = await client.auth.getUser(token);
      if (result.error) return !result.error.status || result.error.status >= 500 ? fail(503, 'service_unavailable') : fail(401, 'sign_in_required');
      const user = result.data?.user;
      if (!user || user.is_anonymous || !user.email_confirmed_at) return fail(401, 'sign_in_required');
    }
    if (publicRead) {
      const result = await client.rpc('rmg_guide_amenities_public_v1', {p_operation: 'profile',
        p_input: {jurisdiction: input.jurisdiction, sourceId}});
      if (result.error) return dbFailure(result.error);
      const profile = parsePublicProfile(result.data);
      return profile ? json(profile) : fail(503, 'service_unavailable');
    }
    const result = owner
      ? await client.rpc('rmg_guide_amenities_owner_v1', operation === 'owner_get'
        ? {p_operation: 'get', p_jurisdiction: input.jurisdiction, p_source_id: sourceId}
        : {p_operation: 'save', p_jurisdiction: input.jurisdiction, p_source_id: sourceId, p_request_id: input.requestId,
          p_expected_revision: input.expectedRevision, p_amenities: input.amenities})
      : await client.rpc('rmg_guide_amenities_admin_v1', operation === 'admin_get'
        ? {p_operation: 'get', p_claim_id: input.claimId} : {p_operation: 'clear', p_claim_id: input.claimId, p_request_id: input.requestId});
    if (result.error) return dbFailure(result.error);
    const state = parseOwnerState(result.data);
    if (!state) return fail(503, 'service_unavailable');
    // A replay of an earlier save returns the state as it is now; a fresh save must have produced a newer revision.
    if (operation === 'owner_save' && state.revision <= input.expectedRevision) return fail(409, 'conflict');
    if (!owner) {
      if (typeof result.data.claimId !== 'string' || result.data.claimId.toLowerCase() !== input.claimId.toLowerCase())
        return fail(503, 'service_unavailable');
      return json({claimId: result.data.claimId, ...state});
    }
    return json(state);
  } catch { return fail(503, 'service_unavailable'); }
}
