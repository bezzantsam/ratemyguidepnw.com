// Patch 56: conditions in plain words. Finds the registry place (waters.ts) a typed question names ("how's the Wilson running",
// "tides at Garibaldi today", "Kenai flows"), says whether the question asks about conditions at all, and writes the compact answer
// from a PlaceConditions (index.ts). Pure: no fetch here. Every number in the answer is a reading, prediction or forecast an agency
// returned, written with the agency and the time it gives; a source that returned nothing is left out, never estimated.
import { clockTime, flow, lastUpdated, localClock, stage, tideHeight, type PlaceConditions } from './index';
import { PLACES, type ConditionsPlace, type StateCode } from './waters';

export const STATE_NAMES: Readonly<Record<StateCode, string>> = {
  OR: 'Oregon', WA: 'Washington', FL: 'Florida', TX: 'Texas', LA: 'Louisiana', AK: 'Alaska', MI: 'Michigan', NC: 'North Carolina',
};

/** Lowercase words only: "St. Johns" -> "st johns", "how's" -> "how s". */
export const plainWords = (text: string): string =>
  text.toLowerCase().replace(/[’`]/g, "'").replace(/\bst\.\s*/g, 'st ').replace(/[^a-z0-9]+/g, ' ').trim();

const has = (words: string, name: string): boolean => ` ${words} `.includes(` ${name} `);

/** The names a place answers to in typed text: its label (split at "and"), its key and aliases as words, and a river's bare name. */
export function placeNames(place: ConditionsPlace): string[] {
  const names = new Set<string>();
  const add = (value: string) => { const words = plainWords(value).replace(/^the /, ''); if (words.length >= 3) names.add(words); };
  for (const part of place.label.split(/\s+and\s+/i)) add(part);
  add(place.key.replace(/-/g, ' '));
  for (const alias of place.aliases ?? []) if (!/guides?$/.test(alias)) add(alias.replace(/-/g, ' '));
  if (place.kind === 'water') {
    for (const name of [...names]) {
      const bare = name.replace(/ river(?: .*)?$/, '');
      if (bare !== name && bare.length >= 3) names.add(bare);
    }
  }
  return [...names];
}

const NAMED: readonly { name: string; place: ConditionsPlace }[] = PLACES.flatMap((place) => placeNames(place).map((name) => ({ name, place })))
  // Longest name first ("oregon inlet" before "oregon"); a water or coast before a state of the same length.
  .sort((a, b) => b.name.length - a.name.length || Number(a.place.kind === 'state') - Number(b.place.kind === 'state'));

/** The registry place a text names (the longest name found), or undefined. */
export function findConditionsPlace(text: string, options: { states?: boolean } = {}): ConditionsPlace | undefined {
  const words = plainWords(text);
  if (!words) return undefined;
  return NAMED.find(({ name, place }) => (options.states !== false || place.kind !== 'state') && has(words, name))?.place;
}

/** Every state a text's registry waters and coasts belong to (states themselves are not counted). */
export function registryStatesIn(text: string): Set<string> {
  const words = plainWords(text);
  const states = new Set<string>();
  for (const { name, place } of NAMED) if (place.kind !== 'state' && has(words, name)) states.add(STATE_NAMES[place.state]);
  return states;
}

// Words that ask about the water or the weather, not about guides. "running" only in "how is the X running"; "level" not "skill level".
const ASKS_CONDITIONS = /\b(?:flows?|flowing|cfs|gauges?|gages?|tides?|tidal|forecast|weather|conditions|(?:water|river|stream) (?:levels?|heights?|temps?|temperatures?)|levels? (?:on|at|of|for|in) the|(?:is|s) the [a-z ]{2,40} (?:high|low|blown out|in shape)|running (?:high|low|clear|dirty|muddy))\b|\bhow (?:s|is|are|re) (?:the )?[a-z ]{2,40} running\b/;
const ASKS_TIDES = /\b(?:tides?|tidal)\b/;
const ASKS_WEATHER = /\b(?:forecast|weather)\b/;

export type ConditionsAsk = Readonly<{ place: ConditionsPlace; tides: boolean; weather: boolean }>;

/** A question about conditions at a registry place, or undefined (a plain search, or a place with no registry entry). */
export function conditionsQuestion(text: string): ConditionsAsk | undefined {
  if (text.length > 300) return undefined;
  const words = plainWords(text);
  if (!ASKS_CONDITIONS.test(words)) return undefined;
  const place = findConditionsPlace(text);
  return place ? { place, tides: ASKS_TIDES.test(words), weather: ASKS_WEATHER.test(words) } : undefined;
}

/** "High 2:01 AM 7.3 ft, low 6:49 AM 4.3 ft, tomorrow high ..." (station local times). */
export function tideWords(events: PlaceConditions['tides'][number]['events'], today: string): string {
  let day = today;
  return events.map((event, i) => {
    const next = event.local.slice(0, 10) !== day;
    day = event.local.slice(0, 10);
    const kind = event.type === 'high' ? 'high' : 'low';
    const lead = next ? `${i === 0 ? 'Tomorrow' : 'tomorrow'} ${kind}` : i === 0 ? kind[0]!.toUpperCase() + kind.slice(1) : kind;
    return `${lead} ${localClock(event.local)} ${tideHeight(event.feet)}`;
  }).join(', ');
}

/** The local date (YYYY-MM-DD) of an instant in a zone. */
const localDay = (iso: string, tz: string): string => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export interface ConditionsGroup {
  label: 'River' | 'Tides' | 'Weather';
  text: string;
}

/** Group only returned agency readings. Lead with the category the question asks about. */
export function conditionsGroups(c: PlaceConditions, ask: Pick<ConditionsAsk, 'tides' | 'weather'> = { tides: false, weather: false }): ConditionsGroup[] {
  if (!c.available) return [];
  const rivers = c.rivers.map((r) => {
    const values = [r.cfs !== undefined ? flow(r.cfs) : '', r.feet !== undefined ? stage(r.feet) : ''].filter(Boolean).join(' and ');
    return `${r.name}: ${values} at ${clockTime(r.time, c.tz)} (USGS gauge, provisional).`;
  });
  const today = localDay(c.generatedAt, c.tz);
  const tides = c.tides.map((t) => `Tides at ${t.name}: ${tideWords(t.events, today)} (NOAA predictions).`);
  const first = c.forecast?.periods[0];
  const forecast = c.forecast && first
    ? [`${c.forecast.label} forecast for ${first.name.toLowerCase()}: ${[first.short.toLowerCase(), first.temperature !== undefined ? `${first.temperature}°${first.unit ?? ''}` : '', first.wind ? `wind ${first.wind}` : ''].filter(Boolean).join(', ')} (National Weather Service${c.forecast.updated ? `, issued ${clockTime(c.forecast.updated, c.tz)}` : ''}).`]
    : [];
  const riverGroup: ConditionsGroup = { label: 'River', text: rivers.join(' ') };
  const tideGroup: ConditionsGroup = { label: 'Tides', text: tides.join(' ') };
  const weatherGroup: ConditionsGroup = { label: 'Weather', text: forecast.join(' ') };
  const groups = ask.weather ? [weatherGroup, riverGroup, tideGroup] : ask.tides ? [tideGroup, riverGroup, weatherGroup] : [riverGroup, tideGroup, weatherGroup];
  return groups.filter((group) => group.text.length > 0);
}

/** Source links for a conditions answer: each gauge and tide station page, the forecast page, then the state's regulation pages. */
export function conditionsSources(c: PlaceConditions): { href: string; label: string }[] {
  if (!c.available) return [];
  return [
    ...c.rivers.map((r) => ({ href: r.url, label: `USGS: ${r.name}` })),
    ...c.tides.map((t) => ({ href: t.url, label: `NOAA tides: ${t.name}` })),
    ...(c.forecast ? [{ href: c.forecast.url, label: `NWS forecast: ${c.forecast.label}` }] : []),
    ...c.regulations.map((r) => ({ href: r.url, label: r.label })),
  ];
}

/** "as of 9:30 PM PST": the newest time any source gave. */
export const conditionsAsOf = (c: PlaceConditions): string => clockTime(lastUpdated(c), c.tz);
