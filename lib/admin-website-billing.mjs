// Read-only website billing snapshot for /admin. rmg_admin_website_billing_v1 is site-admin-only
// in the database and is read with the admin's own token (same pattern as the Pulse bar).
import {premiumMode} from './guide-premium/deployment.mjs';
import {isBilling, isPlan} from './website-plans/plans.mjs';

const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const fail = (status, error) => Response.json({error}, {status, headers});
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const statuses = new Set(['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused']);
const requestStatuses = new Set(['new', 'contacted', 'building', 'live', 'closed']);
const attentionStatuses = new Set(['past_due', 'unpaid', 'paused', 'incomplete', 'incomplete_expired', 'canceled']);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null;
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;

/** Live Stripe rows on production; test rows otherwise. Checkout's own mode gate is reused when it is configured. */
export function billingLiveMode(env) {
  const mode = premiumMode(env);
  if (mode === 'live') return true;
  if (mode === 'test') return false;
  return env?.VERCEL_ENV === 'production' || env?.NEXT_PUBLIC_SITE_URL === 'https://rateyourguide.com'
    || env?.NEXT_PUBLIC_SITE_URL === 'https://rateyourguide.com/';
}

export function needsAttention(row) {
  if (!row) return false;
  if (attentionStatuses.has(row.status)) return true;
  return row.active !== true;
}

export function parseBilling(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.liveMode !== 'boolean') return null;
  const cap = count(raw.founding?.cap), used = count(raw.founding?.used), left = count(raw.founding?.left);
  if (cap === null || used === null || left === null || left !== Math.max(cap - used, 0)) return null;
  if (!Array.isArray(raw.subscriptions) || raw.subscriptions.length > 200) return null;
  const subscriptions = [];
  for (const row of raw.subscriptions) {
    if (!row || typeof row !== 'object' || !uuid.test(row.id ?? '') || !isPlan(row.plan) || !isBilling(row.billing)
      || !statuses.has(row.status) || !requestStatuses.has(row.requestStatus) || typeof row.businessName !== 'string'
      || row.businessName.length < 1 || row.businessName.length > 120) return null;
    subscriptions.push({
      id: row.id,
      businessName: row.businessName,
      state: text(row.state, 2),
      requestStatus: row.requestStatus,
      plan: row.plan,
      billing: row.billing,
      status: row.status,
      active: row.active === true,
      terminal: row.terminal === true,
      currentPeriodEnd: stamp(row.currentPeriodEnd),
      paidAt: stamp(row.paidAt),
      foundingGuide: row.foundingGuide === true,
      email: text(row.email, 320),
    });
  }
  return {liveMode: raw.liveMode, founding: {cap, used, left}, subscriptions};
}

export function splitSubscriptions(subscriptions) {
  const attention = [], active = [];
  for (const row of subscriptions) (needsAttention(row) ? attention : active).push(row);
  return {attention, active};
}

/** POST (bearer token). 401 / 403 / 400 / 503 (not_installed when migration 71 is not applied). */
export async function handleAdminWebsiteBilling(req, createClient, env) {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401, 'sign_in_required');
  try {
    const body = await req.text();
    if (body.length > 200) return fail(400, 'invalid_input');
    if (body.trim()) {
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length) return fail(400, 'invalid_input');
    }
  } catch { return fail(400, 'invalid_input'); }
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return fail(503, 'service_unavailable');
  try {
    const client = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: {Authorization: `Bearer ${token}`}}});
    const liveMode = billingLiveMode(env);
    const result = await client.rpc('rmg_admin_website_billing_v1', {p_live_mode: liveMode});
    if (result.error) return result.error.code === '42501' ? fail(403, 'not_authorized')
      : result.error.code === 'PGRST202' || result.error.code === '42883' ? fail(503, 'not_installed')
        : result.error.code === '22023' ? fail(400, 'invalid_input') : fail(503, 'service_unavailable');
    const billing = parseBilling(result.data);
    return billing ? Response.json({billing}, {headers}) : fail(503, 'service_unavailable');
  } catch {
    return fail(503, 'service_unavailable');
  }
}
