import {alertAddress, alertSetting} from '../alert-env.mjs';
import {claimAlertConfig, deliverQueueDue, deliverQueueNow} from './delivery.mjs';

// Migration 70: emails to the guide who made a claim. Three kinds, each sent once:
//   received   right after the claim is submitted
//   approved   when a moderator approves it
//   denied     when a moderator does not approve it
// They go to the claimant's own confirmed sign-in address, which the database hands to the worker for that one send
// (rmg_lease_claim_notice_v1). The address is never stored by this code and never logged.
// Immediate path: the submit and decide requests call deliverClaimNoticesNow() once the database has committed.
// Backup path: the scheduled claim-alert worker and the admin claims queue load drain whatever is still queued.
// Until migration 70 is applied the lease RPC does not exist; that is treated as "nothing to send".
const SITE = 'https://rateyourguide.com';
const kinds = new Set(['received', 'approved', 'denied']);
const line = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const truthy = value => /^(1|true|on|yes)$/i.test(typeof value === 'string' ? value.trim() : '');

/**
 * The settings for claimant notices: the owner-alert settings (same sender, key and database key) plus
 *   replyTo        where a guide's reply goes: RMG_CLAIM_NOTICE_REPLY_TO, else the site's published contact address
 *                  (RMG_PUBLIC_PRIVACY_EMAIL); null when neither is a single valid address
 *   tripRequests   whether the approval email may mention the "Receive trip requests" switch
 * null when the alert settings are incomplete or this is not production (then nothing is sent).
 */
export function claimNoticeConfig(env) {
  const base = claimAlertConfig(env);
  if (!base) return null;
  const reply = alertAddress(alertSetting(env, 'RMG_CLAIM_NOTICE_REPLY_TO')) ?? alertAddress(alertSetting(env, 'RMG_PUBLIC_PRIVACY_EMAIL'));
  return {...base, replyTo: reply?.address ?? null, tripRequests: truthy(env.RMG_TRIP_REQUESTS_ENABLED)};
}

/**
 * The email for one leased notice. describe(job) returns {name, path} for the claimed listing.
 * options.canReply: a Reply-To is set, so the text may invite a reply. options.tripRequests: see claimNoticeConfig.
 * Returns null for an unknown kind.
 */
export function claimNoticeMessage(job, describe, {canReply = false, tripRequests = false} = {}) {
  if (!kinds.has(job?.kind)) return null;
  let listing = null;
  try { listing = describe?.(job) ?? null; } catch { listing = null; }
  const name = line(listing?.name, 120) || line(job.guide, 120) || 'your listing';
  const path = typeof listing?.path === 'string' && /^\/[a-z0-9-]+(?:\/[A-Za-z0-9.-]+)*$/.test(listing.path) ? listing.path : null;
  const where = path ? SITE + path : SITE;
  const reply = canReply ? ['', 'Questions? Reply to this email.'] : [];
  const sign = ['', 'Rate Your Guide', SITE];
  if (job.kind === 'received') return {
    subject: 'We received your claim for ' + name,
    text: [
      'Thanks for claiming ' + name + ' on Rate Your Guide.',
      '',
      'A person checks every claim before it is approved. You do not need to do anything now: we will email you at this address as soon as it is decided.',
      '',
      'Your listing: ' + where,
      'What you sent us stays private. It is only used to check that the listing is yours.',
      ...reply, ...sign,
    ].join('\n'),
  };
  if (job.kind === 'approved') return {
    subject: 'Your claim for ' + name + ' is approved',
    text: [
      'Good news: your claim for ' + name + ' on Rate Your Guide is approved. The listing is now yours to manage, free.',
      '',
      'To manage it, sign in with this email address and open your listing: ' + where,
      'Scroll to "Your guide profile". There you can:',
      '- Tell anglers about your trips, boat and gear in your own words.',
      ...(tripRequests ? ['- Turn on "Receive trip requests" so anglers can send you a trip request by email. It is off until you turn it on.'] : []),
      '- Keep your details up to date whenever something changes.',
      ...reply, ...sign,
    ].join('\n'),
  };
  return {
    subject: 'About your claim for ' + name,
    text: [
      'We could not approve your claim for ' + name + ' on Rate Your Guide.',
      '',
      'This usually means we could not match what you sent us to the listing. Nothing on the listing has changed, and anglers can still find it and review it.',
      ...(canReply ? ['', 'If this is your business, reply to this email with something that shows it, such as a link to your website or your guide or charter license details, and we will look again.'] : []),
      '',
      'The listing: ' + where,
      ...sign,
    ].join('\n'),
  };
}

const NOTICE_QUEUE = {
  event: 'claim_notice', lease: 'rmg_lease_claim_notice_v1', finish: 'rmg_finish_claim_notice_v1', id: 'notice', finishParam: 'p_notice',
  all: true, optional: true,
  compose: (job, config, describe) => {
    const message = claimNoticeMessage(job, describe, {canReply: Boolean(config.replyTo), tripRequests: config.tripRequests});
    // The database returns the account's sign-in address; anything but one plain address is not sent to.
    const to = alertAddress(typeof job.to === 'string' ? job.to : '');
    if (!message) return null;
    return {...message, to: to && to.display === to.address ? to.address : null, key: 'guide-claim-notice/' + job.notice, replyTo: config.replyTo};
  },
};

/**
 * Send whatever is due for one claim right now (after a submit or a decision has committed). Never throws.
 * Returns 'sent' | 'pending' (left queued for the backup worker) | 'skipped' (nothing due, or no settings).
 */
export function deliverClaimNoticesNow(claimId, env, openDatabase, describe, transport = fetch, {budgetMs = 25000, now = Date.now} = {}) {
  return deliverQueueNow(NOTICE_QUEUE, claimNoticeConfig(env), claimId, env, openDatabase, describe, transport, {budgetMs, now, limit: 4});
}

/** Retry up to `limit` due notices (oldest first). A summary {sent, pending, failed}, or null without settings. Never throws. */
export function deliverDueClaimNotices(env, openDatabase, describe, transport = fetch, {limit = 5, budgetMs = 25000, now = Date.now} = {}) {
  return deliverQueueDue(NOTICE_QUEUE, claimNoticeConfig(env), env, openDatabase, describe, transport, {limit, budgetMs, now});
}
