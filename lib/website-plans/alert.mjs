// Email the owner as soon as a guide asks for a website. Best effort: the request itself is already saved and stays in
// the admin queue, so a failed email never loses it. Uses the same settings and sender as the claim alerts, and one
// Resend Idempotency-Key per request, so a retry or a resubmitted form never sends twice.
import {alertSettings} from '../alert-env.mjs';
import {sendClaimAlert} from '../claim-alerts/delivery.mjs';

export const WEBSITE_QUEUE_URL = 'https://rateyourguide.com/admin';
const ATTEMPTS = 3;
const line = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

export function websiteAlertMessage(request) {
  const name = line(request.businessName);
  return {
    subject: ('Website request: ' + name).slice(0, 150),
    text: [
      'A guide asked for a website on Rate Your Guide.',
      '',
      'Business: ' + name,
      'State: ' + request.state,
      'Plan: ' + request.plan + ', ' + request.billing,
      'Email: ' + (request.email || 'Not supplied'),
      'Phone: ' + (request.phone || 'Not supplied'),
      'Current website: ' + (request.currentWebsite || 'None'),
      '',
      'Notes:',
      request.notes || 'None',
      '',
      'Reply to this email to answer them, or open the request: ' + WEBSITE_QUEUE_URL,
    ].join('\n'),
  };
}

const QUEUE = {
  compose: (request, config) => ({...websiteAlertMessage(request), to: config.to, key: 'website-request/' + request.id,
    ...(request.email ? {replyTo: request.email} : {})}),
};

function log(fields) {
  // The request id, HTTP status and error name only: never the guide's details.
  try { console.error(JSON.stringify({event: 'website_request_alert', ...fields})); } catch { /* never affects the request */ }
}

/**
 * Never throws. Returns 'sent' | 'failed' | 'skipped'.
 * @param {any} request
 * @param {any} env
 */
export async function sendWebsiteRequestAlert(request, env, transport = fetch, wait = ms => new Promise(done => setTimeout(done, ms))) {
  if (env.VERCEL_ENV !== 'production') return 'skipped';
  const {to, from, resendKey} = alertSettings(env);
  if (!to || !from || !resendKey) { log({request: request.id, error: 'not_configured'}); return 'skipped'; }
  const config = {to: to.address, from: from.display, resendKey};
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const result = await sendClaimAlert(request, config, null, transport, undefined, QUEUE);
    if (result.outcome === 'sent') return 'sent';
    log({request: request.id, attempt, outcome: result.outcome, status: result.status, error: result.error});
    if (result.outcome === 'rejected' && result.status !== 429) break;
    if (attempt < ATTEMPTS) await wait(attempt * 1000);
  }
  return 'failed';
}
