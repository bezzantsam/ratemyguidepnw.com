// Patch 49: first-party visit counting for the admin Pulse bar. No cookies, no IP, no user agent, no path and no user id
// is ever stored or forwarded: the browser keeps a per-tab sessionStorage flag, and the database keeps two integers per
// day (rmg_private.site_visits_daily, migration 49). The increment function is callable with the service-role key only.

/** Requests from crawlers, link previews, monitors and headless browsers are never counted. */
export const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime|monitor|curl\/|wget|python-|httpclient|okhttp|go-http|java\/|axios|node-fetch|undici|facebookexternalhit|embedly|whatsapp|phantom|puppeteer|playwright|selenium|scrapy|validator/i;
/** One visit and at most this many page views per request (the database caps the same). */
export const MAX_PAGES_PER_REQUEST = 50;
export const VISIT_RPC = 'rmg_site_visit_add_v1';
export const VISIT_STORAGE_KEY = 'ryg-visit';

/** Admin and API paths are never counted (the owner's own checking would inflate the numbers). */
export function countablePath(path) {
  if (typeof path !== 'string' || path.length > 300 || !path.startsWith('/') || path.startsWith('//')) return false;
  const bare = path.split(/[?#]/)[0].toLowerCase();
  return !/^\/(?:admin|api)(?:\/|$)/.test(bare);
}

export function isBot(userAgent) {
  return typeof userAgent !== 'string' || userAgent.trim().length < 8 || BOT_UA.test(userAgent);
}

/** Prefetches and previews (browser, Next router, Firefox) are not visits. */
export function isPrefetch(headers) {
  const purpose = [headers.get('purpose'), headers.get('sec-purpose'), headers.get('x-purpose'), headers.get('x-moz')].filter(Boolean).join(' ');
  return /prefetch|preview|prerender/i.test(purpose) || headers.has('next-router-prefetch');
}

const reply = (status, outcome) => new Response(null, {status, headers: {'Cache-Control': 'private, no-store', 'X-Visit': outcome}});

/**
 * POST {p: path, v: 0|1, n: page views}. Always answers without a body and never 500s: 403 for a bot, 405 for another
 * method, 204 otherwise (X-Visit says counted / skipped:<why> / unavailable). Only {p_visits, p_pageviews} reach the DB.
 */
export async function handleVisit(req, env, fetcher = fetch) {
  try {
    if (req.method !== 'POST') return reply(405, 'skipped:method');
    if (isBot(req.headers.get('user-agent'))) return reply(403, 'skipped:bot');
    if (isPrefetch(req.headers)) return reply(204, 'skipped:prefetch');
    const site = req.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return reply(204, 'skipped:cross-site');
    const origin = req.headers.get('origin'), host = req.headers.get('host');
    if (origin && host) { try { if (new URL(origin).host !== host) return reply(204, 'skipped:cross-site'); } catch { return reply(204, 'skipped:cross-site'); } }
    const text = await req.text();
    if (text.length > 512) return reply(204, 'skipped:invalid');
    let body;
    try { body = JSON.parse(text); } catch { return reply(204, 'skipped:invalid'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(204, 'skipped:invalid');
    if (!countablePath(body.p)) return reply(204, 'skipped:path');
    const visits = body.v === 1 ? 1 : 0;
    const pages = Number.isInteger(body.n) ? Math.min(Math.max(body.n, 0), MAX_PAGES_PER_REQUEST) : 0;
    if (!visits && !pages) return reply(204, 'skipped:empty');
    const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
    if (!url || !key) return reply(204, 'unavailable');
    const response = await fetcher(`${url}/rest/v1/rpc/${VISIT_RPC}`, {
      method: 'POST',
      headers: {'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}`},
      body: JSON.stringify({p_visits: visits, p_pageviews: pages}),
      signal: AbortSignal.timeout(1500),
    });
    // Migration 49 not applied yet (404 / PGRST202) or any database problem: the visitor never notices.
    return reply(204, response.ok ? 'counted' : 'unavailable');
  } catch {
    return reply(204, 'unavailable');
  }
}

// ---- Browser side (components/VisitBeacon.tsx). `storage` is sessionStorage: per tab, gone when the tab closes. ----

function readState(storage) {
  try { const s = JSON.parse(storage.getItem(VISIT_STORAGE_KEY) ?? 'null'); return s && typeof s === 'object' ? s : null; } catch { return null; }
}
function writeState(storage, state) {
  try { storage.setItem(VISIT_STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full or blocked: skip */ }
}

/** The visitor's own calendar day, YYYY-MM-DD. */
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Called on every page view. Returns the one request to send (the first countable page of this tab's session on this
 * day) or null. Later pages of the same session-day only add to a pending page-view count, flushed by flushPending().
 */
export function beaconStep(storage, path, today) {
  if (!countablePath(path)) return null;
  const state = readState(storage);
  if (!state || state.day !== today) {
    writeState(storage, {day: today, pending: 0, path});
    return {p: path, v: 1, n: 1};
  }
  writeState(storage, {...state, pending: Math.min((Number(state.pending) || 0) + 1, MAX_PAGES_PER_REQUEST), path});
  return null;
}

/** When the tab is hidden: the pending page views (never a visit), then the count resets. */
export function flushPending(storage) {
  const state = readState(storage);
  const pending = Math.min(Number(state?.pending) || 0, MAX_PAGES_PER_REQUEST);
  if (!state || pending < 1 || !countablePath(state.path)) return null;
  writeState(storage, {...state, pending: 0});
  return {p: state.path, v: 0, n: pending};
}
