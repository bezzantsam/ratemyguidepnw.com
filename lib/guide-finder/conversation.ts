// User preferences only. No old model claims, card refs, or source facts are reused.
import type { ChatTurn } from './provider';
import type { CatalogSearch } from './search';
import { nameCandidates, sameName } from './names';
import { ASKS_NATIONAL } from './reviews';

export interface AnglerPreferences {
  partySize?: number;
  species?: string[];
  place?: string;
  state?: string;
  operators?: string[];
  overnight?: boolean;
  durationHours?: number;
}
export function conversationSearch(question: string, history: readonly ChatTurn[], catalog: CatalogSearch) {
  let preferences: AnglerPreferences = {};
  const questions = [...history.filter(turn => turn.role === 'user').map(turn => turn.text), question];
  for (const text of questions) {
    if (/\b(?:start over|new search|forget (?:that|everything|previous))\b/i.test(text)) preferences = {};
    const state = catalog.parseQuery(text).state;
    const place = catalog.placeNamed(text);
    const nationwide = ASKS_NATIONAL.test(text);
    const rawPlace = text.match(/\b(?:in|near|around|out of)\s+([^?.!]+)/i)?.[1]?.split(/\s+(?:for|with|and|but|instead)\b/i)[0]?.trim();
    const unknownPlace = !state && !place && rawPlace && !/^(?:a |an |the |my |our |your |january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|winter)/i.test(rawPlace) ? rawPlace : undefined;
    if (unknownPlace) {
      preferences.place = unknownPlace;
      delete preferences.state;
      delete preferences.operators;
    }
    if (nationwide || state || place) {
      if (place && place !== preferences.place && !state) delete preferences.state;
      // An explicit new place drops the previous boat, but retains unchanged trip preferences.
      if (nationwide || (state && state !== preferences.state) || (place && place !== preferences.place)) delete preferences.operators;
      if (nationwide) { delete preferences.state; delete preferences.place; }
      else {
        if (state) preferences.state = state;
        if (place) preferences.place = place;
        else if (state) delete preferences.place;
      }
    }
    const operators = [...new Set(nameCandidates(text).flatMap(candidate =>
      catalog.listingsNamed(candidate.text, state).filter(card => sameName(candidate.text, [card.name, card.business, card.vessel])).map(() => candidate.text)))];
    if (operators.length) preferences.operators = operators;
    const species = catalog.extract(text).species.map(term => term.label);
    if (species.length) preferences.species = species;
    const party = text.match(/\b(?:for|party of|group of|take|accommodate|we are|we have|there are)\s+(\d{1,2})\b(?![ -]*(?:hours?|days?|nights?))|\b(\d{1,2})\s+(?:of us|people|passengers|anglers|guests)\b/i);
    const count = party && Number(party[1] ?? party[2]);
    if (count && count > 0) preferences.partySize = count;
    const hours = text.match(/\b(\d{1,2})[ -]hours?\b/i);
    if (hours) preferences.durationHours = Number(hours[1]);
    if (/\b(?:no|not|without|skip) overnight\b|\bday (?:trip|only)\b/i.test(text)) preferences.overnight = false;
    else if (/\bovernight\b/i.test(text)) preferences.overnight = true;
  }
  const queryParts = [question];
  const currentPlace = catalog.placeNamed(question), currentState = catalog.parseQuery(question).state;
  if (!ASKS_NATIONAL.test(question) && !currentPlace && !currentState) {
    if (preferences.place) queryParts.push(preferences.place);
    if (preferences.state) queryParts.push(preferences.state);
  }
  if (preferences.operators) queryParts.push(...preferences.operators.map(name => `"${name}"`));
  if (!catalog.extract(question).species.length && preferences.species) queryParts.push(...preferences.species);
  return { question: queryParts.join(' '), preferences };
}
