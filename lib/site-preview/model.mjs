// Patch 43: the guide website preview, as data. Pure: no DOM, no React, no database. The page (app/site-preview/...)
// reads the listing and the public records, this module turns them into the sections of a one-page guide website, and
// components/SitePreview.tsx draws them.
//
// Rule: every line comes from the guide's own published facts (claim intake / "From the captain", published trips,
// photos) or from public records the profile page already shows (registry, directory card, published reviews). Nothing
// is invented: no prices that were not published, no phone numbers, no e-mail, no reviews, no claims. A section with
// nothing to show is left out; `gaps` lists what the guide could add, shown only in the preview banner.
import {amenitySummary, monthChoices, monthRanges, validAmenities} from '../guide-amenities/schema.mjs';
import {projectFishingOptionIds, projectFishingTripTargets, selectableFishingOptions} from '../captain-fishing/catalog.mjs';
import {PREVIEW_THEMES, sitePreviewPath} from './paths.mjs';
import {FOUNDING_OFFER, WEBSITE_PLANS} from '../website-plans/plans.mjs';

export const THEME_LABELS = Object.freeze({river: 'River', coast: 'Coast', classic: 'Classic'});
export const STARTER_MONTHLY = WEBSITE_PLANS[0].monthly;
export const PREVIEW_HEADLINE = 'Preview — this is what your site could look like.';
export const PREVIEW_OFFER = `Founding guides: first ${FOUNDING_OFFER.trialDays} days free, then $${STARTER_MONTHLY}/month.`;
export const CLAIM_FIRST_CTA = 'Claim your free listing — then get this site';
export const CONTACT_PLACEHOLDER = 'Your phone & email here';
export const STATE_NAMES = Object.freeze({OR: 'Oregon', WA: 'Washington'});

const durations = {unspecified: '', half_day: 'Half day', full_day: 'Full day', multi_day: 'Multi-day'};
const bookingStyles = {call_to_confirm: 'Confirm with the guide', per_seat: 'Per seat', private_boat: 'Private boat', both: 'Per seat or private boat'};
const priceBases = {per_person: 'per person', per_boat: 'whole boat'};
const methodLabels = new Map(selectableFishingOptions('method').map(option => [option.id, option.label]));

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const unique = values => {
  const seen = new Set(), out = [];
  for (const value of values.map(clean)) {
    const key = value.toLowerCase();
    if (value && !seen.has(key)) { seen.add(key); out.push(value); }
  }
  return out;
};
const sameName = (a, b) => !!a && !!b && a.toLowerCase().replace(/[^a-z0-9]+/g, '') === b.toLowerCase().replace(/[^a-z0-9]+/g, '');
const listText = items => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** "$250 per person" from a published advertised trip rate ({cents, basis}); null for anything else. */
export function priceText(price) {
  if (!price || !Number.isSafeInteger(price.cents) || price.cents < 0 || !Object.hasOwn(priceBases, price.basis)) return null;
  const dollars = Math.floor(price.cents / 100).toLocaleString('en-US'), cents = price.cents % 100;
  return `$${dollars}${cents ? '.' + String(cents).padStart(2, '0') : ''} ${priceBases[price.basis]}`;
}

/** Stars for an average (one decimal): {value: '4.8', full: 4, half: true}. */
export function starRating(average) {
  if (typeof average !== 'number' || !Number.isFinite(average) || average < 1 || average > 5) return null;
  const rounded = Math.round(average * 10) / 10;
  const halves = Math.round(average * 2) / 2;
  return {value: rounded.toFixed(1), full: Math.floor(halves), half: halves % 1 !== 0};
}

/** A short excerpt of a review, cut at a word boundary. */
export function excerpt(text, max = 260) {
  const body = clean(text);
  if (body.length <= max) return body;
  const cut = body.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : body.slice(0, max)).replace(/[\s,;:.–—-]+$/, '')}…`;
}

const COAST = /\b(ocean|offshore|nearshore|inshore|flats?|bays?|sound|coast(al)?|salt ?water|marine|gulf|harbou?r|marina|reef|buoy|charters?|surf|dory|blue ?water|keys|beach|island|estuary|jetty|halibut|tuna|rockfish|bottomfish|crab(bing)?|snapper|grouper|marlin|sailfish|mahi|wahoo|redfish|tarpon)\b/g;
const RIVER = /\b(rivers?|creeks?|streams?|forks?|wade|fly|drift ?boat|drift|rapids|canyon|steelhead|trout|raft|sled|jet ?boat)\b/g;
const LAKE = /\b(lakes?|reservoirs?|ponds?|bass|walleye|crappie|muskie|pike|perch|kokanee)\b/g;
const count = (text, pattern) => (text.match(pattern) ?? []).length;

/** The default look from the guide's waters: coast for salt water, river for rivers, classic for lakes or unknown. */
export function defaultTheme(texts) {
  const text = texts.filter(value => typeof value === 'string').join(' \n ').toLowerCase().replace(/[-_]/g, ' ');
  const scores = {river: count(text, RIVER), coast: count(text, COAST), classic: count(text, LAKE)};
  const best = Math.max(scores.river, scores.coast, scores.classic);
  if (best === 0) return 'classic';
  return PREVIEW_THEMES.find(theme => scores[theme] === best);
}

export const isTheme = value => PREVIEW_THEMES.includes(value);

function publishedTrips(trips) {
  if (!trips || !Array.isArray(trips.offerings)) return {offerings: [], vessels: []};
  return {offerings: trips.offerings.filter(trip => trip && clean(trip.title)), vessels: Array.isArray(trips.vessels) ? trips.vessels : []};
}

function tripCard(trip, vessel) {
  const months = [...new Set(trip.months ?? [])].filter(month => month >= 1 && month <= 12).sort((a, b) => a - b);
  const methods = projectFishingOptionIds(trip.methodIds ?? [], 'method').flatMap(id => methodLabels.get(id) ?? []);
  const targets = projectFishingTripTargets(trip.species ?? [], trip.methodIds ?? []);
  const place = unique(trip.waterway === trip.launchArea ? [trip.waterway] : [trip.waterway, trip.launchArea]);
  const boat = vessel ? [clean(vessel.label), vessel.lengthFt !== undefined && `${vessel.lengthFt} ft`,
    vessel.maxAnglers && `up to ${vessel.maxAnglers} anglers`, vessel.covered && 'covered', vessel.heated && 'heated'].filter(Boolean).join(' · ') : '';
  const details = [
    targets.length && {label: 'Targets', value: targets.join(', ')},
    months.length && {label: 'Season', value: monthRanges(months.map(month => monthChoices[month - 1].value))},
    methods.length && {label: 'Methods', value: methods.join(', ')},
    boat && {label: 'Boat', value: boat},
  ].filter(Boolean);
  return {
    id: trip.id, title: clean(trip.title), place: place.join(' · '),
    meta: [durations[trip.duration], bookingStyles[trip.bookingStyle]].filter(Boolean),
    price: priceText(trip.tripFeatures?.price), details,
  };
}

export const FALLBACK_TITLE = 'Your guide business';

// Name: the captain's own business name (claim intake), then the listing's business, then the listing name. '' if none.
const businessName = (listing, facts) =>
  clean(facts?.businessName) || clean(listing?.business) || clean(listing?.person) || clean(listing?.captain);

/**
 * The name the preview shows for a listing: the page heading, the tab title and the share card all use this one
 * resolver, so they never disagree. `amenities` are the published captain facts (or null).
 */
export function previewDisplayName({listing, amenities = null} = {}) {
  return businessName(listing, validAmenities(amenities) ? amenities : null) || FALLBACK_TITLE;
}

/**
 * input:
 *   listing   {jurisdiction, sourceId, profilePath, person?, business?, captain?, state?, region?, locations?: [{kind, value}],
 *              notes?, areas?, publicWaters?, waterTypes?, species?, vessel?, activity?}
 *   amenities captain facts (rmg_guide_amenities_public_v1), or null
 *   trips     published trips {vessels, offerings}, or null
 *   reviews   {count, averageQuality, reviews: [{id, quality, body, tripMonth}]}, or null
 *   photos    [{slot, id}] (slot 0 = portrait), or null
 *   photoUrl  (id) => image address
 *   claimed   true / false / null (unknown)
 *   theme     the ?theme= value, if any
 */
export function buildSitePreview({listing, amenities = null, trips = null, reviews = null, photos = null, photoUrl = () => '', claimed = null, theme} = {}) {
  const facts = validAmenities(amenities) ? amenities : null;
  const summary = facts ? amenitySummary(facts) : {groups: [], note: null, business: null};
  const group = id => summary.groups.find(entry => entry.id === id)?.items ?? [];
  const {offerings, vessels} = publishedTrips(trips);

  const title = businessName(listing, facts);
  const personName = clean(listing.captain) || clean(listing.person);
  const person = personName && !sameName(personName, title) ? personName : '';
  const state = clean(listing.state) || STATE_NAMES[listing.jurisdiction] || '';

  const located = (listing.locations ?? []).find(location => location.kind === 'departure' || location.kind === 'base');
  const homePort = clean(facts?.homePort);
  const location = homePort ? (state && !homePort.toLowerCase().includes(state.toLowerCase()) && !/,\s*[A-Z]{2}$/.test(homePort) ? `${homePort}, ${state}` : homePort)
    : located ? clean(located.value)
    : clean(listing.region) && state ? `${clean(listing.region)}, ${state}`
    : clean(listing.notes) ? clean(listing.notes) : state;

  // Waters: the captain's own, then waters the guide advertises on their own website, then directory water types,
  // then the registry's service areas.
  const captainWaters = group('waters');
  const tripWaters = unique(offerings.map(trip => trip.waterway));
  const waters = captainWaters.length ? {label: 'Waters', items: captainWaters}
    : tripWaters.length ? {label: 'Waters', items: tripWaters}
    : listing.publicWaters?.length ? {label: 'Waters', items: unique(listing.publicWaters)}
    : listing.waterTypes?.length ? {label: 'Water types', items: unique(listing.waterTypes)}
    : listing.areas?.length ? {label: 'Service areas', items: unique(listing.areas)}
    : null;
  const species = unique([...group('species'), ...offerings.flatMap(trip => projectFishingTripTargets(trip.species ?? [], trip.methodIds ?? [])),
    ...(group('species').length || offerings.length ? [] : listing.species ?? [])]);
  const monthValues = new Set([...(facts?.months ?? []),
    ...offerings.flatMap(trip => (trip.months ?? []).filter(month => month >= 1 && month <= 12).map(month => monthChoices[month - 1].value))]);
  const season = monthValues.size ? monthRanges([...monthValues]) : '';
  const tripStyles = group('trips');

  const tripCards = offerings.map(trip => tripCard(trip, vessels.find(boat => boat.id === trip.vesselId)));

  const boatGroups = ['boat', 'safety', 'gear', 'suits', 'extras'].flatMap(id => {
    const entry = summary.groups.find(item => item.id === id);
    return entry ? [{label: entry.label === 'Suits' ? 'Good for' : entry.label, items: entry.items}] : [];
  });
  if (!summary.groups.some(entry => entry.id === 'boat') && clean(listing.vessel)) boatGroups.unshift({label: 'Boat', items: [clean(listing.vessel)]});

  const experience = group('experience');
  const sorted = Array.isArray(photos) ? [...photos].filter(photo => photo && Number.isInteger(photo.slot) && typeof photo.id === 'string').sort((a, b) => a.slot - b.slot) : [];
  const portrait = sorted.find(photo => photo.slot === 0);
  const tripPhotos = sorted.filter(photo => photo.slot > 0);
  const subject = title || person;
  const picture = (photo, alt) => ({src: photoUrl(photo.id), alt});

  const stars = reviews && reviews.count > 0 ? starRating(reviews.averageQuality) : null;
  const quotes = stars ? (reviews.reviews ?? []).filter(review => clean(review.body).length >= 20).slice(0, 3).map(review => ({
    id: review.id, quality: review.quality, text: excerpt(review.body),
    when: typeof review.tripMonth === 'string' && /^\d{4}-\d{2}$/.test(review.tripMonth)
      ? new Date(`${review.tripMonth}-01T12:00:00Z`).toLocaleDateString('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'}) : null,
  })) : [];

  // The headline under the name, from facts only.
  const fishing = species.length ? `${listText(species.slice(0, 2))} fishing` : listing.activity && !/fishing/i.test(listing.activity) ? 'Guided trips' : 'Guided fishing';
  const where = waters && waters.label === 'Waters' ? ` · ${waters.items.slice(0, 2).join(', ')}` : '';
  const tagline = `${fishing.charAt(0).toUpperCase()}${fishing.slice(1)}${where}`;

  const themeId = isTheme(theme) ? theme : defaultTheme([
    ...(facts?.waters ?? []), ...captainWaters, clean(facts?.watersOther), ...(facts?.tripStyles ?? []), clean(facts?.boatType),
    ...tripWaters, ...offerings.map(trip => trip.launchArea), ...(listing.publicWaters ?? []), ...(listing.waterTypes ?? []),
    ...(listing.locations ?? []).map(entry => entry.value), clean(listing.region), clean(listing.vessel), ...species.slice(0, 6),
  ]);
  const source = {jurisdiction: listing.jurisdiction, sourceId: listing.sourceId};
  const themes = PREVIEW_THEMES.map(id => ({id, label: THEME_LABELS[id], href: sitePreviewPath(source, id), current: id === themeId}));

  const gaps = [
    !tripCards.length && 'Add your trips and rates to fill in a Trips section.',
    !tripPhotos.length && !portrait && 'Add a portrait and trip photos for the header and gallery.',
    !boatGroups.length && 'Add your boat and safety details to fill this in.',
    !summary.note && !experience.length && 'Add a few words about yourself and your years guiding.',
    !stars && 'Reviews from your clients on Rate Your Guide appear here.',
    'Your phone, email and booking details go in Contact.',
  ].filter(Boolean);

  return {
    theme: themeId, themes, title: title || FALLBACK_TITLE, person, tagline, location, state,
    profilePath: listing.profilePath, claimed: claimed === true,
    hero: tripPhotos[0] ? picture(tripPhotos[0], `Fishing trip with ${subject}`) : null,
    about: summary.note || experience.length || portrait || tripStyles.length
      ? {note: summary.note, experience, tripStyles, portrait: portrait ? picture(portrait, `${person || subject}, guide`) : null} : null,
    trips: tripCards,
    fishing: species.length || waters || season ? {species, waters, season} : null,
    boat: boatGroups,
    gallery: tripPhotos.slice(1, 7).map((photo, index) => picture(photo, `Trip photo ${index + 2} from ${subject}`)),
    reviews: stars ? {count: reviews.count, stars, quotes} : null,
    bookTrips: tripCards.map(trip => trip.title),
    gaps,
  };
}
