// Patch 49: the admin Pulse bar's data. rmg_admin_pulse_v1 (migration 49) is site-admin-only in the database; the
// route reads it with the signed-in admin's own token (same pattern as the claim alert status, patch 40).
import {CLICK_REPORT_RPC, parseOfferClicks} from './website-plans/clicks.mjs';

const QUEUE_IDS = ['claim', 'review', 'revision', 'report', 'suggestions', 'trips', 'photos', 'websites'];
const day = /^\d{4}-\d{2}-\d{2}$/;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : null;
const headers = {'Cache-Control': 'private, no-store'};
const fail = (status, error) => Response.json({error}, {status, headers});

/** Plain validated fields only; anything unexpected is dropped. Returns null when the shape is unusable. */
export function parsePulse(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.today !== 'string' || !day.test(raw.today)) return null;
  const queues = {};
  for (const id of QUEUE_IDS) {
    const q = raw.queues?.[id], pending = count(q?.pending), fresh = count(q?.new);
    if (pending !== null) queues[id] = {pending, new: fresh === null ? 0 : Math.min(fresh, pending)};
  }
  const since = typeof raw.since === 'string' && Number.isFinite(Date.parse(raw.since)) ? new Date(Date.parse(raw.since)).toISOString() : null;
  const published = count(raw.reviews?.published), week = count(raw.reviews?.week), newReviews = count(raw.reviews?.new);
  const visits = Array.isArray(raw.visits) ? raw.visits.flatMap(row => Array.isArray(row) && typeof row[0] === 'string' && day.test(row[0])
    && count(row[1]) !== null && count(row[2]) !== null ? [[row[0], count(row[1]), count(row[2])]] : []) : [];
  return {
    today: raw.today, since, queues,
    reviews: published === null ? null : {published, week: week ?? 0, new: newReviews ?? 0},
    visits,
    countingSince: typeof raw.countingSince === 'string' && day.test(raw.countingSince) ? raw.countingSince : null,
  };
}

const dayNumber = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);
const isoDay = n => new Date(n * 86400000).toISOString().slice(0, 10);

/** Today, last 7 and 30 days (today included), % change of the last 7 days vs the 7 before, and a 14-day series. */
export function visitStats(series, today) {
  const t = dayNumber(today), byDay = new Map(series.map(([d, v, p]) => [dayNumber(d), {visits: v, pages: p}]));
  const sum = (from, to, key = 'visits') => { let s = 0; for (let d = from; d <= to; d++) s += byDay.get(d)?.[key] ?? 0; return s; };
  const last7 = sum(t - 6, t), previous7 = sum(t - 13, t - 7);
  return {
    today: sum(t, t), last7, last30: sum(t - 29, t), previous7, pages7: sum(t - 6, t, 'pages'),
    change: previous7 > 0 ? Math.round((last7 - previous7) / previous7 * 100) : null,
    spark: Array.from({length: 14}, (_, i) => ({day: isoDay(t - 13 + i), visits: byDay.get(t - 13 + i)?.visits ?? 0})),
  };
}

/** SVG polyline points for the sparkline, in a width x height box with 2px padding. */
export function sparkPoints(values, width = 112, height = 28) {
  if (!values.length) return '';
  const max = Math.max(1, ...values), step = values.length > 1 ? (width - 4) / (values.length - 1) : 0;
  return values.map((v, i) => `${(2 + i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(' ');
}

/** "+12% vs previous 7 days" / "-5% ..." / "no earlier week to compare". */
export function changeText(change) {
  if (change === null) return 'no earlier week to compare yet';
  return `${change > 0 ? '+' : change < 0 ? '−' : '±'}${Math.abs(change)}% vs previous 7 days`;
}

/** "Dec 9, 2026" from YYYY-MM-DD, independent of the viewer's time zone. */
export function shortDate(iso) {
  return day.test(iso ?? '') ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}) : '';
}

/** POST (bearer token, optional {markSeen:false}). 401 / 403 / 400 / 503 (not_installed when migration 49 is not applied). */
export async function handleAdminPulse(req, createClient, env) {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401, 'sign_in_required');
  let markSeen = true;
  try {
    const text = await req.text();
    if (text.length > 200) return fail(400, 'invalid_input');
    if (text.trim()) {
      const body = JSON.parse(text);
      if (!body || typeof body !== 'object' || Object.keys(body).some(k => k !== 'markSeen') || (body.markSeen !== undefined && typeof body.markSeen !== 'boolean'))
        return fail(400, 'invalid_input');
      markSeen = body.markSeen !== false;
    }
  } catch { return fail(400, 'invalid_input'); }
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return fail(503, 'service_unavailable');
  try {
    const client = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: {Authorization: `Bearer ${token}`}}});
    const r = await client.rpc('rmg_admin_pulse_v1', {p_mark_seen: markSeen});
    if (r.error) return r.error.code === '42501' ? fail(403, 'not_authorized')
      : r.error.code === 'PGRST202' || r.error.code === '42883' ? fail(503, 'not_installed') : fail(503, 'service_unavailable');
    const pulse = parsePulse(r.data);
    if (!pulse) return fail(503, 'service_unavailable');
    // Patch 71: a problem here (or migration 71 not applied) never takes the rest of the bar down.
    const clicks = await Promise.resolve(client.rpc(CLICK_REPORT_RPC)).then(c => c?.error ? null : parseOfferClicks(c?.data), () => null);
    return Response.json({pulse, websiteClicks: clicks}, {headers});
  } catch {
    return fail(503, 'service_unavailable');
  }
}
