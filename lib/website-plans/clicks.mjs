// Patch 71: clicks on the links to /guide-websites, counted separately for each placement. Same privacy rule as the visit
// counter (patch 49): only a number per day and placement is stored. No IP, user agent, page path, cookie or user id.
// Patch 73 adds two counts for the paid ad: visits that arrive on AD_LINK, and website requests sent after such a visit.
import {isBot, isPrefetch} from '../site-visits.mjs';

export const WEBSITE_OFFER_PATH = '/guide-websites';
/** The placements, in the order the admin page lists them. Migration 73 accepts exactly these ids. */
export const OFFER_PLACEMENTS = Object.freeze([
  Object.freeze({id: 'header', label: 'Header'}),
  Object.freeze({id: 'home', label: 'Homepage band'}),
  Object.freeze({id: 'for-guides', label: 'Claim page card'}),
  Object.freeze({id: 'claim', label: 'After a claim'}),
  Object.freeze({id: 'ad', label: 'Visits from the ad'}),
  Object.freeze({id: 'ad-request', label: 'Requests after an ad visit'}),
]);
export const CLICK_RPC = 'rmg_website_offer_click_v1';
export const CLICK_REPORT_RPC = 'rmg_website_offer_clicks_v1';
export const isPlacement = value => OFFER_PLACEMENTS.some(item => item.id === value);

const reply = (status, outcome) => new Response(null, {status, headers: {'Cache-Control': 'private, no-store', 'X-Click': outcome}});

/** POST {from}. The visitor never waits for this and never sees a problem with it. */
export async function handleOfferClick(req, env, fetcher = fetch) {
  try {
    if (req.method !== 'POST') return reply(405, 'skipped:method');
    if (isBot(req.headers.get('user-agent'))) return reply(403, 'skipped:bot');
    if (isPrefetch(req.headers)) return reply(204, 'skipped:prefetch');
    const site = req.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return reply(204, 'skipped:cross-site');
    const origin = req.headers.get('origin'), host = req.headers.get('host');
    if (origin && host) { try { if (new URL(origin).host !== host) return reply(204, 'skipped:cross-site'); } catch { return reply(204, 'skipped:cross-site'); } }
    const text = await req.text();
    if (text.length > 100) return reply(204, 'skipped:invalid');
    let body;
    try { body = JSON.parse(text); } catch { return reply(204, 'skipped:invalid'); }
    if (!body || typeof body !== 'object' || !isPlacement(body.from)) return reply(204, 'skipped:invalid');
    const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
    if (!url || !key) return reply(204, 'unavailable');
    const response = await fetcher(`${url}/rest/v1/rpc/${CLICK_RPC}`, {
      method: 'POST',
      headers: {'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}`},
      body: JSON.stringify({p_placement: body.from}),
      signal: AbortSignal.timeout(1500),
    });
    return reply(204, response.ok ? 'counted' : 'unavailable');
  } catch {
    return reply(204, 'unavailable');
  }
}

/** The admin report: {placement: {today, last7, last30}} for every placement, or null when it cannot be read. */
export function parseOfferClicks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const {id} of OFFER_PLACEMENTS) {
    const row = raw[id], values = [row?.today, row?.last7, row?.last30];
    if (!values.every(value => Number.isSafeInteger(value) && value >= 0)) return null;
    out[id] = {today: row.today, last7: row.last7, last30: row.last30};
  }
  return out;
}
