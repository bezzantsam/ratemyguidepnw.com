import {createHash, timingSafeEqual} from 'node:crypto';
import {alertSetting, alertSettings} from '../alert-env.mjs';

// Patch 31: email the owner when a guide submits a profile claim.
// Immediate path: the claim submit request calls deliverClaimAlertNow() right after the claim commits.
// Backup path: two independent schedulers call /api/private/claim-alerts and retry anything still queued:
//   GET   Vercel Cron (vercel.json `crons`), authenticated by CRON_SECRET
//   POST  the GitHub workflow private-claim-alerts.yml, authenticated by RMG_REVIEW_ALERT_JOB_SECRET
// All of them lease the same database row (rmg_lease_claim_alert_v1) and send with the same Resend
// Idempotency-Key, so an alert is never lost and never sent twice.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
// Only a documented rejection resets the database's ambiguous-attempt clock (same table as review alerts).
const rejections = new Map([
  [400, ['validation_error', 'invalid_idempotency_key']],
  [401, ['validation_error', 'missing_api_key', 'restricted_api_key']],
  [403, ['validation_error', 'invalid_permission', 'restricted_api_key', 'suspended_api_key']],
  [422, ['validation_error', 'invalid_parameter', 'missing_required_field', 'missing_required_parameter']],
  [429, ['rate_limit_exceeded', 'daily_quota_exceeded', 'monthly_quota_exceeded']],
]);
export const CLAIM_ALERT_ADMIN_URL = 'https://rateyourguide.com/admin#claims';
const SITE = 'https://rateyourguide.com';
const response = status => new Response(null, {status, headers: {'Cache-Control': 'private, no-store'}});
const hash = value => createHash('sha256').update(value).digest();
// Plain single-line text for the subject and labels; evidence keeps its line breaks.
const line = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const block = (value, max) => typeof value === 'string'
  ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]+/g, ' ').trim().slice(0, max) : '';

/** The env this feature needs, or null when any of it is missing or malformed (then nothing is sent). */
// Settings are trimmed and `Name <addr>` is accepted (lib/alert-env.mjs): `to` is the bare address, `from` the display form.
export function claimAlertConfig(env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const settings = alertSettings(env);
  if (env.VERCEL_ENV !== 'production' || settings.problem || !url || !key) return null;
  return {to: settings.to.address, from: settings.from.display, resendKey: settings.resendKey, dbKey: settings.dbKey, url, key};
}

/** The message for one leased claim. describe(job) returns {name, path} for the claimed listing. */
export function claimAlertMessage(job, describe) {
  let listing = null;
  try { listing = describe?.(job) ?? null; } catch { listing = null; }
  const name = line(listing?.name, 120) || line(job.guide, 120) || 'a guide listing';
  const path = typeof listing?.path === 'string' && /^\/[a-z0-9-]+(?:\/[A-Za-z0-9.-]+)*$/.test(listing.path) ? listing.path : null;
  const submitted = Date.parse(job.submitted);
  const when = Number.isFinite(submitted) ? new Date(submitted).toLocaleString('en-US',
    {timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short'}) + ' Pacific' : null;
  const text = [
    'A guide asked to claim a listing on Rate Your Guide.',
    '',
    'Listing: ' + name + (path ? ' (' + SITE + path + ')' : ''),
    'Claimant: ' + (line(job.claimant, 120) || 'Not supplied'),
    'Business: ' + (line(job.business, 160) || 'Not supplied'),
    ...(when ? ['Submitted: ' + when] : []),
    '',
    'Evidence:',
    block(job.evidence, 1200) || 'Not supplied',
    '',
    'Approve or reject it here (sign in as a moderator): ' + CLAIM_ALERT_ADMIN_URL,
  ].join('\n');
  return {subject: 'New guide claim: ' + name, text};
}

// Patch 40: every attempt records why it did not send (rmg_finish_claim_alert_v1 p_status / p_error) and logs one line.
// The reason is only an HTTP status plus Resend's error `name`, or one of the fixed words below: never a message
// body, a key or an address. The database CHECK allows exactly /^[a-z0-9_:]{1,120}$/.
const SEND_TIMEOUT_MS = 7000;      // Resend usually answers in well under a second.
const DB_TIMEOUT_MS = 5000;        // Each lease / finish round trip.
const FINISH_RESERVE_MS = 2500;    // Kept back from the budget so the attempt is always recorded.
const reasonName = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(value) ? value : null;
const dbCode = error => typeof error?.code === 'string' && /^[A-Za-z0-9]{1,10}$/.test(error.code) ? error.code.toLowerCase() : 'error';
const aborted = error => error?.name === 'TimeoutError' || error?.name === 'AbortError';

/** One structured line in the function log: claim id, step, outcome, HTTP status and error name only. */
export function logClaimAlert(fields, log = console.error) {
  try {
    const entry = {event: fields.event === 'claim_notice' ? 'claim_notice' : 'claim_alert'};
    for (const key of ['claim', 'notice', 'step', 'outcome', 'status', 'error', 'setting']) if (fields[key] !== undefined && fields[key] !== null) entry[key] = fields[key];
    log(JSON.stringify(entry));
  } catch { /* Logging never affects delivery. */ }
}

/** The first missing or malformed setting by NAME (never its value), or null when complete. */
export function claimAlertConfigProblem(env) {
  if (env.VERCEL_ENV !== 'production') return 'VERCEL_ENV';
  const {problem} = alertSettings(env);
  if (problem) return problem;
  if (!env.NEXT_PUBLIC_SUPABASE_URL) return 'NEXT_PUBLIC_SUPABASE_URL';
  if (!env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
  return null;
}

/**
 * A queue of claim emails. The owner alert (patch 31) is the default; lib/claim-alerts/notices.mjs adds the emails to
 * the claimant (migration 70) with the same lease / send / finish rules.
 *   lease, finish   RPC names          id, finishParam   the job's id field and the finish RPC's parameter for it
 *   compose(job, config, describe) -> {subject, text, to, key, replyTo?}   key = the Resend Idempotency-Key
 *   all        with a claim id: keep leasing that claim's rows until none is due (the default stops after one)
 *   optional   the lease RPC may not be installed yet (PGRST202): then there is simply nothing to send
 */
const ALERT_QUEUE = {
  event: 'claim_alert', lease: 'rmg_lease_claim_alert_v1', finish: 'rmg_finish_claim_alert_v1', id: 'claim', finishParam: 'p_claim',
  compose: (job, config, describe) => ({...claimAlertMessage(job, describe), to: config.to, key: 'guide-claim/' + job.claim}),
};
const bareAddress = /^[^\s<>"',;:\\()[\]\u0000-\u001f\u007f-\u009f]{1,64}@[a-z\d.-]{1,253}$/i;

/**
 * Send one leased alert. Never throws. Returns {outcome, provider, status, error}:
 *   sent      2xx with a Resend email id (a UUID, e.g. 49a3999c-0ce1-4ea6-ab68-afcd6dc2e794) -> provider = id
 *   rejected  a documented Resend rejection (status + name in `rejections`)               -> error = name
 *   retry     anything else: error = other Resend name | 'unreadable_error' | 'bad_receipt' | 'timeout'
 *             | 'network' | 'not_attempted:<step>' (fetch was never called)
 */
export async function sendClaimAlert(job, config, describe, transport, timeoutMs = SEND_TIMEOUT_MS, queue = ALERT_QUEUE) {
  let message;
  try { message = queue.compose(job, config, describe); } catch { message = null; }
  if (!message || typeof message.subject !== 'string' || typeof message.text !== 'string' || typeof message.key !== 'string')
    return {outcome: 'retry', provider: null, status: null, error: 'not_attempted:message'};
  if (typeof message.to !== 'string' || message.to.length > 254 || !bareAddress.test(message.to))
    return {outcome: 'retry', provider: null, status: null, error: 'not_attempted:recipient'};
  // A key with whitespace or control characters (a bad paste) makes fetch throw before any request is made.
  if (typeof config.resendKey !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(config.resendKey))
    return {outcome: 'retry', provider: null, status: null, error: 'not_attempted:key_format'};
  if (!(timeoutMs >= 1000)) return {outcome: 'retry', provider: null, status: null, error: 'not_attempted:budget'};
  let status = null;
  try {
    const sent = await transport('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Math.min(timeoutMs, SEND_TIMEOUT_MS)),
      headers: {Authorization: 'Bearer ' + config.resendKey, 'Content-Type': 'application/json',
        'Idempotency-Key': message.key},
      body: JSON.stringify({from: config.from, to: [message.to], subject: message.subject, text: message.text,
        ...(message.replyTo ? {reply_to: [message.replyTo]} : {})})
    });
    status = Number.isInteger(sent?.status) && sent.status >= 100 && sent.status <= 599 ? sent.status : null;
    if (status === null) return {outcome: 'retry', provider: null, status: null, error: 'bad_receipt'};
    let body = null, unreadable = false;
    try { body = await sent.json(); } catch (error) { if (aborted(error)) throw error; unreadable = true; }
    if (sent.ok) {
      // Resend's documented success body is {"id": "<uuid>"}. Anything else is not proof of acceptance; the retry
      // reuses the Idempotency-Key, so Resend replays its first answer instead of sending again.
      if (typeof body?.id === 'string' && uuid.test(body.id)) return {outcome: 'sent', provider: body.id, status, error: null};
      return {outcome: 'retry', provider: null, status, error: 'bad_receipt'};
    }
    const name = unreadable ? null : reasonName(body?.name);
    const documented = name !== null && rejections.has(status) && rejections.get(status).includes(name) &&
      (body?.statusCode === undefined || body.statusCode === status);
    return {outcome: documented ? 'rejected' : 'retry', provider: null, status, error: name ?? 'unreadable_error'};
  } catch (error) {
    // The provider may have accepted it. A retry reuses the same key.
    return {outcome: 'retry', provider: null, status, error: aborted(error) ? 'timeout' : 'network'};
  }
}

async function finish(db, config, job, result, queue) {
  const base = {p_worker_key: config.dbKey, [queue.finishParam]: job[queue.id], p_lease: job.lease, p_outcome: result.outcome, p_provider: result.provider};
  let settled = await db.rpc(queue.finish, {...base, p_status: result.status, p_error: result.error});
  // Before migration 40 is applied the RPC has no diagnostics parameters: record the outcome anyway.
  if (settled.error?.code === 'PGRST202') settled = await db.rpc(queue.finish, base);
  return settled;
}

/** Lease up to `limit` alerts (only `claim` when given), send each, record each. Returns a summary. Never throws. */
async function run(db, config, describe, transport, {claim = null, limit = 1, deadline = Infinity, now = Date.now} = {}, queue = ALERT_QUEUE) {
  const summary = {sent: 0, pending: 0, failed: false};
  const log = fields => logClaimAlert({...fields, event: queue.event});
  for (let i = 0; i < limit; i++) {
    // Do not lease what there is no time left to send and record.
    if (deadline - now() < FINISH_RESERVE_MS + 1500) { if (i === 0) log({claim, step: 'lease', error: 'not_attempted:budget'}); summary.failed = i === 0; break; }
    let leased;
    try { leased = await db.rpc(queue.lease, {p_worker_key: config.dbKey, p_claim: claim}); }
    catch (error) { leased = {data: null, error: {code: aborted(error) ? 'timeout' : 'network'}}; }
    const {data: job, error} = leased;
    if (error?.code === 'PGRST202' && queue.optional) break;
    if (error) { log({claim, step: 'lease', error: 'db_' + dbCode(error)}); summary.failed = true; break; }
    if (job?.outcome === 'uncertain') { log({claim, step: 'lease', outcome: 'uncertain'}); summary.failed = true; break; }
    if (job === null || job === undefined) { if (claim && !queue.all) log({claim, step: 'lease', error: 'not_due'}); break; }
    if (job.outcome === 'suppressed') { if (claim && !queue.all) break; continue; }
    if (!uuid.test(job[queue.id] ?? '') || !uuid.test(job.claim ?? '') || !uuid.test(job.lease ?? '') || (claim && job.claim !== claim)) {
      log({claim, step: 'lease', error: 'bad_job'}); summary.failed = true; break;
    }
    const ids = queue.id === 'claim' ? {claim: job.claim} : {claim: job.claim, [queue.id]: job[queue.id]};
    const result = await sendClaimAlert(job, config, describe, transport, Math.min(SEND_TIMEOUT_MS, deadline - now() - FINISH_RESERVE_MS), queue);
    if (result.outcome !== 'sent') log({...ids, step: 'send', outcome: result.outcome, status: result.status, error: result.error});
    let settled;
    try { settled = await finish(db, config, job, result, queue); }
    catch (e) { settled = {data: null, error: {code: aborted(e) ? 'timeout' : 'network'}}; }
    if (settled.error || settled.data !== true) {
      log({...ids, step: 'finish', outcome: result.outcome, error: settled.error ? 'db_' + dbCode(settled.error) : 'not_acknowledged'});
      summary.failed = true; break;
    }
    if (result.outcome === 'sent') summary.sent++;
    else { summary.pending++; break; }
    if (claim && !queue.all) break;
  }
  return summary;
}

// Every database round trip is bounded, so a stalled connection cannot keep the attempt from being recorded.
const timedFetch = (input, init = {}) => {
  const limit = AbortSignal.timeout(DB_TIMEOUT_MS);
  return fetch(input, {...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit});
};
const openDb = (openDatabase, config) => openDatabase(config.url, config.key, {
  auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
  global: {fetch: timedFetch}
});

/** Immediate send of one claim's due rows in `queue`. config = that queue's settings, or null when incomplete. */
export async function deliverQueueNow(queue, config, claimId, env, openDatabase, describe, transport = fetch, {budgetMs = 25000, now = Date.now, limit = 1} = {}) {
  const claim = typeof claimId === 'string' && uuid.test(claimId) ? claimId : null;
  if (!config) {
    if (env.VERCEL_ENV === 'production') logClaimAlert({event: queue.event, claim, step: 'config', error: 'not_attempted:config', setting: claimAlertConfigProblem(env)});
    return 'skipped';
  }
  if (!claim) return 'skipped';
  try {
    const summary = await run(openDb(openDatabase, config), config, describe, transport, {claim, limit, deadline: now() + budgetMs, now}, queue);
    return summary.sent ? 'sent' : summary.pending || summary.failed ? 'pending' : 'skipped';
  } catch {
    logClaimAlert({event: queue.event, claim, step: 'run', error: 'exception'});
    return 'pending';
  }
}

/** Retry up to `limit` due rows in `queue` (oldest first). A summary {sent, pending, failed}, or null without settings. */
export async function deliverQueueDue(queue, config, env, openDatabase, describe, transport = fetch, {limit = 5, budgetMs = 25000, now = Date.now} = {}) {
  if (!config) {
    if (env.VERCEL_ENV === 'production') logClaimAlert({event: queue.event, step: 'config', error: 'not_attempted:config', setting: claimAlertConfigProblem(env)});
    return null;
  }
  try {
    return await run(openDb(openDatabase, config), config, describe, transport, {limit, deadline: now() + budgetMs, now}, queue);
  } catch {
    logClaimAlert({event: queue.event, step: 'run', error: 'exception'});
    return {sent: 0, pending: 0, failed: true};
  }
}

/**
 * Immediate send for one just-submitted claim, awaited inside the submit request's Next.js after() callback.
 * Bounded by `budgetMs` overall (lease + send + finish); the attempt is always recorded unless the database
 * itself is unreachable, in which case the lease simply expires and the alert stays queued.
 * Never throws. Returns 'sent' | 'pending' (left queued for a retry) | 'skipped'.
 */
export function deliverClaimAlertNow(claimId, env, openDatabase, describe, transport = fetch, {budgetMs = 25000, now = Date.now} = {}) {
  return deliverQueueNow(ALERT_QUEUE, claimAlertConfig(env), claimId, env, openDatabase, describe, transport, {budgetMs, now});
}

/**
 * Retry up to `limit` due queued alerts (oldest first). Used when a site admin opens the claims queue (the caller has
 * already confirmed the admin) and by the scheduled backup worker. Never throws.
 * Returns a summary {sent, pending, failed}, or null when the alert settings are incomplete.
 */
export function deliverDueClaimAlerts(env, openDatabase, describe, transport = fetch, {limit = 5, budgetMs = 25000, now = Date.now} = {}) {
  return deliverQueueDue(ALERT_QUEUE, claimAlertConfig(env), env, openDatabase, describe, transport, {limit, budgetMs, now});
}

// Each method has its own secret, so one scheduler's secret never opens the other's entry. HEAD is refused (Next.js
// would otherwise answer it by running GET).
const SCHEDULER_SECRETS = new Map([
  ['GET', env => alertSetting(env, 'CRON_SECRET')],
  ['POST', env => alertSettings(env).jobSecret],
]);

/**
 * Scheduled backup worker: secret-only production GET (Vercel Cron) or POST (GitHub workflow) with an empty body.
 * 204 when every queue is clear. A missing or short secret, a wrong one and a non-production deployment all get the
 * same empty 404. Runs may overlap or repeat: every email is leased in the database and has a fixed Idempotency-Key.
 * `also`: further queues to drain in the same run, each (budgetMs) => summary | null (the claimant notices).
 */
export async function deliverClaimAlerts(request, env, openDatabase, describe, transport = fetch, also = []) {
  const readSecret = SCHEDULER_SECRETS.get(request.method);
  if (!readSecret) return response(405);
  const secret = readSecret(env);
  if (env.VERCEL_ENV !== 'production' || !secret || secret.length < 32 ||
    !timingSafeEqual(hash(request.headers.get('Authorization') ?? ''), hash('Bearer ' + secret))) return response(404);
  if (new URL(request.url).search) return response(400);
  try {
    if (request.body) {
      for await (const chunk of request.body) {
        if (chunk.byteLength > 0) return response(400);
      }
    }
  } catch {
    return response(400);
  }
  const started = Date.now(), total = 50000;
  const summaries = [await deliverDueClaimAlerts(env, openDatabase, describe, transport, {limit: 10, budgetMs: also.length ? total / 2 : total})];
  for (const drain of also) {
    try { summaries.push(await drain(Math.max(0, total - (Date.now() - started)))); }
    catch { summaries.push({sent: 0, pending: 0, failed: true}); }
  }
  return response(summaries.some(summary => !summary || summary.failed || summary.pending) ? 503 : 204);
}
