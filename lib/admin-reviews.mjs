// Patch 67: admin-only Dock Talk. Every review, any status, newest first, read with the admin's own token.
const headers = {'cache-control': 'no-store'};
const fail = (status, error) => Response.json({error}, {status, headers});
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const STATUSES = new Set(['pending', 'published', 'rejected']);
const str = (v, max) => typeof v === 'string' && v.length <= max ? v : null;
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
/** Sam 2026-12-18: an account with more than this many reviews is flagged on /admin. */
export const FLAG_OVER = 2;

/** Keeps only well-formed rows; anything unexpected is dropped, never shown raw. */
export function parseAdminReviews(data, profilePath = () => null) {
  if (!Array.isArray(data)) return null;
  const out = [];
  for (const row of data) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !uuid.test(row.id)) continue;
    const quality = Number.isInteger(row.quality) && row.quality >= 1 && row.quality <= 5 ? row.quality : null;
    const createdAt = str(row.createdAt, 40);
    if (!quality || !createdAt || !Number.isFinite(Date.parse(createdAt))) continue;
    const jurisdiction = ['OR', 'WA', 'US'].includes(row.jurisdiction) ? row.jurisdiction : null;
    const sourceId = str(row.sourceId, 200);
    out.push({
      id: row.id,
      status: STATUSES.has(row.status) ? row.status : 'other',
      quality,
      body: str(row.body, 20000),
      createdAt,
      publishedAt: str(row.publishedAt, 40),
      guideName: str(row.guideName, 300) ?? 'Unknown guide',
      outfit: str(row.outfit, 300),
      jurisdiction,
      profilePath: jurisdiction && sourceId ? profilePath(jurisdiction, sourceId) : null,
      authorEmail: str(row.authorEmail, 320),
      authorReviews: count(row.authorReviews),
      authorSameGuide: count(row.authorSameGuide),
      flagged: (count(row.authorReviews) ?? 0) > FLAG_OVER,
    });
  }
  return out;
}

export async function handleAdminReviews(req, createClient, env, profilePath) {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401, 'sign_in_required');
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return fail(503, 'service_unavailable');
  try {
    const client = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
      global: {headers: {Authorization: `Bearer ${token}`}}});
    const r = await client.rpc('rmg_admin_recent_reviews_v1', {p_limit: 100});
    if (r.error) return r.error.code === '42501' ? fail(403, 'not_authorized')
      : r.error.code === 'PGRST202' || r.error.code === '42883' ? fail(503, 'not_installed') : fail(503, 'service_unavailable');
    const reviews = parseAdminReviews(r.data, profilePath);
    return reviews ? Response.json({reviews}, {headers}) : fail(503, 'service_unavailable');
  } catch {
    return fail(503, 'service_unavailable');
  }
}
