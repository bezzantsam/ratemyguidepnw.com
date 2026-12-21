import {listingClient, readListingJson} from '../listing-suggestions/handler.mjs';

const respond = (body, status = 200) => Response.json(body, {
  status, headers: {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'},
});
const fail = (status, error) => respond({error}, status);
const invalid = () => fail(400, 'invalid_input');
const unavailable = () => fail(503, 'service_unavailable');

export async function handleProfileVerification(request, createClient, env, hasListing) {
  const query = new URL(request.url).searchParams;
  const write = request.method === 'POST';
  const capability = request.method === 'GET' && query.size === 1 && query.get('capability') === '1';
  let input;
  if (write) {
    if (query.size) return invalid();
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return fail(415, 'json_required');
    try { input = await readListingJson(request); } catch { return invalid(); }
    if (!input || Object.keys(input).length !== 3 || typeof input.confirmed !== 'boolean') return invalid();
  } else if (request.method !== 'GET') {
    return fail(405, 'method_not_allowed');
  } else if (!capability) {
    if (query.size !== 2) return invalid();
    input = Object.fromEntries(query);
  }
  if (!capability) {
    if (!['OR', 'WA', 'US'].includes(input.jurisdiction) || typeof input.sourceId !== 'string' ||
      !input.sourceId || input.sourceId.length > 100) return invalid();
    if (!hasListing(input.jurisdiction, input.sourceId)) return fail(404, 'not_found');
  }

  const isPrivate = write || capability;
  const token = isPrivate ? request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1] : null;
  if (isPrivate && !token) return fail(401, 'sign_in_required');
  try {
    const client = listingClient(createClient, env, token);
    if (!client) return unavailable();
    if (isPrivate) {
      const {data, error} = await client.auth.getUser(token);
      if (error && (!error.status || error.status >= 500)) return unavailable();
      if (error || !data?.user?.id || data.user.is_anonymous || !data.user.email_confirmed_at)
        return fail(401, 'sign_in_required');
    }
    const args = capability ? {} : {p_jurisdiction: input.jurisdiction, p_source_id: input.sourceId};
    if (write) args.p_confirmed = input.confirmed;
    const rpc = capability ? 'rmg_profile_verifier_v1' : write ? 'rmg_set_profile_verification_v1' : 'rmg_profile_verification_v1';
    const {data, error} = await client.rpc(rpc, args);
    if (error?.code === '42501' && isPrivate) return fail(403, 'forbidden');
    if (error?.code === 'P0002') return fail(404, 'not_found');
    if (error || typeof data !== 'boolean' || (write && data !== input.confirmed)) return unavailable();
    return respond(capability ? {canVerify: data} : {confirmed: data});
  } catch { return unavailable(); }
}
