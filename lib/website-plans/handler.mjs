import {isBilling, isOpenPlan, isPlan, isStateCode} from './plans.mjs';
import {foundingSpots} from './founding.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const statuses = ['new','contacted','building','live','closed'];
const subscriptionStatuses = ['incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused'];
const json = (value, status = 200) =>
  Response.json(value, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
const fail = (status, error) => json({error}, status);
const unavailable = () => fail(503, 'service_unavailable');

export function text(value, max, min = 0, multiline = false) {
  if (value == null || value === '') return min ? undefined : null;
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  const size = Array.from(t).length;
  // C0/C1 controls and bidirectional overrides; the database CHECKs reject the same set.
  const bad = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
    : /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
  if (size < min || size > max || bad.test(t)) return undefined;
  return t || (min ? undefined : null);
}

export function websiteUrl(value) {
  const t = text(value, 500);
  if (!t) return t;
  if (!/^https?:\/\/[^\s<>"\\]+$/i.test(t)) return undefined;
  try {
    const url = new URL(t);
    return !url.username && !url.password ? t : undefined;
  } catch { return undefined; }
}

export function phone(value) {
  const t = text(value, 30);
  if (!t) return t;
  return /^[0-9+(). -]{7,30}$/.test(t) && (t.match(/[0-9]/g) ?? []).length >= 7 ? t : undefined;
}

function dbFailure(error) {
  switch (error?.code) {
    case '42501': return fail(403, 'forbidden');
    case '22023': case '22P02': case '23514': return fail(400, 'invalid_input');
    case 'P0002': return fail(404, 'not_found');
    case 'P4090': case '23505': return fail(409, 'conflict');
    case 'P5030': return fail(503, 'paused');
    case 'P4290': return fail(429, 'rate_limited');
    default: return unavailable();
  }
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
    if (size > 8192) { await reader.cancel(); return null; }
    out += decoder.decode(value, {stream: true});
  }
  return JSON.parse(out + decoder.decode());
}

const only = (input, keys) => Object.keys(input).every(key => key === 'operation' || keys.includes(key));

export function parseSubmission(input) {
  if (!only(input, ['requestId','plan','billing','businessName','state','currentWebsite','phone','notes'])) return null;
  const businessName = text(input.businessName, 120, 2), currentWebsite = websiteUrl(input.currentWebsite),
    tel = phone(input.phone), notes = text(input.notes, 1000, 0, true);
  if (!uuid.test(input.requestId ?? '') || !isOpenPlan(input.plan) || !isBilling(input.billing) || !businessName ||
    !isStateCode(input.state) || currentWebsite === undefined || tel === undefined || notes === undefined) return null;
  return {p_request_id: input.requestId, p_plan: input.plan, p_billing: input.billing, p_business_name: businessName,
    p_state: input.state, p_current_website: currentWebsite, p_phone: tel, p_notes: notes};
}

function queueItem(row) {
  if (!row || !uuid.test(row.id ?? '') || !isPlan(row.plan) || !isBilling(row.billing) || !statuses.includes(row.status) ||
    !isStateCode(row.state) || typeof row.businessName !== 'string' || typeof row.createdAt !== 'string') return null;
  const site = websiteUrl(row.currentWebsite);
  // Migration 26 adds the open checkout offer and the recorded subscription state; 29 adds the founding guide flag.
  const offer = row.offer && isPlan(row.offer.plan) && isBilling(row.offer.billing) && typeof row.offer.expiresAt === 'string'
    ? {plan: row.offer.plan, billing: row.offer.billing, expiresAt: row.offer.expiresAt} : null;
  return {id: row.id, plan: row.plan, billing: row.billing, businessName: row.businessName, state: row.state,
    currentWebsite: site ?? null, phone: typeof row.phone === 'string' ? row.phone : null,
    notes: typeof row.notes === 'string' ? row.notes : null, email: typeof row.email === 'string' ? row.email : null,
    status: row.status, createdAt: row.createdAt, offer,
    subscriptionStatus: subscriptionStatuses.includes(row.subscriptionStatus) ? row.subscriptionStatus : null,
    subscriptionActive: row.subscriptionActive === true, foundingGuide: row.foundingGuide === true};
}

// `submitted` runs after a request is saved (the owner's email alert); its failure never fails the request.
export async function handleWebsiteRequests(req, createClient, env, {submitted} = {}) {
  try {
    if (req.method !== 'POST') return fail(405, 'method_not_allowed');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415, 'json_required');
    const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) return fail(401, 'sign_in_required');
    let input;
    try { input = await readJson(req); } catch { return fail(400, 'invalid_input'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'invalid_input');
    const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!key || !env.NEXT_PUBLIC_SUPABASE_URL) return unavailable();
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, key, {
      auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: {Authorization: 'Bearer ' + token}},
    });
    const auth = await client.auth.getUser(token);
    if (auth.error?.status >= 500 || (auth.error && !auth.error.status)) return unavailable();
    const user = auth.data?.user;
    if (auth.error || !user || user.is_anonymous || !user.email_confirmed_at) return fail(401, 'sign_in_required');

    if (input.operation === 'submit') {
      const args = parseSubmission(input);
      if (!args) return fail(400, 'invalid_input');
      const {data, error} = await client.rpc('rmg_website_request_v1', args);
      if (error) return dbFailure(error);
      if (!uuid.test(data?.id ?? '') || data.status !== 'new') return unavailable();
      try {
        submitted?.({id: data.id, plan: args.p_plan, billing: args.p_billing, businessName: args.p_business_name, state: args.p_state,
          currentWebsite: args.p_current_website, phone: args.p_phone, notes: args.p_notes, email: user.email ?? null});
      } catch { /* The request is saved; the admin queue still shows it. */ }
      return json({id: data.id, status: 'new'});
    }
    // Patch 38: the claim form's website offer shows the live founding-spots count (null hides the founding line).
    if (input.operation === 'founding_spots') {
      if (!only(input, [])) return fail(400, 'invalid_input');
      return json({spots: await foundingSpots({createClient, env})});
    }
    if (input.operation === 'queue') {
      const {limit = 25, offset = 0} = input;
      if (!only(input, ['limit','offset']) || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isInteger(offset) || offset < 0 || offset > 10000) return fail(400, 'invalid_input');
      const {data, error} = await client.rpc('rmg_website_request_queue_v1', {p_limit: limit, p_offset: offset});
      if (error) return dbFailure(error);
      if (!Array.isArray(data) || data.length > limit) return unavailable();
      const items = data.map(queueItem);
      if (items.some(item => !item)) return unavailable();
      return json({items});
    }
    if (input.operation === 'status') {
      if (!only(input, ['id','status']) || !uuid.test(input.id ?? '') || !statuses.includes(input.status)) return fail(400, 'invalid_input');
      const {data, error} = await client.rpc('rmg_website_request_status_v1', {p_id: input.id, p_status: input.status});
      if (error) return dbFailure(error);
      if (data?.id !== input.id || data.status !== input.status) return unavailable();
      return json({id: data.id, status: data.status});
    }
    return fail(400, 'invalid_input');
  } catch { return unavailable(); }
}
