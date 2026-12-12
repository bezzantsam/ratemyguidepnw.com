import {createHash, timingSafeEqual} from 'node:crypto';
import {alertSettings} from '../alert-env.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
// Only a documented rejection can reset the database's ambiguous-attempt clock.
// A gateway or an unexpected API response might follow an accepted request.
const rejections = new Map([
  [400, ['validation_error', 'invalid_idempotency_key']],
  [401, ['validation_error', 'missing_api_key', 'restricted_api_key']],
  [403, ['validation_error', 'invalid_permission', 'restricted_api_key', 'suspended_api_key']],
  [422, ['validation_error', 'invalid_parameter', 'missing_required_field', 'missing_required_parameter']],
  [429, ['rate_limit_exceeded', 'daily_quota_exceeded', 'monthly_quota_exceeded']],
]);
const response = status => new Response(null, {status, headers: {'Cache-Control': 'private, no-store'}});
const hash = value => createHash('sha256').update(value).digest();

export async function deliverReviewAlerts(request, env, openDatabase, distinctListings, transport = fetch) {
  if (request.method !== 'POST') return response(405);
  // Settings are trimmed and `Name <addr>` is accepted (lib/alert-env.mjs): `to` is the bare address, `from` the display form.
  const settings = alertSettings(env), key = settings.jobSecret;
  if (env.VERCEL_ENV !== 'production' || !key || key.length < 32 ||
    !timingSafeEqual(hash(request.headers.get('Authorization') ?? ''), hash('Bearer ' + key))) return response(404);
  if (new URL(request.url).search) return response(400);
  // Next.js wraps even a bodyless HTTP POST in a ReadableStream.
  try {
    if (request.body) {
      for await (const chunk of request.body) {
        if (chunk.byteLength > 0) return response(400);
      }
    }
  } catch {
    return response(400);
  }

  if (settings.problem || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !env.NEXT_PUBLIC_SUPABASE_URL) return response(503);
  const to = settings.to.address, from = settings.from.display, dbKey = settings.dbKey;

  try {
    const db = openDatabase(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}
    });
    for (let i = 0; i < 4; i++) {
      const {data: job, error} = await db.rpc('rmg_lease_review_alert_v1', {p_worker_key: dbKey});
      if (error || job?.outcome === 'uncertain') return response(503);
      if (job === null) break;
      if (job.outcome === 'suppressed') continue;
      if (!uuid.test(job.review) || !uuid.test(job.lease)) return response(503);
      let outcome = 'suppressed', provider = null;
      if (distinctListings(job.authors, job.target)) {
        const source = job.target.source;
        const admin = 'https://rateyourguide.com/admin?source=' + encodeURIComponent(source) + '&review=' + job.review;
        outcome = 'retry';
        try {
          const sent = await transport('https://api.resend.com/emails', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
            headers: {Authorization: 'Bearer ' + settings.resendKey,
              'Content-Type': 'application/json', 'Idempotency-Key': 'captain-review/' + job.review},
            body: JSON.stringify({from, to: [to], subject: 'A captain posted a review on another guide’s listing',
              text: 'A verified listing owner published this review. You can read it, flag it, or remove it after signing in.\n\n' + admin})
          });
          if (sent.ok) {
            const receipt = await sent.json();
            if (typeof receipt?.id === 'string' && uuid.test(receipt.id)) { outcome = 'sent'; provider = receipt.id; }
          } else if (rejections.has(sent.status)) {
            const error = await sent.json();
            if ((error?.statusCode === undefined || error.statusCode === sent.status) &&
              rejections.get(sent.status).includes(error?.name)) outcome = 'rejected';
          }
        } catch { /* The provider may have accepted it. Retry with the same key. */ }
      }
      const settled = await db.rpc('rmg_finish_review_alert_v1', {
        p_worker_key: dbKey, p_review: job.review, p_lease: job.lease, p_outcome: outcome, p_provider: provider
      });
      if (settled.error || settled.data !== true || outcome === 'retry' || outcome === 'rejected') return response(503);
    }
    return response(204);
  } catch {
    return response(503);
  }
}
