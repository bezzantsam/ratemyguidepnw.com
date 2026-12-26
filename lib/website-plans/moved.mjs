// Patch 71: the website offer moved from /for-guides to /guide-websites. Old links keep working:
//   /for-guides#websites                                        -> /guide-websites
//   /for-guides?business=...&state=...#website-request          -> the same form on the new page (website previews)
//   /for-guides?intent=website[#sign-in tokens]                 -> the new page (sign-in emails sent before the move)
import {WEBSITE_OFFER_PATH} from './clicks.mjs';

export function movedWebsiteUrl({pathname, search = '', hash = ''}) {
  if (pathname !== '/for-guides') return null;
  if (hash === '#websites') return WEBSITE_OFFER_PATH;
  if (hash === '#website-request' || search === '?intent=website') return WEBSITE_OFFER_PATH + search + hash;
  return null;
}
