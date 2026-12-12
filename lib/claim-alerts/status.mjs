// Patch 40: claim alert status for the admin claim cards, and the admin-load retry.
// POST {claims:[uuid,...]} with the signed-in moderator's bearer token. rmg_claim_alert_status_v1 is site-admin-only
// in the database; once it answers, the moderator is confirmed and `schedule(kick)` retries up to 5 due alerts after
// the response (Next.js after()), so a queued alert is retried whenever Sam opens the claims queue, even with no
// GitHub schedule configured.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const states = new Set(['ready', 'sent', 'suppressed', 'uncertain']);
const headers = {'Cache-Control': 'private, no-store'};
const fail = (status, error) => Response.json({error}, {status, headers});

/** Plain, validated fields only; anything unexpected becomes null. */
export function parseClaimAlertRow(row) {
  if (!row || typeof row !== 'object' || typeof row.claim !== 'string' || !uuid.test(row.claim) || !states.has(row.state)) return null;
  return {
    claim: row.claim, state: row.state,
    attempts: Number.isInteger(row.attempts) && row.attempts >= 0 ? row.attempts : 0,
    lastStatus: Number.isInteger(row.lastStatus) && row.lastStatus >= 100 && row.lastStatus <= 599 ? row.lastStatus : null,
    lastError: typeof row.lastError === 'string' && /^[a-z0-9_:]{1,120}$/.test(row.lastError) ? row.lastError : null,
  };
}

/**
 * schedule(task): runs task after the response (after() in the route). kick(): deliverDueClaimAlerts(...).
 * Answers {alerts:[...]} (claims with no alert row are simply absent), 401 / 403 / 400 / 503 otherwise.
 */
export async function handleClaimAlertStatus(req, createClient, env, schedule, kick) {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return fail(415, 'json_required');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401, 'sign_in_required');
  let body;
  try { const text = await req.text(); if (text.length > 8000) return fail(400, 'invalid_input'); body = JSON.parse(text); }
  catch { return fail(400, 'invalid_input'); }
  const claims = body?.claims;
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || !Array.isArray(claims) || claims.length < 1 || claims.length > 100 ||
    !claims.every(id => typeof id === 'string' && uuid.test(id.toLowerCase()))) return fail(400, 'invalid_input');
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return fail(503, 'service_unavailable');
  try {
    const client = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: {Authorization: `Bearer ${token}`}}});
    const r = await client.rpc('rmg_claim_alert_status_v1', {p_claims: [...new Set(claims.map(id => id.toLowerCase()))]});
    if (r.error) return r.error.code === '42501' ? fail(403, 'not_authorized') : fail(503, 'service_unavailable');
    if (!Array.isArray(r.data)) return fail(503, 'service_unavailable');
    // The database has just confirmed a site admin: retry whatever is due, after this response.
    try { schedule(kick); } catch { /* The alert stays queued for the next load or the scheduled worker. */ }
    return Response.json({alerts: r.data.map(parseClaimAlertRow).filter(Boolean)}, {headers});
  } catch {
    return fail(503, 'service_unavailable');
  }
}

/** The card's one line. `alert` is a parsed row, or null when the claim has no alert row. */
export function claimAlertLabel(alert) {
  if (!alert) return 'Email alert: not queued';
  const reason = alert.lastStatus !== null && alert.lastError ? `${alert.lastStatus} ${alert.lastError}`
    : alert.lastError ?? (alert.lastStatus !== null ? String(alert.lastStatus) : null);
  if (alert.state === 'sent') return 'Email alert: sent';
  if (alert.state === 'suppressed') return 'Email alert: not needed (claim decided)';
  if (alert.state === 'uncertain') return `Email alert: failed (${reason ?? 'no confirmation within 23 hours'})`;
  if (alert.attempts === 0) return 'Email alert: waiting to send';
  // A 4xx other than 409/429 is Resend refusing the request (key, sender domain, payload): it needs fixing, not waiting.
  if (alert.lastStatus !== null && alert.lastStatus >= 400 && alert.lastStatus < 500 && alert.lastStatus !== 409 && alert.lastStatus !== 429)
    return `Email alert: failed (${reason}), retrying`;
  return `Email alert: waiting to retry (${reason ?? 'no reason recorded'})`;
}
