// Captain-volunteered facts collected when a guide claims a listing (migrations 28 and 32). One flat object per claim.
// A key that is absent means "not answered"; false / 'bring-own' etc. are real answers. Every short list here is
// pinned, value for value, in rmg_private.valid_guide_amenities_v1 (28, replaced by 32-claim-intake.sql); the named
// waters catalog is pinned here and format-checked in SQL. tests/guide-amenities.test.mjs checks both agree.
import {fishingGearGroups,selectableFishingOptions} from '../captain-fishing/catalog.mjs';
import {validBoatLengthFt} from '../trip-features/model.mjs';
import {canonicalDepartureName,selectableSpeciesLabels,tripDeparturePorts} from '../trip-features/catalog.mjs';
import {namedWaters,sharedWaterName} from '../trip-features/waters.mjs';
import speciesCatalog from '../guide-offerings/species.json' with {type: 'json'};

// Stored boat styles are the trip editor's vessel types (CaptainTripFields), so both editors share one vocabulary.
// Labels differ only to say clearly what each dory is; stored values never change.
export const boatTypes = Object.freeze([
  Object.freeze({value: 'Sled / jet boat', label: 'Sled / jet boat', aliases: ['sled', 'jet boat', 'jetboat', 'jet sled']}),
  Object.freeze({value: 'Ocean charter boat', label: 'Ocean charter boat', aliases: ['charter boat', 'ocean boat', 'offshore boat']}),
  Object.freeze({value: 'Drift boat', label: 'Drift boat / river dory (McKenzie style)',
    aliases: ['drift boat', 'driftboat', 'drift boats', 'dory', 'dories', 'river dory', 'mckenzie', 'mckenzie boat', 'mckenzie river boat']}),
  Object.freeze({value: 'Raft', label: 'Raft', aliases: ['raft', 'rafts', 'pontoon', 'cataraft']}),
  Object.freeze({value: 'Surf-launched dory', label: 'Surf-launched dory (Pacific City style)',
    aliases: ['dory', 'dories', 'surf dory', 'surf-launched dory', 'beach-launched dory', 'pacific city dory', 'dory boat', 'dory fishing']}),
  Object.freeze({value: 'Catamaran', label: 'Catamaran', aliases: ['catamaran', 'cat boat']}),
  Object.freeze({value: 'Other / varies', label: 'Other / varies', aliases: []}),
]);
export const boatTypeValues = Object.freeze(boatTypes.map(type => type.value));

const choice = (value, label) => Object.freeze({value, label});
export const lifeJacketTypes = Object.freeze([
  choice('auto-inflating', 'Auto-inflating'), choice('manual-inflating', 'Manual-inflate'), choice('foam', 'Foam (Type II/III)'),
]);
export const rodTypes = Object.freeze([
  choice('spinning', 'Spinning'), choice('baitcasting', 'Baitcasting'), choice('conventional', 'Conventional / levelwind'),
  choice('fly', 'Fly'), choice('centerpin', 'Centerpin'), choice('spey', 'Spey / two-handed'),
]);
// The trip editor's electronics group (lib/captain-fishing/catalog.mjs), same ids and labels.
export const electronics = Object.freeze(
  fishingGearGroups.find(group => group.id === 'electronics').options.map(option => choice(option.id, option.label)));
export const languages = Object.freeze([
  choice('english', 'English'), choice('spanish', 'Spanish'), choice('french', 'French'), choice('german', 'German'),
  choice('portuguese', 'Portuguese'), choice('italian', 'Italian'), choice('japanese', 'Japanese'), choice('korean', 'Korean'),
  choice('mandarin', 'Mandarin'), choice('cantonese', 'Cantonese'), choice('vietnamese', 'Vietnamese'), choice('tagalog', 'Tagalog'),
  choice('russian', 'Russian'), choice('asl', 'American Sign Language'),
]);
// The boat fish-care values the trip editor stores (structured-guide-offerings-v1.sql).
export const fishCare = Object.freeze([
  choice('Bleeding', 'Bleeding'), choice('Icing', 'Icing'), choice('Filleting', 'Cleaning / filleting'), choice('Bagging', 'Bagging'),
]);
export const rodsProvided = Object.freeze([
  choice('provided', 'Provided'), choice('bring-own', 'Bring your own'), choice('either', 'Either: ours or yours'),
]);
export const licenseSales = Object.freeze([
  choice('sold-on-board', 'Sold on board'), choice('buy-before', 'Buy before the trip'),
]);

// ---------- "Your business & where you fish" (migration 32) ----------
// Waters: the trip editor's named-waters catalog (Oregon and Washington), stored by id. Shared Columbia reaches keep
// their own ids but display (and search) as one water.
export const waterChoices = Object.freeze(namedWaters.map(water => choice(water.id, water.name)));
export const maxWaters = 40;
// Database rule for a water id (format only; the catalog itself is pinned here). Tests check every id passes.
export const waterIdPattern = '^(or|wa)-[a-z0-9]+(-[a-z0-9]+)*$';
const waterIdRule = new RegExp(waterIdPattern);
// Species: the trip editor's picker labels (species.json through selectableSpeciesLabels), stored as shown.
export const speciesChoices = Object.freeze(selectableSpeciesLabels(speciesCatalog).map(label => choice(label, label)));
// Methods: the trip editor's selectable methods (lib/captain-fishing/catalog.mjs), same ids and labels.
export const methodChoices = Object.freeze(selectableFishingOptions('method').map(option => choice(option.id, option.label)));
// How the trip is fished. Boat styles mirror the boat types above; bank and walk-and-wade have no boat.
export const tripStyles = Object.freeze([
  choice('drift-boat', 'Drift boat'), choice('sled', 'Sled / jet boat'), choice('power-boat', 'Power boat (river, bay or lake)'),
  choice('ocean-charter', 'Ocean charter'), choice('surf-dory', 'Surf-launched dory'), choice('raft', 'Raft'),
  choice('bank', 'Bank fishing'), choice('walk-wade', 'Walk & wade'),
]);
export const monthChoices = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  .map(label => choice(label.toLowerCase(), label)));
export const tripLengths = Object.freeze([
  choice('half-day', 'Half day'), choice('full-day', 'Full day'), choice('multi-day', 'Multi-day'),
]);
// https only, no credentials or spaces; a plain host name (letters, digits, hyphens) with a letters-only top level.
// The same pattern is in the SQL validator; tests check it is copied exactly.
export const websitePattern = "^https://([A-Za-z0-9](-*[A-Za-z0-9])*[.])+[A-Za-z]{2,63}(:[0-9]{1,5})?([/?#][A-Za-z0-9._~%!$&'()*+,;=:@/?#-]*)?$";
const websiteRule = new RegExp(websitePattern);
export const maxWebsite = 200;
export function validWebsite(value) {
  return typeof value === 'string' && value.length <= maxWebsite && websiteRule.test(value);
}
/** A typed website as stored: trimmed, https:// added when no scheme was typed, scheme and host lower-cased. */
export function normalizeWebsite(value) {
  if (typeof value !== 'string') return undefined;
  let text = value.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  const match = text.match(/^(https:\/\/)([^/?#:]+)(.*)$/i);
  if (match) text = `https://${match[2].toLowerCase()}${match[3]}`;
  return validWebsite(text) ? text : undefined;
}

const portNorm = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const portByLabel = new Map();
for (const port of tripDeparturePorts) {
  for (const label of [port.name, ...port.aliases]) if (!portByLabel.has(portNorm(label))) portByLabel.set(portNorm(label), port);
}
/** The catalog departure a typed home port names (by name or alias, any case), or undefined. */
export function catalogPort(text) { return portByLabel.get(portNorm(text)); }
/** Home port as stored: the trip editor's departure canonicalisation (Oregon town aliases), catalog spelling for an exact name. */
export function canonicalHomePort(text) {
  const named = canonicalDepartureName(text);
  const port = catalogPort(named);
  return port && portNorm(port.name) === portNorm(named) ? port.name : named;
}

const yesNo = (key, label, yes, no) => Object.freeze({key, kind: 'boolean', label, yes, no});
const pick = (key, label, options) => Object.freeze({key, kind: 'enum', label, options});
const many = (key, label, options) => Object.freeze({key, kind: 'list', label, options});
const count = (key, label, min, max) => Object.freeze({key, kind: 'integer', label, min, max});
const words = (key, label, max) => Object.freeze({key, kind: 'text', label, max});

const waters = (key, label, max) => Object.freeze({key, kind: 'waters', label, options: waterChoices, max});
const url = (key, label, max) => Object.freeze({key, kind: 'url', label, max});

export const amenitySections = Object.freeze([
  Object.freeze({id: 'business', label: 'Your business & where you fish', fields: Object.freeze([
    words('businessName', 'Business name (or doing-business-as)', 120),
    words('legalName', 'Legal business name, if different', 120),
    url('website', 'Website', maxWebsite),
    words('homePort', 'Home town or launch port', 80),
    waters('waters', 'Waters you fish', maxWaters),
    words('watersOther', 'Other waters', 200),
    many('species', 'Species you guide for', speciesChoices),
    words('speciesOther', 'Other species', 120),
    many('tripStyles', 'How you fish', tripStyles),
    many('methods', 'Methods', methodChoices),
    many('months', 'Months you guide', monthChoices),
    many('tripLengths', 'Trip lengths you offer', tripLengths),
    count('yearsGuiding', 'Years guiding', 1, 70),
  ])}),
  Object.freeze({id: 'boat', label: 'Boat & comfort', fields: Object.freeze([
    yesNo('heated', 'Heated cabin or boat', 'heated', 'not heated'),
    yesNo('covered', 'Covered or enclosed boat', 'covered', 'open boat'),
    yesNo('restroom', 'Onboard restroom', 'restroom', 'no restroom'),
    yesNo('shade', 'Shade from the sun', 'shade', 'no shade'),
    yesNo('seating', 'A seat for every angler', 'seats for all', 'limited seating'),
    pick('boatType', 'Boat style', boatTypes),
    Object.freeze({key: 'boatLengthFt', kind: 'length', label: 'Boat length (feet)'}),
    count('maxParty', 'Largest party you take', 1, 60),
  ])}),
  Object.freeze({id: 'safety', label: 'Safety', fields: Object.freeze([
    yesNo('lifeJackets', 'Life jackets provided', 'life jackets provided', 'bring your own life jacket'),
    many('lifeJacketTypes', 'Life jacket type', lifeJacketTypes),
    yesNo('kidsLifeJackets', "Kids' sizes available", "kids' sizes", "no kids' sizes"),
    yesNo('firstAidKit', 'First-aid kit on board', 'first-aid kit', 'no first-aid kit'),
    yesNo('captainFirstAid', 'Captain CPR / first-aid certified', 'CPR/first-aid certified captain', 'captain not CPR/first-aid certified'),
    yesNo('uscgLicensed', 'USCG-licensed captain (self-declared)', 'USCG-licensed captain (self-declared)', 'not USCG-licensed'),
    yesNo('vhfRadio', 'VHF radio', 'VHF radio', 'no VHF radio'),
    yesNo('epirb', 'EPIRB or PLB beacon', 'EPIRB/PLB', 'no EPIRB/PLB'),
  ])}),
  Object.freeze({id: 'gear', label: 'Fishing gear', fields: Object.freeze([
    pick('rodsProvided', 'Rods & reels', rodsProvided),
    many('rodTypes', 'Rod & reel types', rodTypes),
    words('gearBrands', 'Brands you use (optional)', 120),
    many('electronics', 'Electronics', electronics),
    yesNo('baitTackle', 'Bait & tackle included', 'bait & tackle included', 'bait & tackle extra'),
    pick('licenses', 'Fishing licenses', licenseSales),
    words('licenseWhere', 'Where to buy a license (optional)', 120),
  ])}),
  Object.freeze({id: 'suits', label: 'Who it suits', fields: Object.freeze([
    yesNo('kidFriendly', 'Kid-friendly', 'kid-friendly', 'not for kids'),
    count('minAge', 'Minimum age (if kid-friendly)', 1, 17),
    yesNo('beginnerFriendly', 'Beginner-friendly', 'beginner-friendly', 'experienced anglers'),
    yesNo('accessible', 'Wheelchair / limited-mobility accessible', 'wheelchair/limited-mobility accessible', 'not wheelchair accessible'),
    yesNo('petsAllowed', 'Pets allowed', 'pets allowed', 'no pets'),
    many('languages', 'Languages spoken', languages),
    words('languagesOther', 'Other languages', 60),
  ])}),
  Object.freeze({id: 'extras', label: 'Catch & extras', fields: Object.freeze([
    many('fishCare', 'Fish care done for you', fishCare),
    yesNo('vacuumSealing', 'Vacuum sealing / packing', 'vacuum sealing', 'no vacuum sealing'),
    yesNo('photos', 'Trip photos taken for you', 'trip photos', 'no trip photos'),
    yesNo('foodDrinks', 'Food or drinks provided', 'food & drinks', 'bring your own food'),
    yesNo('hotelPickup', 'Hotel pickup', 'hotel pickup', 'no hotel pickup'),
  ])}),
  Object.freeze({id: 'note', label: 'Anything else', fields: Object.freeze([
    words('note', 'Anything else clients should know', 280),
  ])}),
]);
export const amenityFields = Object.freeze(amenitySections.flatMap(section => section.fields));
const fieldByKey = new Map(amenityFields.map(field => [field.key, field]));
export const amenityKeys = Object.freeze(amenityFields.map(field => field.key));
export const maxAmenitiesBytes = 10000;

// Same rejection as the database: C0/C1 controls (newlines included), zero-width and bidi controls, markup brackets,
// and contact details (email, web address, phone number), which stay behind verified profile links.
const unsafeText = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff<>]/u;
const contact = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(https?:\/\/|www\.)|([0-9]{3}[-. ]?){2}[0-9]{4})/i;

/** A trimmed, safe single-line text of 1..max code points, or undefined. */
export function amenityText(value, max) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const size = Array.from(text).length;
  return size >= 1 && size <= max && !unsafeText.test(text) && !contact.test(text) ? text : undefined;
}

const waterById = new Map(namedWaters.map(water => [water.id, water]));

function validValue(field, value) {
  switch (field.kind) {
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return typeof value === 'string' && field.options.some(option => option.value === value);
    case 'list': return Array.isArray(value) && value.length >= 1 && value.length <= field.options.length &&
      value.every(item => typeof item === 'string' && field.options.some(option => option.value === item)) &&
      new Set(value).size === value.length;
    case 'integer': return Number.isInteger(value) && value >= field.min && value <= field.max;
    case 'length': return validBoatLengthFt(value);
    case 'text': return typeof value === 'string' && amenityText(value, field.max) === value;
    case 'url': return validWebsite(value);
    case 'waters': return Array.isArray(value) && value.length >= 1 && value.length <= field.max &&
      value.every(item => typeof item === 'string' && item.length <= 60 && waterIdRule.test(item)) && new Set(value).size === value.length;
    default: return false;
  }
}

/** Strict check of a stored or submitted payload: known keys only, typed values, cross-field rules. */
export function validAmenities(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const keys = Object.keys(value);
  if (!keys.every(key => fieldByKey.has(key) && validValue(fieldByKey.get(key), value[key]))) return false;
  // A minimum age belongs to a kid-friendly answer; life jacket details contradict "no life jackets".
  if (Object.hasOwn(value, 'minAge') && value.kidFriendly !== true) return false;
  if (value.lifeJackets === false && (Object.hasOwn(value, 'lifeJacketTypes') || value.kidsLifeJackets === true)) return false;
  return new TextEncoder().encode(JSON.stringify(value)).length <= maxAmenitiesBytes;
}

/**
 * A payload a captain may save now: validAmenities plus every water in today's catalog. Stored payloads are read with
 * validAmenities alone (the database's rule), so a water later dropped from the catalog never hides a profile.
 */
export function validAmenitiesInput(value) {
  return validAmenities(value) && (value.waters ?? []).every(id => waterById.has(id));
}

/**
 * Normalise a form draft for submission: drops not-answered entries (undefined / null / empty list / blank text),
 * trims text. Returns null when the result is invalid.
 */
export function normalizeAmenities(draft) {
  if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) return null;
  const out = {};
  for (const [key, raw] of Object.entries(draft)) {
    const field = fieldByKey.get(key);
    if (!field) return null;
    if (raw === undefined || raw === null || (Array.isArray(raw) && !raw.length) || (typeof raw === 'string' && !raw.trim())) continue;
    if (field.kind === 'text') {
      const text = amenityText(raw, field.max);
      if (text === undefined) return null;
      out[key] = key === 'homePort' ? canonicalHomePort(text) : text;
    } else if (field.kind === 'url') {
      const website = normalizeWebsite(raw);
      if (website === undefined) return null;
      out[key] = website;
    } else if (field.kind === 'list' || field.kind === 'waters') {
      if (!Array.isArray(raw)) return null;
      out[key] = field.options.map(option => option.value).filter(item => raw.includes(item));
      if (out[key].length !== raw.length) return null;
    } else out[key] = raw;
  }
  return validAmenitiesInput(out) ? out : null;
}

export const isAnswered = amenities => !!amenities && Object.keys(amenities).length > 0;

const optionLabel = (field, value) => field.options.find(option => option.value === value)?.label ?? value;
const lower = text => text.charAt(0).toLowerCase() + text.slice(1);

/** The water names to show: shared Columbia reaches read as one water; catalog order, no repeats. */
export function waterNames(ids) {
  const names = [];
  for (const id of ids ?? []) {
    const water = waterById.get(id);
    if (!water) continue;
    const name = sharedWaterName(id) ?? water.name;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** "Jan–Mar, Sep–Dec"; runs wrap over the new year ("Nov–Feb"); all twelve read "year-round". */
export function monthRanges(values) {
  const order = monthChoices.map(month => month.value);
  const on = order.map(month => (values ?? []).includes(month));
  if (on.every(Boolean)) return 'year-round';
  if (!on.some(Boolean)) return '';
  const start = on.findIndex((value, index) => !value && on[(index + 1) % 12]) + 1;
  const runs = [];
  let run = null;
  for (let step = 0; step < 12; step++) {
    const index = (start + step) % 12;
    if (on[index]) { if (run) run[1] = index; else run = [index, index]; }
    else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const label = index => monthChoices[index].label;
  return runs.map(([from, to]) => from === to ? label(from) : `${label(from)}–${label(to)}`).join(', ');
}

const sameName = (x, y) => !!x && !!y && x.toLowerCase().replace(/[^a-z0-9]+/g, '') === y.toLowerCase().replace(/[^a-z0-9]+/g, '');
const siteKey = value => {
  try { return new URL(value).hostname.replace(/^www\./, '') + new URL(value).pathname.replace(/\/+$/, ''); } catch { return null; }
};

/**
 * Compact public lines, answered items only, grouped by section:
 * [{id:'boat', label:'Boat', items:['heated','covered','up to 6 anglers']}, ...] plus the note.
 * business: the captain's business name / website, only where they add to the listing (listing = what the page already shows).
 */
export function amenitySummary(amenities, listing = {}) {
  if (!validAmenities(amenities)) return {groups: [], note: null, business: null};
  const a = amenities;
  const groups = [];
  const push = (id, label, items) => { if (items.length) groups.push({id, label, items}); };
  const flags = keys => keys.flatMap(key => typeof a[key] === 'boolean' ? [a[key] ? fieldByKey.get(key).yes : fieldByKey.get(key).no] : []);
  const list = key => (a[key] ?? []).map(value => lower(optionLabel(fieldByKey.get(key), value)));
  const labels = key => (a[key] ?? []).map(value => optionLabel(fieldByKey.get(key), value));

  push('waters', 'Waters', [...waterNames(a.waters), ...(a.watersOther ? [a.watersOther] : [])]);
  push('species', 'Species', [...labels('species'), ...(a.speciesOther ? [a.speciesOther] : [])]);
  push('trips', 'Trips', [...list('tripStyles'), ...list('methods'), ...list('tripLengths')]);
  if (a.months) push('season', 'Season', [monthRanges(a.months)]);
  const experience = [];
  if (a.yearsGuiding !== undefined) experience.push(a.yearsGuiding === 1 ? '1 year guiding' : `${a.yearsGuiding} years guiding`);
  if (a.homePort) experience.push(`out of ${a.homePort}`);
  push('experience', 'Experience', experience);

  const boat = [];
  if (a.boatType && a.boatType !== 'Other / varies') boat.push(lower(optionLabel(fieldByKey.get('boatType'), a.boatType)));
  if (a.boatLengthFt !== undefined) boat.push(`${a.boatLengthFt} ft`);
  boat.push(...flags(['heated', 'covered', 'restroom', 'shade', 'seating']));
  if (a.maxParty !== undefined) boat.push(a.maxParty === 1 ? '1 angler max' : `up to ${a.maxParty} anglers`);
  push('boat', 'Boat', boat);

  const safety = [];
  if (a.lifeJackets !== undefined || a.lifeJacketTypes) {
    const types = list('lifeJacketTypes');
    safety.push(a.lifeJackets === false ? fieldByKey.get('lifeJackets').no
      : `life jackets${a.lifeJackets === true ? ' provided' : ''}${types.length ? ` (${types.join(', ')})` : ''}`);
  }
  safety.push(...flags(['kidsLifeJackets', 'firstAidKit', 'captainFirstAid', 'uscgLicensed', 'vhfRadio', 'epirb']));
  push('safety', 'Safety', safety);

  const gear = [];
  if (a.rodsProvided || a.rodTypes) {
    const types = list('rodTypes');
    const how = a.rodsProvided === 'provided' ? 'rods & reels provided' : a.rodsProvided === 'bring-own' ? 'bring your own rods & reels'
      : a.rodsProvided === 'either' ? 'rods & reels provided or bring your own' : 'rods & reels';
    gear.push(types.length ? `${how} (${types.join(', ')})` : how);
  }
  if (a.gearBrands) gear.push(`brands: ${a.gearBrands}`);
  gear.push(...list('electronics'));
  gear.push(...flags(['baitTackle']));
  if (a.licenses) gear.push(a.licenses === 'sold-on-board' ? 'licenses sold on board' : 'buy your license before the trip');
  if (a.licenseWhere) gear.push(`licenses: ${a.licenseWhere}`);
  push('gear', 'Gear', gear);

  const suits = [];
  if (a.kidFriendly === true) suits.push(a.minAge ? `kid-friendly (ages ${a.minAge}+)` : 'kid-friendly');
  else suits.push(...flags(['kidFriendly']));
  suits.push(...flags(['beginnerFriendly', 'accessible', 'petsAllowed']));
  const spoken = [...(a.languages ?? []).map(value => optionLabel(fieldByKey.get('languages'), value)), ...(a.languagesOther ? [a.languagesOther] : [])];
  if (spoken.length) suits.push(`speaks ${spoken.join(', ')}`);
  push('suits', 'Suits', suits);

  const extras = [];
  if (a.fishCare) extras.push(`fish care: ${list('fishCare').join(', ')}`);
  extras.push(...flags(['vacuumSealing', 'photos', 'foodDrinks', 'hotelPickup']));
  push('extras', 'Catch & extras', extras);

  const listed = [listing.businessName, listing.name].filter(Boolean);
  const name = a.businessName && !listed.some(value => sameName(value, a.businessName)) ? a.businessName : null;
  const legalName = a.legalName && !sameName(a.legalName, a.businessName) && !listed.some(value => sameName(value, a.legalName)) ? a.legalName : null;
  const website = a.website && !(listing.website && siteKey(listing.website) === siteKey(a.website)) ? a.website : null;
  const business = name || legalName || website ? {name, legalName, website} : null;
  return {groups, note: a.note ?? null, business};
}

// ---------- Search / chat matching ----------
// Facts are stable machine tokens: "heated", "no:heated", "boat-type:surf-launched-dory", "life-jacket:auto-inflating",
// "electronics:forward-facing-sonar", "min-age:6", "max-party:6", "language:spanish"; from the business section
// "water:or-siletz-river", "species:steelhead", "method:side-drifting", "trip-style:drift-boat", "month:mar",
// "trip-length:full-day", "years-guiding:20", "port:siletz-bay" (a catalog departure, by name or alias, else the typed
// place) and "business:<name>". Only answered fields produce facts.
const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const portFact = text => `port:${slug(catalogPort(text)?.name ?? text)}`;
export const businessFact = text => `business:${slug(text)}`;
export function amenityFacts(amenities) {
  if (!validAmenities(amenities)) return [];
  const facts = [];
  for (const [key, value] of Object.entries(amenities)) {
    const field = fieldByKey.get(key);
    const name = slug(key.replace(/([A-Z])/g, '-$1'));
    if (key === 'homePort') facts.push(portFact(value));
    else if (key === 'businessName' || key === 'legalName') facts.push(businessFact(value));
    else if (key === 'species') for (const item of value) facts.push(`species:${slug(item)}`);
    else if (field.kind === 'boolean') facts.push(value ? name : `no:${name}`);
    else if (field.kind === 'enum') facts.push(`${name}:${slug(value)}`);
    else if (field.kind === 'list' || field.kind === 'waters') for (const item of value) facts.push(`${name.replace(/s$/, '')}:${slug(item)}`);
    else if (field.kind === 'integer' || field.kind === 'length') facts.push(`${name}:${value}`);
  }
  return facts;
}

// Plain-language phrases a search box or chat may use, mapped to the facts they require (any one of a group).
const phrase = (words, ...facts) => ({words, facts});
const lifeJacketWords = kinds => kinds.flatMap(kind => ['life jacket', 'life jackets', 'pfd', 'pfds'].map(noun => `${kind} ${noun}`));
const phrases = [
  phrase(['heated', 'heated boat', 'heated cabin', 'heater', 'warm boat'], 'heated'),
  phrase(['covered', 'covered boat', 'enclosed', 'enclosed boat', 'cabin', 'out of the rain'], 'covered'),
  phrase(['restroom', 'bathroom', 'toilet', 'onboard restroom', 'onboard head'], 'restroom'),
  phrase(['shade', 'shaded', 'canopy', 'bimini'], 'shade'),
  phrase(['kid friendly', 'kid-friendly', 'kids', 'children', 'family', 'family friendly', 'good with kids'], 'kid-friendly'),
  phrase(['beginner', 'beginners', 'beginner friendly', 'first timer', 'first-timer', 'new to fishing'], 'beginner-friendly'),
  phrase(['wheelchair', 'accessible', 'limited mobility', 'disabled', 'disability', 'mobility'], 'accessible'),
  phrase(['pets', 'dog', 'dogs', 'dog friendly', 'pet friendly'], 'pets-allowed'),
  // A captain who named a life jacket type provides life jackets (a type with "no life jackets" is not a valid answer).
  phrase(['life jackets', 'life jacket', 'pfd', 'pfds'], 'life-jackets', ...lifeJacketTypes.map(type => `life-jacket-type:${type.value}`)),
  // A life jacket type said with the words "life jackets" is one requirement (the type), not two.
  phrase(['auto-inflating', 'auto inflating', 'automatic life jacket', 'auto inflate', 'inflatable life jacket',
    ...lifeJacketWords(['auto inflating', 'auto inflate', 'automatic', 'inflatable', 'auto inflatable'])], 'life-jacket-type:auto-inflating'),
  phrase(['manual inflate', 'manual-inflate', 'manual inflating', ...lifeJacketWords(['manual inflate', 'manual inflating'])], 'life-jacket-type:manual-inflating'),
  phrase(['foam life jacket', 'type ii', 'type iii', ...lifeJacketWords(['foam'])], 'life-jacket-type:foam'),
  phrase(["kids life jackets", "kids' life jackets", 'child life jacket', 'youth life jacket'], 'kids-life-jackets'),
  phrase(['first aid', 'first-aid kit'], 'first-aid-kit'),
  phrase(['cpr', 'first aid certified', 'cpr certified'], 'captain-first-aid'),
  phrase(['uscg', 'coast guard licensed', 'licensed captain', 'six pack license', 'oupv'], 'uscg-licensed'),
  phrase(['vhf', 'radio'], 'vhf-radio'),
  phrase(['epirb', 'plb', 'beacon'], 'epirb'),
  phrase(['rods provided', 'gear provided', 'equipment provided', 'rods and reels provided'], 'rods-provided:provided', 'rods-provided:either'),
  phrase(['fly fishing gear', 'fly rods', 'fly rod'], 'rod-type:fly'),
  phrase(['centerpin'], 'rod-type:centerpin'),
  phrase(['spey'], 'rod-type:spey'),
  phrase(['baitcasting', 'baitcaster'], 'rod-type:baitcasting'),
  phrase(['spinning'], 'rod-type:spinning'),
  phrase(['levelwind', 'conventional'], 'rod-type:conventional'),
  phrase(['forward facing sonar', 'forward-facing sonar', 'livescope', 'live scope', 'activetarget', 'mega live'], 'electronic:forward-facing-sonar'),
  phrase(['fish finder', 'fishfinder', 'sonar'], 'electronic:fishfinders', 'electronic:forward-facing-sonar'),
  phrase(['radar'], 'electronic:marine-radar'),
  phrase(['spot-lock', 'spot lock', 'gps anchor'], 'electronic:gps-anchor'),
  phrase(['bait included', 'tackle included', 'bait and tackle'], 'bait-tackle'),
  phrase(['license on board', 'licenses on board', 'buy license on the boat'], 'licenses:sold-on-board'),
  phrase(['fish cleaning', 'filleting', 'fillet', 'cleaned fish'], 'fish-care:filleting'),
  phrase(['vacuum seal', 'vacuum sealing', 'vacuum packed'], 'vacuum-sealing'),
  phrase(['photos', 'pictures'], 'photos'),
  phrase(['food', 'lunch', 'snacks', 'drinks'], 'food-drinks'),
  phrase(['hotel pickup', 'pickup', 'pick up'], 'hotel-pickup'),
  phrase(['spanish speaking', 'habla espanol', 'spanish'], 'language:spanish'),
];
// Boat styles: every alias of a style (dory / dories / drift boat / McKenzie ...) matches it.
for (const type of boatTypes) phrases.push(phrase([type.value, ...type.aliases].map(alias => alias.toLowerCase()), `boat-type:${slug(type.value)}`));

// Business section: trip styles, methods, trip lengths, months, species, waters, departure ports.
phrases.push(
  phrase(['drift boat', 'driftboat', 'drift boats', 'mckenzie', 'mckenzie boat', 'mckenzie river boat'], 'trip-style:drift-boat'),
  phrase(['sled', 'jet boat', 'jetboat', 'jet sled'], 'trip-style:sled'),
  phrase(['power boat', 'powerboat'], 'trip-style:power-boat'),
  phrase(['charter', 'ocean charter', 'charter boat', 'ocean boat', 'offshore'], 'trip-style:ocean-charter'),
  phrase(['dory', 'dories', 'surf dory', 'pacific city dory'], 'trip-style:surf-dory'),
  phrase(['raft', 'rafts', 'rafting'], 'trip-style:raft'),
  phrase(['bank', 'bank fishing', 'from the bank', 'shore fishing', 'from shore'], 'trip-style:bank'),
  phrase(['walk and wade', 'walk-and-wade', 'walk & wade', 'wade', 'wading', 'wade fishing'], 'trip-style:walk-wade'),
  phrase(['half day', 'half-day', 'half day trip'], 'trip-length:half-day'),
  phrase(['full day', 'full-day', 'all day', 'full day trip'], 'trip-length:full-day'),
  phrase(['multi day', 'multi-day', 'multiday', 'overnight', 'overnight trip'], 'trip-length:multi-day'),
);
for (const option of selectableFishingOptions('method')) {
  phrases.push(phrase([option.label, ...option.aliases].map(word => word.toLowerCase()), `method:${option.id}`));
}
const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
monthChoices.forEach((month, index) => phrases.push(phrase([monthNames[index], ...(month.value === 'may' ? [] : [month.value]),
  ...(month.value === 'sep' ? ['sept'] : [])], `month:${month.value}`)));
// Species: each picker label, the short name of a salmon ("chinook"), common nicknames, and group words
// ("salmon", "trout", "bass") that match every label containing them.
const speciesNicknames = {'Chinook Salmon': ['king salmon', 'kings', 'chinook salmon', 'springers', 'spring chinook'],
  'Coho Salmon': ['silver salmon', 'silvers'], Steelhead: ['steelies', 'winter steelhead', 'summer steelhead'],
  'Sablefish (black cod)': ['black cod', 'sablefish'], Crabbing: ['crab'], Shrimping: ['shrimp'], Clamming: ['clams', 'clam']};
for (const {value} of speciesChoices) {
  const words = [value.toLowerCase(), ...(speciesNicknames[value] ?? [])];
  if (/ salmon$/i.test(value)) words.push(value.replace(/ salmon$/i, '').toLowerCase());
  phrases.push(phrase(words, `species:${slug(value)}`));
}
for (const word of ['salmon', 'trout', 'bass', 'sturgeon', 'perch', 'catfish', 'crab', 'shrimp', 'tuna', 'flounder', 'greenling', 'surfperch']) {
  const facts = speciesChoices.filter(({value}) => value.toLowerCase().split(/[^a-z]+/).includes(word)).map(({value}) => `species:${slug(value)}`);
  if (facts.length) phrases.push(phrase([word], ...facts));
}
// Waters: name and aliases; a river also by its short name ("Siletz") unless that is an everyday word.
const commonWords = new Set(['wind', 'elk', 'fall', 'crooked', 'cascade', 'green', 'cedar', 'white', 'east', 'middle', 'north', 'south',
  'smith', 'kettle', 'sandy', 'cook', 'lake', 'medical', 'silver', 'rock', 'deer', 'loon', 'box', 'dry']);
const waterWords = water => {
  const words = [water.name, ...water.aliases].map(word => word.toLowerCase());
  for (const word of [...words]) {
    const plain = word.replace(/\s*\([^)]*\)/g, '').trim();
    if (plain !== word) words.push(plain);
    const short = plain.replace(/ river$/, '');
    if (water.kind === 'river' && short !== plain && !commonWords.has(short)) words.push(short);
  }
  return words;
};
const sharedFacts = new Map();
for (const water of namedWaters) {
  const shared = sharedWaterName(water.id);
  if (shared) sharedFacts.set(shared, [...(sharedFacts.get(shared) ?? []), `water:${water.id}`]);
}
for (const water of namedWaters) {
  const shared = sharedWaterName(water.id);
  phrases.push(phrase(waterWords(water), ...(shared ? sharedFacts.get(shared) : [`water:${water.id}`])));
}
// Departure ports: every name and alias of a catalog port ("Lincoln City" is Siletz Bay).
for (const port of tripDeparturePorts) phrases.push(phrase([port.name, ...port.aliases].map(word => word.toLowerCase()), portFact(port.name)));

const normalizePhrase = text => text.toLowerCase().replace(/[^a-z0-9']+/g, ' ').replace(/'/g, '').trim();
// One entry per normalised word, with the union of every fact any phrase gives it ("dory" is a boat style, a trip style
// and a method; "Tillamook Bay" is a water and a port).
function indexPhrases(list) {
  const byWord = new Map();
  for (const p of list) for (const word of p.words.map(normalizePhrase)) {
    if (!word) continue;
    const facts = byWord.get(word) ?? [];
    for (const fact of p.facts) if (!facts.includes(fact)) facts.push(fact);
    byWord.set(word, facts);
  }
  return byWord;
}
const phraseIndex = indexPhrases(phrases);

/**
 * Extra phrases for places and names only captains know: a home port outside the catalog and business names.
 * rows: published payloads. Names shorter than 5 characters are skipped (too likely to be an everyday word).
 */
export function amenityNamePhrases(rows) {
  const out = [];
  for (const amenities of rows) {
    if (!validAmenities(amenities)) continue;
    if (amenities.homePort && !catalogPort(amenities.homePort) && normalizePhrase(amenities.homePort).length >= 4)
      // "Milwaukie, OR" is also found as "Milwaukie".
      out.push(phrase([amenities.homePort, ...(/,/.test(amenities.homePort) ? [amenities.homePort.split(',')[0]] : [])]
        .filter(word => normalizePhrase(word).length >= 4), portFact(amenities.homePort)));
    for (const key of ['businessName', 'legalName']) {
      if (amenities[key] && normalizePhrase(amenities[key]).length >= 5) out.push(phrase([amenities[key]], businessFact(amenities[key])));
    }
  }
  return out;
}

/**
 * The requirements a free-text query mentions, as groups of alternative facts (every group must match).
 * "guide good with kids with a heated boat" -> [['kid-friendly'],['heated']]. "dory" -> both dory styles, the surf
 * dory trip style and dory fishing. extra: amenityNamePhrases(...) for captain-typed home ports and business names.
 */
export function amenityQueryFacts(query, extra = []) {
  const text = ` ${normalizePhrase(String(query ?? ''))} `;
  const index = extra.length ? indexPhrases([...phrases, ...extra]) : phraseIndex;
  const groups = [];
  const seen = new Set();
  // Longest phrases first, so "forward facing sonar" wins over "sonar".
  const candidates = [...index].sort((x, y) => y[0].length - x[0].length);
  let rest = text;
  for (const [word, facts] of candidates) {
    if (!rest.includes(` ${word} `)) continue;
    rest = rest.split(` ${word} `).join('  ');
    const key = facts.join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push([...facts]);
  }
  return groups;
}

/** Does a guide's published amenities satisfy every requirement group? Unanswered never matches. */
export function amenitiesMatch(amenities, requirementGroups) {
  const facts = new Set(amenityFacts(amenities));
  for (const [key, value] of Object.entries(amenities ?? {})) {
    if (key === 'maxParty' && Number.isInteger(value)) for (let n = 1; n <= value; n++) facts.add(`party-of:${n}`);
  }
  return requirementGroups.every(group => group.some(fact => facts.has(fact)));
}

// ---------- Search terms and reasons (patch 35: captain facts in the main search) ----------
/**
 * A phrase index built once and reused for every query (search reads it per request; building it per query would cost
 * thousands of phrases each time). extra: amenityNamePhrases(...) of the published rows.
 * words: every single word any phrase uses, so a search box does not "correct" a captain's word (Siletz, Milwaukie).
 */
export function amenityPhraseIndex(extra = []) {
  const index = extra.length ? indexPhrases([...phrases, ...extra]) : phraseIndex;
  return Object.freeze({
    candidates: Object.freeze([...index].sort((x, y) => y[0].length - x[0].length || (x[0] < y[0] ? -1 : 1))),
    words: new Set([...index.keys()].flatMap(word => word.split(' '))),
  });
}
let defaultPhraseIndex;

/**
 * The plain-language phrases a query names, in the order they are written, each with the facts it asks for (any one):
 * "heated boat on the Siletz" -> [{phrase:'heated boat', facts:['heated']}, {phrase:'siletz', facts:['water:or-siletz-river']}].
 * Longest phrases win ("forward facing sonar" over "sonar"); a word is used by one phrase at most. rest: the words no phrase used.
 */
export function amenityQueryTerms(query, index = (defaultPhraseIndex ??= amenityPhraseIndex())) {
  const text = ` ${normalizePhrase(String(query ?? ''))} `;
  let rest = text;
  const found = [];
  for (const [word, facts] of index.candidates) {
    const needle = ` ${word} `;
    let at = rest.indexOf(needle);
    if (at < 0) continue;
    const first = at;
    while (at >= 0) {
      // Blank the phrase but keep its spaces, so the next phrase still finds its own word boundaries and positions hold.
      rest = rest.slice(0, at + 1) + ' '.repeat(word.length) + rest.slice(at + 1 + word.length);
      at = rest.indexOf(needle);
    }
    const same = found.find(term => term.facts.join('|') === facts.join('|'));
    if (same) { same.at = Math.min(same.at, first); continue; }
    found.push({phrase: word, facts: [...facts], at: first});
  }
  return {
    terms: found.sort((x, y) => x.at - y.at).map(({phrase, facts}) => ({phrase, facts})),
    rest: rest.trim().split(/\s+/).filter(Boolean),
  };
}

const reasonFlags = {heated: 'heated boat', covered: 'covered boat', restroom: 'onboard restroom', shade: 'shade', seating: 'seats for all',
  lifeJackets: 'life jackets provided', kidsLifeJackets: "kids' life jackets", firstAidKit: 'first-aid kit',
  captainFirstAid: 'CPR/first-aid certified captain', uscgLicensed: 'USCG-licensed captain (self-declared)', vhfRadio: 'VHF radio',
  epirb: 'EPIRB/PLB', baitTackle: 'bait & tackle included', beginnerFriendly: 'beginner-friendly',
  accessible: 'wheelchair/limited-mobility accessible', petsAllowed: 'pets allowed', vacuumSealing: 'vacuum sealing', photos: 'trip photos',
  foodDrinks: 'food & drinks', hotelPickup: 'hotel pickup'};
const factKey = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/**
 * The short words a search card shows for one published fact ("heated boat", "drift boat", "Siletz River", "out of Milwaukie"),
 * from the captain's own answer, or undefined for a fact the payload does not hold. Only answered "yes" facts have a label:
 * a search never says "From the captain: not heated".
 */
export function amenityFactLabel(amenities, fact) {
  if (!validAmenities(amenities) || typeof fact !== 'string' || fact.startsWith('no:')) return undefined;
  const a = amenities;
  const [name, value] = fact.includes(':') ? [fact.slice(0, fact.indexOf(':')), fact.slice(fact.indexOf(':') + 1)] : [fact, undefined];
  const listed = (key, toLabel) => {
    const item = (a[key] ?? []).find(entry => slug(entry) === value);
    return item === undefined ? undefined : toLabel(item);
  };
  if (value === undefined) {
    if (name === 'kid-friendly') return a.kidFriendly === true ? (a.minAge ? `kid-friendly (ages ${a.minAge}+)` : 'kid-friendly') : undefined;
    const key = factKey(name);
    return a[key] === true ? reasonFlags[key] ?? fieldByKey.get(key)?.yes : undefined;
  }
  switch (name) {
    case 'boat-type': return a.boatType && slug(a.boatType) === value ? lower(a.boatType) : undefined;
    case 'trip-style': return listed('tripStyles', item => lower(optionLabel(fieldByKey.get('tripStyles'), item)));
    case 'method': return listed('methods', item => lower(optionLabel(fieldByKey.get('methods'), item)));
    case 'trip-length': return listed('tripLengths', item => lower(optionLabel(fieldByKey.get('tripLengths'), item)));
    case 'month': return listed('months', item => `guides in ${optionLabel(fieldByKey.get('months'), item)}`);
    case 'species': return listed('species', item => item);
    case 'water': return listed('waters', item => waterNames([item])[0]);
    case 'life-jacket-type': return listed('lifeJacketTypes', item => `${lower(optionLabel(fieldByKey.get('lifeJacketTypes'), item))} life jackets`);
    case 'rod-type': return listed('rodTypes', item => `${lower(optionLabel(fieldByKey.get('rodTypes'), item))} rods`);
    case 'electronic': return listed('electronics', item => lower(optionLabel(fieldByKey.get('electronics'), item)));
    case 'language': return listed('languages', item => `speaks ${optionLabel(fieldByKey.get('languages'), item)}`);
    case 'fish-care': return listed('fishCare', item => lower(optionLabel(fieldByKey.get('fishCare'), item)));
    case 'rods-provided': return a.rodsProvided && slug(a.rodsProvided) === value && a.rodsProvided !== 'bring-own' ? 'rods & reels provided' : undefined;
    case 'licenses': return a.licenses === 'sold-on-board' && value === 'sold-on-board' ? 'licenses sold on board' : undefined;
    case 'port': return a.homePort && portFact(a.homePort) === fact ? `out of ${a.homePort}` : undefined;
    case 'business': return [a.businessName, a.legalName].find(name => name && businessFact(name) === fact);
    default: return undefined;
  }
}
