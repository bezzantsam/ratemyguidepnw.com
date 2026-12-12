const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const reserved = new Set(['local','localhost','internal','invalid','test','example','onion']);

export function validBookingUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('https://') ||
      /[^\x21-\x7e]|\\/.test(value)) return false;
  const authority = value.slice(8).split(/[/?#]/, 1)[0];
  const host = authority.replace(/:443$/, '').toLowerCase();
  if (host.length > 253 || host === 'home.arpa' || host.endsWith('.home.arpa')) return false;
  const labels = host.split('.');
  const tld = labels.at(-1);
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(tld) || reserved.has(tld) ||
      !labels.every(part => label.test(part))) return false;
  try { return new URL(value).hostname === host; } catch { return false; }
}

export function readPremiumOwner(value) {
  if (!value || typeof value.active !== 'boolean' || typeof value.checkoutAvailable !== 'boolean' ||
      typeof value.canManageBilling !== 'boolean' || !(value.bookingUrl === null || validBookingUrl(value.bookingUrl))) return null;
  const {active, checkoutAvailable, canManageBilling, bookingUrl} = value;
  return {active, checkoutAvailable, canManageBilling, bookingUrl};
}

export function readOwnerLinks(value) {
  const owner = readPremiumOwner(value);
  if (!owner || !(value.websiteUrl === null || validBookingUrl(value.websiteUrl))) return null;
  return {...owner, websiteUrl:value.websiteUrl,
    repliesEnabled:value.repliesEnabled === true, searchEnabled:value.searchEnabled === true};
}

export function publicLinks(value) {
  if (!value || !(value.bookingUrl === null || validBookingUrl(value.bookingUrl)) ||
      !(value.websiteUrl === null || validBookingUrl(value.websiteUrl))) return {bookingUrl:null, websiteUrl:null};
  const {bookingUrl, websiteUrl} = value;
  const duplicate = bookingUrl && websiteUrl && new URL(bookingUrl).href === new URL(websiteUrl).href;
  return {bookingUrl, websiteUrl:duplicate ? null : websiteUrl};
}
