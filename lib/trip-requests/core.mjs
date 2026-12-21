// Trip requests (migration 69): the shapes shared by the browser form, the server handlers and Guide Finder.
// Plain .mjs with no imports, so it runs unchanged under `node --test` and in the browser bundle.
//
// The rule this file exists to keep: a trip request goes to ONE guide, only after the visitor pressed
// "Send to <guide>", and only to a guide whose approved owner switched on "Receive trip requests".

export const EXPERIENCE = Object.freeze({
  'first-time': 'First time fishing with a guide',
  some: 'Some fishing experience',
  experienced: 'Experienced anglers',
});
export const LIMITS = Object.freeze({dates: 120, species: 120, tripType: 80, budget: 60, notes: 600, name: 100, email: 254, guideName: 160, party: 60});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[a-z\d_%+-]+(?:\.[a-z\d_%+-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/i;
const PROFILE_PATH = /^\/[a-z0-9/_.&%-]{1,200}$/;

export const isUuid = value => typeof value === 'string' && UUID.test(value);

/** One line of visitor text: control characters and angle brackets collapsed, so it is safe in a mail header or body. */
export function line(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function validListing(listing) {
  if (!listing || typeof listing !== 'object') return false;
  const {jurisdiction: j, sourceId: s} = listing;
  if (typeof s !== 'string') return false;
  return j === 'OR' ? /^OG[.][0-9]{7}([.][A-Z0-9&]+)?$/.test(s)
    : j === 'WA' ? /^wa-[0-9]{3,9}$/.test(s)
      : j === 'US' ? s.length <= 100 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) : false;
}
export const listingKey = listing => `${listing.jurisdiction}:${listing.sourceId}`;

/**
 * The listing behind a Guide Finder card, or null when the card has no claimable profile (a charter offering).
 * State-page cards: key "<market>/<listing id>". Directory profiles: key "directory/<id>", Washington by its /washington/ path.
 */
export function cardListing(card) {
  if (!card || typeof card.key !== 'string') return null;
  const at = card.key.indexOf('/');
  if (at < 1) return null;
  const head = card.key.slice(0, at), id = card.key.slice(at + 1);
  const listing = card.origin === 'market' ? {jurisdiction: 'US', sourceId: id}
    : head === 'directory' && card.directoryKind !== 'charter-offering' && typeof card.href === 'string'
      ? {jurisdiction: card.href.startsWith('/washington/') ? 'WA' : 'OR', sourceId: id} : null;
  return listing && validListing(listing) ? listing : null;
}
export function cardProfilePath(card) {
  if (!card) return null;
  const path = card.origin === 'market' ? `/${card.key}` : typeof card.href === 'string' ? card.href.split('#')[0] : '';
  return PROFILE_PATH.test(path) ? path : null;
}

/**
 * Checks and tidies what the form sends. Returns {ok: true, value} or {ok: false, error, field}.
 * `consent` must be exactly true: it is the visitor's press on "Send to <guide>".
 */
export function parseTripRequest(body) {
  const bad = (error, field) => ({ok: false, error, ...(field ? {field} : {})});
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('bad_request');
  if (body.consent !== true) return bad('consent_required', 'consent');
  if (!isUuid(body.requestId)) return bad('bad_request', 'requestId');
  if (!validListing(body.listing)) return bad('bad_request', 'listing');
  const guideName = line(body.guideName, LIMITS.guideName);
  if (!guideName) return bad('bad_request', 'guideName');
  if (typeof body.profilePath !== 'string' || !PROFILE_PATH.test(body.profilePath)) return bad('bad_request', 'profilePath');
  const d = body.details;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return bad('bad_request', 'details');
  const dates = line(d.dates, LIMITS.dates);
  if (!dates) return bad('missing', 'dates');
  const partySize = typeof d.partySize === 'number' ? d.partySize : Number.parseInt(String(d.partySize ?? ''), 10);
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > LIMITS.party) return bad('missing', 'partySize');
  if (typeof d.experience !== 'string' || !Object.hasOwn(EXPERIENCE, d.experience)) return bad('missing', 'experience');
  const customer = body.customer;
  const name = line(customer?.name, LIMITS.name);
  if (!name) return bad('missing', 'name');
  const email = typeof customer?.email === 'string' ? customer.email.trim().toLowerCase() : '';
  if (!email || email.length > LIMITS.email || !EMAIL.test(email)) return bad('missing', 'email');
  const details = {dates, partySize, experience: d.experience};
  for (const key of ['species', 'tripType', 'budget', 'notes']) {
    const value = line(d[key], LIMITS[key]);
    if (value) details[key] = value;
  }
  return {ok: true, value: {
    requestId: body.requestId.toLowerCase(), listing: {jurisdiction: body.listing.jurisdiction, sourceId: body.listing.sourceId},
    guideName, profilePath: body.profilePath, details, customer: {name, email},
    ...(isUuid(body.conversationId) ? {conversationId: body.conversationId.toLowerCase()} : {}),
  }};
}

/** The trip details as labelled lines, in the order the guide needs them. Used by the summary card, the email and /admin. */
export function detailLines(details) {
  const lines = [
    ['Dates', details.dates],
    ['Group size', `${details.partySize} ${details.partySize === 1 ? 'person' : 'people'}`],
    ['Experience', EXPERIENCE[details.experience] ?? ''],
    ['Fishing for', details.species],
    ['Trip type', details.tripType],
    ['Budget', details.budget],
    ['Notes', details.notes],
  ];
  return lines.filter(([, value]) => typeof value === 'string' && value).map(([label, value]) => ({label, value}));
}

/** The email the guide receives. Plain text; the visitor's address is the Reply-To, so a reply goes straight to them. */
export function guideEmail({guideName, customerName, customerEmail, details, profileUrl, reminder = false}) {
  const first = line(customerName, LIMITS.name);
  const body = [
    reminder
      ? `A reminder: ${first} sent you a trip request through Rate Your Guide yesterday. If you have already replied, ignore this message.`
      : `${first} asked Rate Your Guide to send you this trip request.`,
    '',
    ...detailLines(details).map(({label, value}) => `${label}: ${value}`),
    '',
    `Name: ${first}`,
    `Email: ${customerEmail}`,
    '',
    `To answer, reply to this email. Your reply goes straight to ${first}; Rate Your Guide does not see it.`,
    'Rate Your Guide does not take bookings or payments and charges nothing for this request.',
    '',
    `You are receiving this because "Receive trip requests" is switched on for ${line(guideName, LIMITS.guideName)}.`,
    `To switch it off, sign in and open your profile: ${profileUrl}`,
  ].join('\n');
  return {subject: `${reminder ? 'Reminder: trip' : 'Trip'} request from ${first} via Rate Your Guide`, text: body};
}
