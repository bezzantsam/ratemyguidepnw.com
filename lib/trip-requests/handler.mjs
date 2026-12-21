// Trip requests (migration 69): the server handlers. Every dependency is passed in, so the same code runs under
// `node --test` with fakes.
//
//   handleTripRequest           POST /api/trip-requests            a visitor sends one request to one opted-in guide
//   handleTripRequestSettings   POST /api/trip-requests/settings   an approved owner reads or sets "Receive trip requests"
//   handleAdminTripRequests     POST /api/admin-trip-requests      site admins: requests and saved conversations
//   handleTripRequestJob        POST /api/private/trip-requests    scheduled: 24-hour reminder, 72-hour expiry
//   createAcceptingReader       which listings accept requests (public ids only), with a short cache
//
// Never logged or returned to a browser: the guide's email address. Never stored unless the visitor pressed Send:
// the visitor's name and email.
import {createHash, timingSafeEqual} from 'node:crypto';
import {alertAddress, alertSetting} from '../alert-env.mjs';
import {guideEmail, isUuid, listingKey, parseTripRequest, validListing} from './core.mjs';

export const MAX_BODY_BYTES = 8192;
export const IP_DAILY = 5;
const headers = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'};
const json = (status, body, extra = {}) => Response.json(body, {status, headers: {...headers, ...extra}});
const notFound = () => new Response(null, {status: 404, headers});
const truthy = value => typeof value === 'string' && /^(1|true|on|yes)$/i.test(value.trim());

/** Server flag. Off: every route here answers 404 and Guide Finder offers no trip requests. */
export const tripRequestsEnabled = env => truthy(env?.RMG_TRIP_REQUESTS_ENABLED);

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch { return false; }
}
function clientIp(headers_) {
  const forwarded = headers_.get('x-vercel-forwarded-for') ?? headers_.get('x-real-ip') ?? headers_.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || 'unknown';
}
async function readJson(request) {
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return {status: 415, error: 'unsupported_media_type'};
  let raw;
  try { raw = await request.text(); } catch { return {status: 400, error: 'bad_request'}; }
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return {status: 413, error: 'too_large'};
  try {
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body) ? {body} : {status: 400, error: 'bad_request'};
  } catch { return {status: 400, error: 'bad_request'}; }
}

/** Service-role RPC over plain fetch (the pattern of lib/site-visits.mjs). Resolves {data} or {error: {code, status}}. */
export function serviceRpc(env, fetcher = fetch, timeoutMs = 4000) {
  return async (name, args) => {
    const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
    if (!url || !key) return {error: {code: 'not_configured', status: 0}};
    try {
      const response = await fetcher(`${url}/rest/v1/rpc/${name}`, {
        method: 'POST', headers: {'content-type': 'application/json', accept: 'application/json', apikey: key, authorization: `Bearer ${key}`},
        body: JSON.stringify(args), signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) return {error: {code: typeof data?.code === 'string' ? data.code : 'http', status: response.status}};
      return {data};
    } catch { return {error: {code: 'unreachable', status: 0}}; }
  };
}

/** Mail settings by NAME: the trip-request values when set, else the alert sender the site already uses. */
export function mailSettings(env) {
  const from = alertAddress(alertSetting(env, 'RMG_TRIP_REQUEST_FROM') || alertSetting(env, 'RMG_REVIEW_ALERT_FROM'));
  const resendKey = alertSetting(env, 'RMG_TRIP_REQUEST_RESEND_API_KEY') || alertSetting(env, 'RMG_REVIEW_ALERT_RESEND_API_KEY');
  const live = env.VERCEL_ENV === 'production';
  const ready = Boolean(from) && /^[\x21-\x7e]{1,512}$/.test(resendKey);
  return {from, resendKey, live, ready};
}
const siteUrl = env => {
  const value = (env.NEXT_PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+$/i.test(value) ? value : 'https://rateyourguide.com';
};

/** One email through Resend. Resolves {ok: true, id} or {ok: false}. Nothing from the provider's reply is surfaced. */
export async function sendMail(settings, message, transport = fetch) {
  const to = alertAddress(message.to), replyTo = alertAddress(message.replyTo);
  if (!to || !replyTo || !settings.ready) return {ok: false};
  try {
    const response = await transport('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {Authorization: `Bearer ${settings.resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': message.idempotencyKey},
      body: JSON.stringify({from: settings.from.display, to: [to.address], reply_to: [replyTo.address], subject: message.subject, text: message.text}),
    });
    const data = await response.json().catch(() => null);
    return response.ok && typeof data?.id === 'string' && data.id.length <= 100 ? {ok: true, id: data.id} : {ok: false};
  } catch { return {ok: false}; }
}

/**
 * A visitor's request to one guide.
 * deps: {env, rpc(name, args), transport?, log?(line), limit?(ipHash) -> Promise<boolean>}
 * Replies: 200 {ok, status: 'sent' | 'held'}; 409 not_accepting; 429; 400 with the first bad field; 502 delivery_failed
 * (the request is saved; pressing Send again retries the same request).
 */
export async function handleTripRequest(request, deps) {
  const {env} = deps;
  if (!tripRequestsEnabled(env)) return notFound();
  if (request.method !== 'POST') return json(405, {error: 'method_not_allowed'});
  if (!sameOrigin(request)) return json(403, {error: 'forbidden'});
  const read = await readJson(request);
  if (!read.body) return json(read.status, {error: read.error});
  // A field people never see. A script that fills it gets the same answer as a real send, and nothing is stored.
  if (typeof read.body.website === 'string' && read.body.website.trim()) return json(200, {ok: true, status: 'sent'});
  const parsed = parseTripRequest(read.body);
  if (!parsed.ok) return json(400, {error: parsed.error, ...(parsed.field ? {field: parsed.field} : {})});
  const input = parsed.value;
  const log = outcome => deps.log?.(JSON.stringify({evt: 'trip_request', outcome, jurisdiction: input.listing.jurisdiction}));

  if (deps.limit) {
    const salt = alertSetting(env, 'GUIDE_FINDER_IP_SALT');
    const day = new Date(deps.now?.() ?? Date.now()).toISOString().slice(0, 10);
    const ipHash = createHash('sha256').update(`${salt}|${day}|${clientIp(request.headers)}`).digest('hex').slice(0, 32);
    let allowed = false;
    try { allowed = await deps.limit(ipHash); } catch { allowed = false; }
    if (!allowed) { log('rate_limited'); return json(429, {error: 'rate_limited'}, {'retry-after': '3600'}); }
  }

  const saved = await deps.rpc('rmg_trip_inquiry_submit_v1', {
    p_request_id: input.requestId, p_jurisdiction: input.listing.jurisdiction, p_source_id: input.listing.sourceId,
    p_guide_name: input.guideName, p_profile_path: input.profilePath, p_details: input.details,
    p_customer_name: input.customer.name, p_customer_email: input.customer.email, p_conversation_id: input.conversationId ?? null,
  });
  if (saved.error) {
    const code = saved.error.code;
    log(code === 'P0002' ? 'not_accepting' : code === 'P4290' ? 'limit' : 'unavailable');
    return code === 'P0002' ? json(409, {error: 'not_accepting'})
      : code === 'P4290' ? json(429, {error: 'rate_limited'}, {'retry-after': '3600'})
        : code === '22023' ? json(400, {error: 'bad_request'}) : json(503, {error: 'service_unavailable'});
  }
  const row = saved.data;
  if (!row || !isUuid(row.id)) return json(503, {error: 'service_unavailable'});
  // The same press seen again after it was delivered (or parked): nothing more to do.
  if (row.status === 'sent' || row.status === 'held' || row.status === 'expired') return json(200, {ok: true, status: row.status === 'held' ? 'held' : 'sent'});
  if (typeof row.guideEmail !== 'string' || !row.guideEmail) { log('not_accepting'); return json(409, {error: 'not_accepting'}); }

  const settings = mailSettings(env);
  // Preview and local builds never email a guide: the request is parked for an admin to see.
  if (!settings.live || !settings.ready) {
    await deps.rpc('rmg_trip_inquiry_mark_v1', {p_id: row.id, p_status: 'held', p_email_id: null});
    log('held');
    return json(200, {ok: true, status: 'held'});
  }
  const mail = guideEmail({guideName: input.guideName, customerName: input.customer.name, customerEmail: input.customer.email,
    details: input.details, profileUrl: siteUrl(env) + input.profilePath});
  const sent = await sendMail(settings, {to: row.guideEmail, replyTo: input.customer.email, subject: mail.subject, text: mail.text,
    idempotencyKey: `trip-request/${row.id}`}, deps.transport);
  await deps.rpc('rmg_trip_inquiry_mark_v1', {p_id: row.id, p_status: sent.ok ? 'sent' : 'failed', p_email_id: sent.ok ? sent.id : null});
  log(sent.ok ? 'sent' : 'failed');
  return sent.ok ? json(200, {ok: true, status: 'sent'}) : json(502, {error: 'delivery_failed'});
}

function userClient(request, createClient, env) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return {fail: json(401, {error: 'sign_in_required'})};
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return {fail: json(503, {error: 'service_unavailable'})};
  return {client: createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
    global: {headers: {Authorization: `Bearer ${token}`}}})};
}
const rpcFailure = error => error.code === '42501' ? json(403, {error: 'not_authorized'})
  : error.code === 'P0002' ? json(404, {error: 'listing_unavailable'})
    : error.code === '22023' ? json(400, {error: 'bad_request'})
      : error.code === 'PGRST202' || error.code === '42883' ? json(503, {error: 'not_installed'}) : json(503, {error: 'service_unavailable'});

/**
 * The owner's switch. Body: {jurisdiction, sourceId, accepts?}. sourceId is the CLAIM source (Washington:
 * wa-NNN@claim:<sha256>), the same id the other owner editors send. The database checks the approved claim.
 * Reply: {accepts, deliverTo, live}. deliverTo is the signed-in owner's own address.
 */
export async function handleTripRequestSettings(request, createClient, env) {
  if (!tripRequestsEnabled(env)) return notFound();
  if (request.method !== 'POST') return json(405, {error: 'method_not_allowed'});
  if (!sameOrigin(request)) return json(403, {error: 'forbidden'});
  const read = await readJson(request);
  if (!read.body) return json(read.status, {error: read.error});
  const {jurisdiction, sourceId, accepts} = read.body;
  const claimForm = jurisdiction === 'WA' ? typeof sourceId === 'string' && /^wa-[0-9]{3,9}@claim:[0-9a-f]{64}$/.test(sourceId) : validListing({jurisdiction, sourceId});
  if (!claimForm || (accepts !== undefined && typeof accepts !== 'boolean')) return json(400, {error: 'bad_request'});
  const {client, fail} = userClient(request, createClient, env);
  if (fail) return fail;
  try {
    const r = await client.rpc('rmg_trip_request_settings_v1', {p_operation: accepts === undefined ? 'get' : 'set',
      p_jurisdiction: jurisdiction, p_source_id: sourceId, p_accepts: accepts ?? null});
    if (r.error) return rpcFailure(r.error);
    const d = r.data;
    if (!d || typeof d.accepts !== 'boolean') return json(503, {error: 'service_unavailable'});
    return json(200, {accepts: d.accepts, live: d.live === true, deliverTo: typeof d.deliverTo === 'string' ? d.deliverTo.slice(0, 254) : ''});
  } catch { return json(503, {error: 'service_unavailable'}); }
}

const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : null;
/** Site admins: the latest requests and conversations. The database refuses anyone else (42501). */
export async function handleAdminTripRequests(request, createClient, env) {
  if (request.method !== 'POST') return json(405, {error: 'method_not_allowed'});
  const {client, fail} = userClient(request, createClient, env);
  if (fail) return fail;
  try {
    const [inq, conv] = await Promise.all([client.rpc('rmg_admin_trip_inquiries_v1', {p_limit: 100}), client.rpc('rmg_admin_guide_finder_conversations_v1', {p_limit: 50})]);
    if (inq.error) return rpcFailure(inq.error);
    if (conv.error) return rpcFailure(conv.error);
    const inquiries = (Array.isArray(inq.data?.inquiries) ? inq.data.inquiries : []).slice(0, 200).map(row => ({
      id: text(row.id, 40), createdAt: text(row.createdAt, 40), status: text(row.status, 20), guideName: text(row.guideName, 160),
      profilePath: text(row.profilePath, 200), customerName: text(row.customerName, 100), customerEmail: text(row.customerEmail, 254),
      sentAt: text(row.sentAt, 40), remindedAt: text(row.remindedAt, 40), conversationId: text(row.conversationId, 40),
      details: row.details && typeof row.details === 'object' ? row.details : {},
    }));
    const conversations = (Array.isArray(conv.data?.conversations) ? conv.data.conversations : []).slice(0, 200).map(row => ({
      id: text(row.id, 40), updatedAt: text(row.updatedAt, 40), path: text(row.path, 200),
      turns: (Array.isArray(row.turns) ? row.turns : []).slice(0, 40).map(turn => ({
        at: text(turn?.at, 40), question: text(turn?.question, 400), answer: text(turn?.answer, 4000), mode: text(turn?.mode, 20),
        cards: (Array.isArray(turn?.cards) ? turn.cards : []).slice(0, 8).map(card => text(card, 200)).filter(Boolean),
      })),
    }));
    return json(200, {accepting: Number.isInteger(inq.data?.accepting) ? inq.data.accepting : 0, inquiries, conversations});
  } catch { return json(503, {error: 'service_unavailable'}); }
}

/** The scheduled job: expire old requests and send each guide at most one reminder. 204 on success. */
export async function handleTripRequestJob(request, deps) {
  const {env} = deps;
  if (!tripRequestsEnabled(env)) return notFound();
  const secret = alertSetting(env, 'RMG_REVIEW_ALERT_JOB_SECRET');
  const given = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1] ?? '';
  const a = Buffer.from(createHash('sha256').update(secret).digest()), b = Buffer.from(createHash('sha256').update(given).digest());
  if (!secret || secret.length < 32 || !timingSafeEqual(a, b)) return notFound();
  if (request.method !== 'POST') return json(405, {error: 'method_not_allowed'});
  const due = await deps.rpc('rmg_trip_inquiries_due_v1', {});
  if (due.error) return json(503, {error: 'service_unavailable'});
  const settings = mailSettings(env);
  let sent = 0;
  if (settings.live && settings.ready) {
    for (const row of (Array.isArray(due.data?.reminders) ? due.data.reminders : []).slice(0, 25)) {
      if (!isUuid(row?.id) || typeof row.guideEmail !== 'string' || !row.details) continue;
      const mail = guideEmail({guideName: row.guideName, customerName: row.customerName, customerEmail: row.customerEmail,
        details: row.details, profileUrl: siteUrl(env) + row.profilePath, reminder: true});
      const result = await sendMail(settings, {to: row.guideEmail, replyTo: row.customerEmail, subject: mail.subject, text: mail.text,
        idempotencyKey: `trip-request-reminder/${row.id}`}, deps.transport);
      if (result.ok) sent += 1;
    }
  }
  deps.log?.(JSON.stringify({evt: 'trip_request_job', reminders: sent}));
  return new Response(null, {status: 204, headers});
}

/**
 * Which listings accept trip requests, as a Set of "J:sourceId" (public ids). Cached briefly; any failure, the flag
 * off or migration 69 not installed means the empty set, so nothing is offered.
 */
export function createAcceptingReader(env, {fetcher = fetch, ttlMs = 60_000, now = () => Date.now()} = {}) {
  let cache;
  return async function accepting() {
    if (!tripRequestsEnabled(env())) return new Set();
    if (cache && now() - cache.at < ttlMs) return cache.value;
    const url = (env().NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, ''), key = (env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
    let value = new Set();
    if (url && key) {
      try {
        const response = await fetcher(`${url}/rest/v1/rpc/rmg_trip_request_listings_v1`, {method: 'POST',
          headers: {'content-type': 'application/json', accept: 'application/json', apikey: key, authorization: `Bearer ${key}`}, body: '{}', signal: AbortSignal.timeout(1500)});
        const data = response.ok ? await response.json().catch(() => null) : null;
        if (Array.isArray(data?.listings)) value = new Set(data.listings.slice(0, 5000).filter(validListing).map(listingKey));
      } catch { /* empty set */ }
    }
    cache = {at: now(), value};
    return value;
  };
}
