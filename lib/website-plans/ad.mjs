// Patch 73: did this visit come from the paid ad? The ad links to AD_LINK. The browser keeps one per-tab sessionStorage flag
// (no cookie), and the sign-in link carries AD_RETURN because a sign-in email opens in a new tab. Only daily totals are stored.
import {WEBSITE_OFFER_PATH} from './clicks.mjs';

export const AD_LINK = `https://rateyourguide.com${WEBSITE_OFFER_PATH}?utm_source=meta`;
export const AD_STORAGE_KEY = 'ryg-ad';
export const WEBSITE_RETURN = '?intent=website';
export const AD_RETURN = '?intent=website&ad=1';

const read = storage => { try { return storage.getItem(AD_STORAGE_KEY); } catch { return null; } };
const write = (storage, value) => { try { storage.setItem(AD_STORAGE_KEY, value); return storage.getItem(AD_STORAGE_KEY) === value; } catch { return false; } };

/** On arrival. Returns 'ad' when this visit should be counted: once per tab, never for the return from sign-in. */
export function adArrival(storage, search) {
  const query = new URLSearchParams(search);
  if (read(storage)) return null;
  if (query.get('intent') === 'website' && query.get('ad') === '1') { write(storage, 'visit'); return null; }
  if (query.get('utm_source')?.toLowerCase() !== 'meta') return null;
  return write(storage, 'visit') ? 'ad' : null;
}
/** Where sign-in returns to, remembering an ad visit. Takes a getter: reading window.sessionStorage itself can throw. */
export function websiteReturn(getStorage) {
  let ad = false;
  try { ad = read(getStorage()) === 'visit'; } catch { /* storage blocked: the plain return */ }
  return WEBSITE_OFFER_PATH + (ad ? AD_RETURN : WEBSITE_RETURN);
}
/** After a request is saved. Returns 'ad-request' once per ad visit. */
export function adRequest(storage) {
  return read(storage) === 'visit' && write(storage, 'requested') ? 'ad-request' : null;
}
