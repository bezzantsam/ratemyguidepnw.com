import {listingClient} from '../listing-suggestions/handler.mjs';
import {publicLinks, readOwnerLinks, readPremiumOwner, validBookingUrl} from './model.mjs';

const headers = {'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff'};
const json = (body, status = 200) => Response.json(body, {status, headers});
const fail = (status, error) => json({error}, status);
const unavailable = () => fail(503, 'premium_unavailable');

async function readInput(request) {
  if (request.method === 'GET') {
    const query = new URL(request.url).searchParams;
    const website = query.get('destination') === 'website';
    if (query.size !== (website ? 3 : 2) || !query.has('jurisdiction') || !query.has('sourceId')) return null;
    return {action:website ? 'public_links' : 'public', jurisdiction:query.get('jurisdiction'), sourceId:query.get('sourceId')};
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let body = '', size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) { await reader.cancel(); return null; }
    body += decoder.decode(value, {stream:true});
  }
  return JSON.parse(body + decoder.decode());
}

function validInput(input) {
  if (!input || !['public','get','save','public_links','get_links','save_link'].includes(input.action) ||
      !['OR','WA','US'].includes(input.jurisdiction) || typeof input.sourceId !== 'string' ||
      input.sourceId.length > 100 || !input.sourceId) return false;
  if (input.action === 'save') {
    return Object.keys(input).length === 4 && (input.bookingUrl === null || validBookingUrl(input.bookingUrl));
  }
  if (input.action === 'save_link') {
    return Object.keys(input).length === 5 && ['booking','website'].includes(input.kind) &&
      (input.url === null || validBookingUrl(input.url));
  }
  return Object.keys(input).length === 3;
}

function publicResult(data, redirect, action) {
  const pair = action === 'public_links';
  const links = pair ? publicLinks(data) : {bookingUrl:validBookingUrl(data) ? data : null};
  if (!redirect) return json(links);
  const url = pair ? links.websiteUrl : links.bookingUrl;
  if (!url) return new Response('This guide’s link is currently unavailable.', {status:404, headers});
  return new Response(null, {status:303, headers:{...headers, Location:url}});
}

export async function handlePremiumBooking(request, createClient, env, enabled, resolveSource) {
  const redirect = request.method === 'GET';
  if (!redirect && request.method !== 'POST') return fail(405, 'method_not_allowed');
  if (!redirect && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return fail(415, 'json_required');
  let input;
  try { input = await readInput(request); } catch { return fail(400, 'invalid_input'); }
  if (!validInput(input)) return fail(400, 'invalid_input');
  const isPublic = input.action === 'public' || input.action === 'public_links';
  if (!enabled) return isPublic ? publicResult(null, redirect, input.action) : unavailable();
  const token = isPublic ? null : request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!isPublic && !token) return fail(401, 'sign_in_required');
  try {
    const source = resolveSource(input.jurisdiction, input.sourceId);
    if (!source) return isPublic ? publicResult(null, redirect, input.action) : fail(403, 'forbidden');
    const db = listingClient(createClient, env, token);
    if (!db) return isPublic ? publicResult(null, redirect, input.action) : unavailable();
    const args = {p_jurisdiction:input.jurisdiction, p_source_id:source};
    if (isPublic) {
      const rpc = input.action === 'public_links' ? 'rmg_public_premium_links_v1' : 'rmg_public_premium_booking_v1';
      const {data, error} = await db.rpc(rpc, args);
      return publicResult(error ? null : data, redirect, input.action);
    }
    const {data:auth, error:authError} = await db.auth.getUser(token);
    if (authError && (!authError.status || authError.status >= 500)) return unavailable();
    if (authError || !auth?.user?.id || auth.user.is_anonymous || !auth.user.email_confirmed_at)
      return fail(401, 'sign_in_required');
    const links = input.action === 'get_links' || input.action === 'save_link';
    const {data, error} = links
      ? await db.rpc('rmg_premium_owner_links_v1', {...args,
          ...(input.action === 'save_link' ? {p_action:input.kind, p_url:input.url} : {p_action:'get'})})
      : await db.rpc('rmg_premium_owner_v1', {...args, p_action:input.action,
          ...(input.action === 'save' ? {p_booking_url:input.bookingUrl} : {})});
    if (error?.code === '42501') return fail(403, 'forbidden');
    if (error?.code === '22023') return fail(400, 'invalid_input');
    const owner = !error && (links ? readOwnerLinks(data) : readPremiumOwner(data));
    return owner ? json(owner) : unavailable();
  } catch { return isPublic ? publicResult(null, redirect, input.action) : unavailable(); }
}
