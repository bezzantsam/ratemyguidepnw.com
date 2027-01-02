export const BRAND_NAME = 'Rate Your Guide';
export const PUBLIC_HOST = 'rateyourguide.com';
export const PUBLIC_ORIGIN = `https://${PUBLIC_HOST}`;
const PROFILE_PATH = /^\/(?:guides\/og-\d{7}(?:-[a-z0-9]+)*|washington\/wa-\d{3,})$/;
const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function canonicalProfileUrl(profilePath: string): string {
  // Patch 22: a national profile (/<state-slug>/<card-id>) is rated and claimed like an Oregon or Washington profile.
  if (!PROFILE_PATH.test(profilePath) && !isNationalProfilePath(profilePath)) throw new Error('Invalid guide profile path');
  return PUBLIC_ORIGIN + profilePath;
}

/** Profiles whose claim link (?intent=claim#claim-profile) survives sign-in without the Washington application flag. */
const opensClaim = (profilePath: string) => profilePath.startsWith('/guides/') || isNationalProfilePath(profilePath);

/** The review intent must also be supported by the agreed sign-in return contract. */
export function canonicalReviewRequestUrl(profilePath: string): string {
  return `${canonicalProfileUrl(profilePath)}?intent=review#write-review`;
}

export function canonicalPublishedReviewUrl(profilePath:string,id:string):string {
  if(!REVIEW_ID.test(id))throw new Error('Invalid review ID');
  return `${canonicalProfileUrl(profilePath)}#review-${id.toLowerCase()}`;
}

export function publishedReviewIdFromHash(hash:string):string|null {
  const match=hash.match(/^#review-([0-9a-f-]+)$/i);
  return match&&REVIEW_ID.test(match[1])?match[1].toLowerCase():null;
}

/** Accept only this profile or its review intent when restoring an authentication return. */
export function safeGuideReturnTo(candidate:string | null | undefined, profilePath:string, washingtonClaim=false):string {
  canonicalProfileUrl(profilePath); // Reject an invalid expected profile too.
  const reviewPath=`${profilePath}?intent=review#write-review`;
  if(candidate===profilePath||candidate===reviewPath)return candidate;
  if((washingtonClaim||opensClaim(profilePath))&&candidate===`${profilePath}?intent=claim#claim-profile`)return candidate;
  const prefix=`${profilePath}#review-`;
  if(candidate?.startsWith(prefix)&&publishedReviewIdFromHash(candidate.slice(profilePath.length)))return candidate;
  return profilePath;
}

/** Auth providers use the fragment for their response, so keep review intent in the query. */
export function guideAuthRedirectPath(candidate:string, profilePath:string, washingtonClaim=false):string {
  canonicalProfileUrl(profilePath);
  if (candidate === `${profilePath}?intent=review#write-review` || candidate === `${profilePath}?intent=review` ||
      candidate === `${profilePath}#write-review`) {
    return `${profilePath}?intent=review`;
  }
  if((washingtonClaim||opensClaim(profilePath))&&[`${profilePath}?intent=claim#claim-profile`,`${profilePath}?intent=claim`,`${profilePath}#claim-profile`].includes(candidate)) {
    return `${profilePath}?intent=claim`;
  }
  const hash=candidate.startsWith(`${profilePath}#`)?candidate.slice(profilePath.length):'';
  const id=publishedReviewIdFromHash(hash);
  if(id)return `${profilePath}?review=${id}`;
  const query=candidate.startsWith(`${profilePath}?review=`)?candidate.slice(`${profilePath}?review=`.length):'';
  if(REVIEW_ID.test(query))return `${profilePath}?review=${query.toLowerCase()}`;
  return profilePath;
}

/** Restore the review anchor only after the auth client has consumed its callback fragment. */
export function guideAuthRestoredPath(pathname:string, search:string, hash:string, profilePath:string, washingtonClaim=false):string | null {
  canonicalProfileUrl(profilePath);
  if(pathname!==profilePath)return null;
  if(search==='?intent=review'&&(hash===''||hash==='#write-review'))return `${profilePath}?intent=review#write-review`;
  if((washingtonClaim||opensClaim(profilePath))&&search==='?intent=claim'&&(hash===''||hash==='#claim-profile'))return `${profilePath}?intent=claim#claim-profile`;
  const match=search.match(/^\?review=([0-9a-f-]+)$/i);
  if(match&&REVIEW_ID.test(match[1])&&(hash===''||publishedReviewIdFromHash(hash)===match[1].toLowerCase()))return `${profilePath}#review-${match[1].toLowerCase()}`;
  return null;
}

// markets:start
// Single registry of live market pages (one generated catalog page per market at /<slug>).
// It feeds PUBLIC_PAGES below and, through lib/markets.ts, the /states index and the
// "Published coverage" lines. Plain data, alphabetical by slug. state is the US state the
// market belongs to (states are counted once however many markets they have); cards is the
// number of cards in app/<slug>/catalog.ts (tests/states-index.test.mjs checks it).
export type UsRegion = 'West' | 'Gulf Coast' | 'Southeast' | 'Mid-Atlantic' | 'Northeast' | 'Midwest' | 'Plains and Mountain West';
export const LIVE_MARKETS = [
  { slug: 'alabama', state: 'Alabama', usRegion: 'Gulf Coast', cards: 237 },
  { slug: 'alaska', state: 'Alaska', usRegion: 'West', cards: 299 },
  { slug: 'arizona', state: 'Arizona', usRegion: 'West', cards: 52 },
  { slug: 'arkansas', state: 'Arkansas', usRegion: 'Southeast', cards: 97 },
  { slug: 'california', state: 'California', usRegion: 'West', cards: 280 },
  { slug: 'colorado', state: 'Colorado', usRegion: 'Plains and Mountain West', cards: 131 },
  { slug: 'connecticut', state: 'Connecticut', usRegion: 'Northeast', cards: 101 },
  { slug: 'delaware', state: 'Delaware', usRegion: 'Mid-Atlantic', cards: 44 },
  { slug: 'florida', state: 'Florida', usRegion: 'Gulf Coast', cards: 959 },
  { slug: 'georgia', state: 'Georgia', usRegion: 'Southeast', cards: 100 },
  { slug: 'hawaii', state: 'Hawaii', usRegion: 'West', cards: 122 },
  { slug: 'idaho', state: 'Idaho', usRegion: 'Plains and Mountain West', cards: 71 },
  { slug: 'illinois', state: 'Illinois', usRegion: 'Midwest', cards: 81 },
  { slug: 'indiana', state: 'Indiana', usRegion: 'Midwest', cards: 40 },
  { slug: 'iowa', state: 'Iowa', usRegion: 'Midwest', cards: 37 },
  { slug: 'kansas', state: 'Kansas', usRegion: 'Plains and Mountain West', cards: 39 },
  { slug: 'kentucky', state: 'Kentucky', usRegion: 'Southeast', cards: 104 },
  { slug: 'louisiana', state: 'Louisiana', usRegion: 'Gulf Coast', cards: 187 },
  { slug: 'maine', state: 'Maine', usRegion: 'Northeast', cards: 125 },
  { slug: 'maryland', state: 'Maryland', usRegion: 'Mid-Atlantic', cards: 182 },
  { slug: 'massachusetts', state: 'Massachusetts', usRegion: 'Northeast', cards: 154 },
  { slug: 'michigan', state: 'Michigan', usRegion: 'Midwest', cards: 272 },
  { slug: 'minnesota', state: 'Minnesota', usRegion: 'Midwest', cards: 190 },
  { slug: 'mississippi', state: 'Mississippi', usRegion: 'Gulf Coast', cards: 118 },
  { slug: 'missouri', state: 'Missouri', usRegion: 'Midwest', cards: 100 },
  { slug: 'montana', state: 'Montana', usRegion: 'Plains and Mountain West', cards: 179 },
  { slug: 'nebraska', state: 'Nebraska', usRegion: 'Plains and Mountain West', cards: 26 },
  { slug: 'nevada', state: 'Nevada', usRegion: 'West', cards: 44 },
  { slug: 'new-hampshire', state: 'New Hampshire', usRegion: 'Northeast', cards: 63 },
  { slug: 'new-jersey', state: 'New Jersey', usRegion: 'Mid-Atlantic', cards: 150 },
  { slug: 'new-mexico', state: 'New Mexico', usRegion: 'Plains and Mountain West', cards: 92 },
  { slug: 'new-york', state: 'New York', usRegion: 'Mid-Atlantic', cards: 570 },
  { slug: 'north-carolina', state: 'North Carolina', usRegion: 'Southeast', cards: 225 },
  { slug: 'north-dakota', state: 'North Dakota', usRegion: 'Plains and Mountain West', cards: 46 },
  { slug: 'ohio', state: 'Ohio', usRegion: 'Midwest', cards: 451 },
  { slug: 'oklahoma', state: 'Oklahoma', usRegion: 'Plains and Mountain West', cards: 256 },
  { slug: 'pennsylvania', state: 'Pennsylvania', usRegion: 'Mid-Atlantic', cards: 327 },
  { slug: 'rhode-island', state: 'Rhode Island', usRegion: 'Northeast', cards: 75 },
  { slug: 'south-carolina', state: 'South Carolina', usRegion: 'Southeast', cards: 143 },
  { slug: 'south-dakota', state: 'South Dakota', usRegion: 'Plains and Mountain West', cards: 58 },
  { slug: 'tennessee', state: 'Tennessee', usRegion: 'Southeast', cards: 95 },
  { slug: 'texas', state: 'Texas', usRegion: 'Gulf Coast', cards: 445 },
  { slug: 'utah', state: 'Utah', usRegion: 'Plains and Mountain West', cards: 61 },
  { slug: 'vermont', state: 'Vermont', usRegion: 'Northeast', cards: 44 },
  { slug: 'virginia', state: 'Virginia', usRegion: 'Mid-Atlantic', cards: 152 },
  { slug: 'west-virginia', state: 'West Virginia', usRegion: 'Mid-Atlantic', cards: 44 },
  { slug: 'wisconsin', state: 'Wisconsin', usRegion: 'Midwest', cards: 177 },
  { slug: 'wyoming', state: 'Wyoming', usRegion: 'Plains and Mountain West', cards: 89 },
] as const satisfies readonly Readonly<{ slug: string; state: string; usRegion: UsRegion; cards: number }>[];
export const LIVE_MARKET_PATHS = LIVE_MARKETS.map((market) => `/${market.slug}` as const);
// markets:end

// National profile pages: /<state-slug>/<card-id> for the live markets. A path is only a candidate here; the page itself
// 404s unless the id is in lib/national-profiles/profile-ids.json (dynamicParams is off), and a thin profile carries noindex.
const NATIONAL_PROFILE_PATH = new RegExp('^/(?:' + LIVE_MARKETS.map((market) => market.slug).join('|') + ')/[a-z0-9]+(?:-[a-z0-9]+)*$');
export const isNationalProfilePath = (path: string) => NATIONAL_PROFILE_PATH.test(path);

// Markets with more than 150 cards: their regions have their own pages, /<state-slug>/areas/<region>[/<page>] (lib/state-areas.ts).
// A written list, so an address does not vanish when a count dips; tests/state-areas.test.mjs fails when a market outgrows it.
export const SPLIT_MARKET_SLUGS = [
  'alabama', 'alaska', 'california', 'florida', 'louisiana', 'maryland',
  'massachusetts', 'michigan', 'minnesota', 'montana', 'new-york', 'north-carolina',
  'ohio', 'oklahoma', 'pennsylvania', 'texas', 'virginia', 'wisconsin',
] as const satisfies readonly (typeof LIVE_MARKETS)[number]['slug'][];
// As above, a path is only a candidate here: the page 404s unless the region and page number exist.
const STATE_AREA_PATH = new RegExp('^/(?:' + SPLIT_MARKET_SLUGS.join('|') + ')/areas/[a-z0-9]+(?:-[a-z0-9]+)*(?:/(?:[2-9]|[1-9][0-9]))?$');
export const isStateAreaPath = (path: string) => STATE_AREA_PATH.test(path);

// Only these public directory, information, and market pages opt out of the private layout default.
export const PUBLIC_PAGES = [
  '/', '/guides', '/washington', '/explore', '/reviews', '/for-guides', '/guide-websites',
  '/about', '/guides/verification', '/privacy', '/terms', '/states', '/oregon', ...LIVE_MARKET_PATHS,
] as const;

export const FISHING_TRIP_SLUGS = [
  'buoy-10-salmon-guides', 'umpqua-river-fishing-guides', 'oregon-steelhead-guides',
  'washington-salmon-guides', 'washington-walleye-guides', 'banks-lake-potholes-reservoir-guides',
] as const;
export type FishingTripSlug = typeof FISHING_TRIP_SLUGS[number];

export function fishingTripPath(slug: FishingTripSlug) {
  return `/explore/${slug}` as const;
}

/** Fixed when the site is built: Vercel sets VERCEL_ENV for the build and the running server alike. */
export const isProductionBuild = () => process.env.VERCEL_ENV === 'production';

export function isProductionApex(host: string | null) {
  return isProductionBuild() && host?.toLowerCase() === PUBLIC_HOST;
}

export function isSearchPagePath(path: string) {
  return PUBLIC_PAGES.some(page => page === path) || PROFILE_PATH.test(path) || isNationalProfilePath(path) || isStateAreaPath(path) ||
    FISHING_TRIP_SLUGS.some(slug => fishingTripPath(slug) === path);
}

function shareMetadata(url: string, title: string, description: string) {
  const image = `${PUBLIC_ORIGIN}/share-card.png?v=2`;
  return {
    title, description,
    // The request-time header excludes query variants and noncanonical hosts.
    robots: isProductionBuild() ? null : {index: false, follow: false},
    alternates: {canonical: url},
    openGraph: {
      type: 'website' as const, url, title, description, siteName: BRAND_NAME,
      images: [{url: image, width: 1200, height: 630, alt: `${BRAND_NAME} fishing guide directory`}],
    },
    twitter: {card: 'summary_large_image' as const, title, description, images: [image]},
  };
}

export function publicPageMetadata(path: typeof PUBLIC_PAGES[number] | ReturnType<typeof fishingTripPath>, title: string, description: string) {
  return shareMetadata(PUBLIC_ORIGIN + path, title, description);
}

export function profileShareMetadata(profilePath: string, name: string, business: string | null, qualifier?: string) {
  const url = canonicalProfileUrl(profilePath);
  const person = name.trim();
  if (!person) throw new Error('A profile name is required');
  const state = profilePath.startsWith('/washington/') ? 'Washington' : 'Oregon';
  const company = business?.trim();
  const identity = company && company.toLowerCase() !== person.toLowerCase() ? `${person} (${company})` : person;
  const title = `${person} | ${state} fishing guide profile | ${BRAND_NAME}`;
  const record = qualifier && qualifier !== company ? ` · ${qualifier}` : '';
  const description = `View the ${state} fishing guide listing for ${identity}${record} and check for published angler reviews and ratings.`;
  return shareMetadata(url, title, description);
}

// Patch 44: the website preview (/site-preview/<or|wa|us>/<id>) is texted and e-mailed to guides, so its link unfurls with
// the site's share card and a title naming the business. It stays out of search: noindex, nofollow, no canonical.
const SITE_PREVIEW_PATH = /^\/site-preview\/(?:or|wa|us)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SITE_PREVIEW_ROBOTS = {index: false, follow: false, nocache: true, googleBot: {index: false, follow: false}} as const;

export function sitePreviewShareMetadata(previewPath: string, business: string) {
  if (!SITE_PREVIEW_PATH.test(previewPath)) throw new Error('Invalid website preview path');
  const name = business.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('A business name is required');
  const {openGraph, twitter} = shareMetadata(PUBLIC_ORIGIN + previewPath, `A free website preview for ${name}`,
    `See the website ${BRAND_NAME} could build for ${name}, made from its listing. Nothing is published until you say so.`);
  return {
    title: `Website preview: ${name} | ${BRAND_NAME}`,
    description: `A free website preview for ${name}, built from its ${BRAND_NAME} listing.`,
    robots: SITE_PREVIEW_ROBOTS, openGraph, twitter,
  };
}
