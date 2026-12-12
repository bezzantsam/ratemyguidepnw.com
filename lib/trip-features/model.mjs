import {matchingFishingGearIds,projectFishingOptionIds,validFishingSelection} from '../captain-fishing/catalog.mjs';
import {getMarineElectronicsProduct} from './marine-electronics.mjs';

// Shared authoring and public-read validation. The SQL validator is authoritative.
const featureKeys = ['boat','rods','reels','ports','filleting','bagging','price','limitReached','boatLengthFt','beginnerFriendly','onboardRestroom','electronicsIds','methodIds','gearIds','fishedMonth','unavailableGearIds'];
export const maxTripElectronics = 16;
const observationKeys = ['methodIds','gearIds','fishedMonth'];
const priceBases = ['per_person','per_boat'];
const feeBases = [...priceBases,'per_fish','per_pound'];
const serviceStatuses = ['included','extra','unavailable','unsure'];
const limitAnswers = ['yes','no','unsure','not_applicable'];
// Keep contact patterns aligned with rmg_private.offering_text_v1.
const contactOrMarkup = /[<>]|[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}|https?:[/][/]|www[.]|(?:[0-9]{3}[-. ]?){2}[0-9]{4}/i;

function objectWithKeys(value, keys) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === null || Object.getPrototypeOf(prototype) === null) &&
    Object.keys(value).every(key => keys.includes(key));
}

export function validTripFeatureName(value) {
  return typeof value === 'string' && value.length > 0 && Array.from(value).length <= 80 &&
    value === value.trim() && !/[\p{Cc}\uD800-\uDFFF]/u.test(value) && !contactOrMarkup.test(value);
}

function validEquipment(value) {
  return objectWithKeys(value,['brand','model']) && validTripFeatureName(value.brand) &&
    (!Object.hasOwn(value,'model') || validTripFeatureName(value.model));
}

function validMoney(value, bases) {
  return objectWithKeys(value,['cents','basis']) && Number.isSafeInteger(value.cents) &&
    value.cents >= 0 && bases.includes(value.basis);
}

function validService(value) {
  return objectWithKeys(value,['status','fee']) && serviceStatuses.includes(value.status) &&
    (!Object.hasOwn(value,'fee') || (value.status === 'extra' && validMoney(value.fee,feeBases)));
}

// Patch 25c: a national ('US') trip's departure ports may be in any state (or DC). There is no sourced port list
// outside Oregon and Washington, so the name is free text checked like any other port name (rmg_private.valid_us_trip_ports_v1).
export const usPortStates = Object.freeze(['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY',
  'LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX',
  'UT','VT','VA','WA','WV','WI','WY']);
const regionalPortStates = Object.freeze(['OR','WA']);
/** The port states a trip may name: any USPS state code on a national trip, else Oregon and Washington. */
export function tripPortStates(tripJurisdiction) {
  return tripJurisdiction === 'US' ? usPortStates : regionalPortStates;
}

function portValidator(tripJurisdiction) {
  const states = tripPortStates(tripJurisdiction);
  return value => objectWithKeys(value,['state','name']) &&
    states.includes(value.state) && validTripFeatureName(value.name);
}

function validList(value, limit, validator, key) {
  return Array.isArray(value) && value.length >= 1 && value.length <= limit &&
    Array.from(value).every(validator) && new Set(value.map(key)).size === value.length;
}

const equipmentKey = value => JSON.stringify([value.brand.toLowerCase(),value.model?.toLowerCase() ?? null]);
const portKey = value => JSON.stringify([value.state,value.name.toLowerCase()]);

// PostgreSQL emits one space between members and after each key separator.
function jsonbText(value) {
  if (Array.isArray(value)) return '[' + value.map(jsonbText).join(', ') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).map(([key,entry]) => JSON.stringify(key)+': '+jsonbText(entry)).join(', ') + '}';
  }
  return JSON.stringify(value);
}

function validObservedFishing(value, role) {
  if (!observationKeys.some(key => Object.hasOwn(value,key))) return true;
  if (role !== 'angler') return false;
  const methods = Object.hasOwn(value,'methodIds') ? value.methodIds : [];
  const gear = Object.hasOwn(value,'gearIds') ? value.gearIds : [];
  if (!Array.isArray(methods) || !Array.isArray(gear) ||
      (Object.hasOwn(value,'methodIds') && methods.length === 0) ||
      (Object.hasOwn(value,'gearIds') && gear.length === 0) ||
      !validFishingSelection(Array.from(methods),Array.from(gear))) return false;
  return !Object.hasOwn(value,'fishedMonth') ||
    (Number.isInteger(value.fishedMonth) && value.fishedMonth >= 1 && value.fishedMonth <= 12);
}

export function validBoatLengthFt(value) {
  return typeof value === 'number' && value >= 4 && value <= 200 && Number.isInteger(value * 10);
}

export function validEquipmentTrip(value) {
  return objectWithKeys(value,['offeringId','vesselId','publishedVersion']) &&
    typeof value.offeringId === 'string' && /^p[1-9]\d{0,3}$/.test(value.offeringId) &&
    typeof value.vesselId === 'string' && /^v[1-9]\d{0,3}$/.test(value.vesselId) &&
    Number.isSafeInteger(value.publishedVersion) && value.publishedVersion > 0 && value.publishedVersion <= 2147483647;
}

function validUnavailableGear(gear, selectedGearIds, draft) {
  if (!Array.isArray(gear) || (!draft && gear.length === 0) ||
      !validFishingSelection([],Array.from(gear))) return false;
  if (!draft) return gear.every(id => !selectedGearIds.includes(id));

  // Retain raw IDs for comparisons of hidden gear and canonicalize only for this write guard.
  const available = new Set([...selectedGearIds,...matchingFishingGearIds(selectedGearIds)]);
  // A specific negative does not rule out other models in the same category.
  return [...gear,...projectFishingOptionIds(gear,'gear')].every(id => !available.has(id));
}

function validTripFeatureDocument(value, role, selectedGearIds, guideDraft, tripJurisdiction) {
  if ((role !== 'angler' && role !== 'guide') || !objectWithKeys(value,featureKeys)) return false;
  for (const key of ['rods','reels']) {
    if (Object.hasOwn(value,key) && !validList(value[key],8,validEquipment,equipmentKey)) return false;
  }
  for (const key of ['filleting','bagging']) {
    if (Object.hasOwn(value,key) && !validService(value[key])) return false;
  }
  return (!Object.hasOwn(value,'boat') || validEquipment(value.boat)) &&
    (!Object.hasOwn(value,'boatLengthFt') || (role === 'angler' && validBoatLengthFt(value.boatLengthFt))) &&
    (!Object.hasOwn(value,'beginnerFriendly') || typeof value.beginnerFriendly === 'boolean' ||
      (guideDraft && value.beginnerFriendly === null)) &&
    (!Object.hasOwn(value,'onboardRestroom') || typeof value.onboardRestroom === 'boolean' ||
      (guideDraft && value.onboardRestroom === null)) &&
    (!Object.hasOwn(value,'electronicsIds') ||
      (guideDraft && Array.isArray(value.electronicsIds) && value.electronicsIds.length === 0) ||
      validList(value.electronicsIds,maxTripElectronics,id => typeof id === 'string' && !!getMarineElectronicsProduct(id),id => id)) &&
    (!Object.hasOwn(value,'ports') || validList(value.ports,16,portValidator(role === 'guide' ? tripJurisdiction : undefined),portKey)) &&
    (!Object.hasOwn(value,'price') || validMoney(value.price,priceBases)) &&
    (!Object.hasOwn(value,'unavailableGearIds') || (role === 'guide' && validUnavailableGear(value.unavailableGearIds,selectedGearIds,guideDraft))) &&
    (!Object.hasOwn(value,'limitReached') || (role === 'angler' && limitAnswers.includes(value.limitReached))) &&
    validObservedFishing(value,role) && new TextEncoder().encode(jsonbText(value)).length <= 14000;
}

// tripJurisdiction: the captain trip's own jurisdiction ('US' allows ports in any state); angler features keep OR/WA ports.
export function validTripFeatures(value, role, selectedGearIds = [], tripJurisdiction = undefined) {
  return validTripFeatureDocument(value,role,selectedGearIds,false,tripJurisdiction);
}

// Empty is an explicit clear on an owner write. Stored and published reads require normalization.
export function validGuideTripFeaturesDraft(value, selectedGearIds = [], tripJurisdiction = undefined) {
  return validTripFeatureDocument(value,'guide',selectedGearIds,true,tripJurisdiction) &&
    !(value.electronicsIds ?? []).some(id =>
      value.unavailableGearIds?.includes(getMarineElectronicsProduct(id).categoryId));
}
