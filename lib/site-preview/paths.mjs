// Patch 43: addresses of the website preview (/site-preview/<or|wa|us>/<profile id>). Pure and tiny, so client components
// (claim form, owner area, admin cards) can link to a preview without loading any listing data.
// The id is the listing's own public profile id: an Oregon profile slug (og-0002193), a Washington id (wa-144) or a
// national card id (ks-flint-oak). An Oregon registration (OG.0002193) is accepted too and turned into its slug.
export const SITE_PREVIEW_BASE = '/site-preview';
export const PREVIEW_THEMES = Object.freeze(['river', 'coast', 'classic']);

const OREGON_SLUG = /^og-\d{7}(?:-[a-z0-9]+)*$/;
const OREGON_REGISTRATION = /^OG\.\d{7}(?:\.[A-Z0-9&]+)?$/;
const WASHINGTON_ID = /^wa-\d{3,9}$/;
const NATIONAL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The Oregon profile slug, exactly as lib/registry.ts guideSlug() makes it. */
export const oregonSlug = registration => registration.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

/** {jurisdiction: 'OR'|'WA'|'US', id} for a preview URL's two segments, or null. */
export function parsePreviewParams(segment, rawId) {
  const id = typeof rawId === 'string' ? decodeURIComponent(rawId) : '';
  if (!id || id.length > 100) return null;
  switch (segment) {
    case 'or': return OREGON_SLUG.test(id) ? {jurisdiction: 'OR', id} : OREGON_REGISTRATION.test(id) ? {jurisdiction: 'OR', id: oregonSlug(id)} : null;
    case 'wa': return WASHINGTON_ID.test(id) ? {jurisdiction: 'WA', id} : null;
    case 'us': return NATIONAL_ID.test(id) && !OREGON_SLUG.test(id) && !WASHINGTON_ID.test(id) ? {jurisdiction: 'US', id} : null;
    default: return null;
  }
}

/** The preview of a listing by its review / claim identity, or null for an id that cannot have one. */
export function sitePreviewPath({jurisdiction, sourceId} = {}, theme) {
  if (typeof sourceId !== 'string') return null;
  const parsed = jurisdiction === 'OR' ? parsePreviewParams('or', sourceId) : jurisdiction === 'WA' ? parsePreviewParams('wa', sourceId)
    : jurisdiction === 'US' ? parsePreviewParams('us', sourceId) : null;
  if (!parsed) return null;
  const path = `${SITE_PREVIEW_BASE}/${parsed.jurisdiction.toLowerCase()}/${parsed.id}`;
  return PREVIEW_THEMES.includes(theme) ? `${path}?theme=${theme}` : path;
}

/** The preview of the listing at a public profile path (/guides/<slug>, /washington/<id>, /<state>/<card id>), or null. */
export function sitePreviewPathForProfile(profilePath) {
  if (typeof profilePath !== 'string') return null;
  const match = profilePath.match(/^\/([a-z]+(?:-[a-z]+)*)\/([A-Za-z0-9.&-]{1,100})$/);
  if (!match) return null;
  const [, section, id] = match;
  const segment = section === 'guides' ? 'or' : section === 'washington' ? 'wa' : 'us';
  const parsed = parsePreviewParams(segment, id);
  return parsed ? `${SITE_PREVIEW_BASE}/${segment}/${parsed.id}` : null;
}

/** A claim's website request is filed with the note "Asked for a website while claiming <profile path>." (patch 38). */
export function sitePreviewPathForRequestNotes(notes) {
  const match = typeof notes === 'string' ? notes.match(/while claiming (\/[a-z-]+\/[A-Za-z0-9.&-]{1,100})\.?/) : null;
  return match ? sitePreviewPathForProfile(match[1].replace(/\.+$/, '')) : null;
}

/** "Get this website": the website request form on /guide-websites, with the business name and state filled in. */
export function websiteRequestHref(businessName, state) {
  const params = new URLSearchParams({business: String(businessName ?? '').slice(0, 120)});
  if (typeof state === 'string' && /^[A-Z]{2}$/.test(state)) params.set('state', state);
  return `/guide-websites?${params.toString()}#website-request`;
}
