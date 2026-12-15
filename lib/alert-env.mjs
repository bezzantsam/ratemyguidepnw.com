// Patch 42: one reading of the RMG_REVIEW_ALERT_* settings, shared by the claim-alert and review-alert paths.
// A value pasted into the Vercel dashboard easily carries a trailing space or newline, so every value is trimmed
// (spaces, tabs, \r\n, NBSP, BOM) before it is validated. Only surrounding whitespace is forgiven: anything inside
// still has to be exactly one address. Callers report a bad setting by NAME only, never its value.
const mailbox = /^[a-z\d_%+-]+(?:\.[a-z\d_%+-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i;
// `Name <addr@domain>`: an unquoted name without RFC 5322 specials or control/bidi characters, or a quoted name.
const displayed = /^(?:"([^"\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]{0,100})"|([^"\\<>()[\],;:@\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]{0,100}))\s*<([^<>]*)>$/;

/** The setting's value with surrounding whitespace removed; '' when unset or not a string. */
export function alertSetting(env, name) {
  const value = env?.[name];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * One mailbox from a setting: `addr@domain` or `Name <addr@domain>` (surrounding whitespace already allowed for).
 * Returns {address, display} — the bare address and the form to send as a From header — or null for anything else
 * (lists, header injection, empty, over-long).
 */
export function alertAddress(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 360) return null;
  if (mailbox.test(value)) return value.length <= 254 ? {address: value, display: value} : null;
  const match = displayed.exec(value);
  if (!match) return null;
  const address = match[3].trim(), name = (match[1] ?? match[2]).trim();
  if (address.length > 254 || !mailbox.test(address)) return null;
  return {address, display: name ? (match[1] !== undefined ? '"' + name + '"' : name) + ' <' + address + '>' : address};
}

/**
 * The alert settings, trimmed. `to`/`from` are parsed mailboxes or null; `problem` is the first missing or malformed
 * RMG_REVIEW_ALERT_* setting NAME (the job secret is checked by the worker endpoints, not here), or null.
 */
export function alertSettings(env) {
  const to = alertAddress(alertSetting(env, 'RMG_REVIEW_ALERT_OWNER_EMAIL'));
  const from = alertAddress(alertSetting(env, 'RMG_REVIEW_ALERT_FROM'));
  const resendKey = alertSetting(env, 'RMG_REVIEW_ALERT_RESEND_API_KEY');
  const dbKey = alertSetting(env, 'RMG_REVIEW_ALERT_DB_KEY');
  const jobSecret = alertSetting(env, 'RMG_REVIEW_ALERT_JOB_SECRET');
  const problem = !to ? 'RMG_REVIEW_ALERT_OWNER_EMAIL' : !from ? 'RMG_REVIEW_ALERT_FROM'
    : !resendKey || !/^[\x21-\x7e]{1,512}$/.test(resendKey) ? 'RMG_REVIEW_ALERT_RESEND_API_KEY' : !/^[a-f0-9]{64}$/.test(dbKey) ? 'RMG_REVIEW_ALERT_DB_KEY' : null;
  return {to, from, resendKey, dbKey, jobSecret, problem};
}
