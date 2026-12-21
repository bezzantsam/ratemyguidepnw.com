// Patch 56: conditions in Guide Finder. Two ways in, both over the patch 55 registry and clients (lib/conditions):
//   conditionsAnswer()   search mode (no model): "how's the Wilson running" -> the agencies' own numbers, each with agency and time,
//                        then the guides for that water (the same scoped search /search runs).
//   runGetConditions()   the get_conditions tool: the same readings as data for the model, without URLs (the site shows the sources).
// Nothing is estimated: a source that answered nothing is left out, and when every source is down nothing is said about conditions.
import type { PlaceConditions } from '../conditions';
import { conditionsQuestion, conditionsGroups, conditionsSources, findConditionsPlace, STATE_NAMES, type ConditionsAsk } from '../conditions/ask';
import { localClock, clockTime } from '../conditions';
import { resolvePlace, type ConditionsPlace } from '../conditions/waters';
import type { DirectoryAdapter } from './directory-adapter';
import type { ScopedSource } from './scoped';
import { scopedSearch } from './scoped';
import type { CatalogSearch } from './search';
import { MAX_LIMIT } from './search';
import type { Card, FinderLink } from './types';

/** Live conditions for a registry key (lib/conditions getConditionsForPlace on the site, recorded fixtures in tests). */
export type ConditionsLookup = (placeKey: string) => Promise<PlaceConditions | null>;

/** A conditions answer before refs and links are added (engine.ts assembles the FinderResult). */
export interface ConditionsAnswer {
  text: string;
  cards: Card[];
  total: number;
  sources: FinderLink[];
  conditions?: PlaceConditions;
  /** The /search link of the guides shown, and the query behind it. */
  guidesLink?: FinderLink;
  guidesQuery?: { scope: string; text: string };
}

/** The water as a sentence names it: "the Wilson River", "Tillamook Bay", "Oregon". */
export const placePhrase = (place: Pick<ConditionsPlace, 'kind' | 'label'>): string => (place.kind === 'water' ? `the ${place.label}` : place.label);

/** Search text for a place's guides, most specific first: its label (each part), a river's bare name, its aliases, its forecast town. */
export function guideTexts(place: ConditionsPlace): string[] {
  const texts: string[] = [];
  const add = (value: string | undefined) => { const text = value?.replace(/^the\s+/i, '').trim(); if (text && !texts.some((known) => known.toLowerCase() === text.toLowerCase())) texts.push(text); };
  for (const part of place.label.split(/\s+and\s+/i)) add(part);
  if (place.kind === 'water') add(place.label.replace(/\s+River\b.*$/, ''));
  for (const alias of place.aliases ?? []) if (!/guides?$/.test(alias)) add(alias.replace(/-/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase()));
  add(place.forecast?.label);
  return texts;
}

/** The guides for a place: its state, narrowed by the first of its names that /search finds listings for. */
async function guidesFor(place: ConditionsPlace, catalog: CatalogSearch, directory: DirectoryAdapter, scoped: ScopedSource | undefined): Promise<Pick<ConditionsAnswer, 'cards' | 'total' | 'guidesLink' | 'guidesQuery'>> {
  if (!scoped) return { cards: [], total: 0 };
  const scope = STATE_NAMES[place.state];
  const texts = place.kind === 'state' ? [''] : guideTexts(place);
  for (const text of texts) {
    try {
      const found = await scopedSearch({ scope, ...(text ? { text } : {}), limit: MAX_LIMIT }, scoped, catalog, directory);
      // The total counts even when a card cannot be built just now (the directory unreadable): /search lists the same guides.
      if (found.result.total > 0) {
        return { cards: found.result.rows, total: found.result.total, ...(found.result.scopedLink ? { guidesLink: found.result.scopedLink } : {}), guidesQuery: { scope, text } };
      }
    } catch { /* the scoped source could not be read: no guides, the conditions still stand */ }
  }
  return { cards: [], total: 0 };
}

/**
 * Search mode. Undefined when the question is not about conditions at a registry place, or when neither the agencies nor the
 * listings had anything for it (the ordinary search then answers, and nothing is said about conditions).
 */
export async function conditionsAnswer(question: string, lookup: ConditionsLookup, catalog: CatalogSearch, directory: DirectoryAdapter, scoped?: ScopedSource): Promise<ConditionsAnswer | undefined> {
  const ask: ConditionsAsk | undefined = conditionsQuestion(question);
  if (!ask) return undefined;
  const [conditions, guides] = await Promise.all([
    lookup(ask.place.key).catch(() => null),
    guidesFor(ask.place, catalog, directory, scoped),
  ]);
  const groups = conditions ? conditionsGroups(conditions, ask) : [];
  const lines = groups.map(({ label, text }) => `• ${label} — ${text}`);
  if (lines.length === 0 && guides.total === 0) return undefined;
  const guideLine = guides.total > 0 ? `Guides for ${placePhrase(ask.place)}:` : '';
  return {
    text: [...lines, guideLine].filter(Boolean).join('\n'),
    cards: guides.cards,
    total: guides.total,
    sources: conditions && lines.length > 0 ? conditionsSources(conditions) : [],
    ...(conditions && lines.length > 0 ? { conditions } : {}),
    ...(guides.guidesLink ? { guidesLink: guides.guidesLink } : {}),
    ...(guides.guidesQuery ? { guidesQuery: guides.guidesQuery } : {}),
  };
}

/** The registry place a tool argument names: a key or alias ("wilson-river"), or a name in words ("Wilson River", "Garibaldi"). */
export function placeFromArgument(value: string): ConditionsPlace | undefined {
  const slug = value.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return resolvePlace(slug) ?? findConditionsPlace(value);
}

/** The readings as the model sees them: numbers with units, agency and local time; no URL (the site shows the sources). */
export function renderConditionsForModel(c: PlaceConditions): string {
  if (!c.available) return JSON.stringify({ status: 'unavailable', place: c.place.label, message: 'No agency returned data for this place just now. Say nothing about conditions; never estimate them.' });
  return JSON.stringify({
    status: 'ok',
    place: c.place.label,
    state: STATE_NAMES[c.place.state],
    river_gauges: c.rivers.map((r) => ({ gauge: r.name, ...(r.cfs !== undefined ? { flow_cfs: r.cfs } : {}), ...(r.feet !== undefined ? { gage_height_ft: r.feet } : {}), read_at: clockTime(r.time, c.tz), source: 'USGS Water Data (provisional)' })),
    tide_predictions: c.tides.map((t) => ({ station: t.name, next: t.events.map((e) => ({ type: e.type, local_time: `${e.local.slice(0, 10)} ${localClock(e.local)}`, height_ft_mllw: e.feet })), source: 'NOAA Tides & Currents predictions' })),
    ...(c.forecast ? { forecast: { point: c.forecast.label, ...(c.forecast.updated ? { issued_at: clockTime(c.forecast.updated, c.tz) } : {}), periods: c.forecast.periods, source: 'National Weather Service' } } : {}),
    rules: 'Use these numbers exactly as given, each with its agency and time (for example: the USGS gauge read 1,240 cfs at 9:30 PM PST). Never round into a judgement of how the fishing is, never estimate a missing value, never forecast beyond the periods given. The site shows the source links under your answer.',
  });
}

export type ConditionsToolResult = { content: string; isError: boolean; conditions?: PlaceConditions };

/** get_conditions. Never throws. */
export async function runGetConditions(input: Record<string, unknown>, lookup: ConditionsLookup | undefined): Promise<ConditionsToolResult> {
  const value = typeof input.place === 'string' ? input.place.trim().slice(0, 80) : '';
  if (!value) return { content: JSON.stringify({ error: 'place: a river, bay, town or state name is required' }), isError: true };
  if (!lookup) return { content: JSON.stringify({ status: 'unavailable', message: 'Conditions cannot be read in this deployment. Say nothing about conditions.' }), isError: false };
  const place = placeFromArgument(value);
  if (!place) return { content: JSON.stringify({ status: 'not_covered', message: 'The site has no live conditions for that place. Say nothing about its conditions; do not estimate them.' }), isError: false };
  const conditions = await lookup(place.key).catch(() => null);
  if (!conditions) return { content: JSON.stringify({ status: 'unavailable', place: place.label, message: 'No agency returned data just now. Say nothing about conditions.' }), isError: false };
  return { content: renderConditionsForModel(conditions), isError: false, ...(conditions.available ? { conditions } : {}) };
}

/** Rules added to the system prompt when conditions are wired. Frozen text: part of the cached prefix. */
export const CONDITIONS_RULES = `## Live conditions
- get_conditions returns river gauge readings (USGS), tide predictions (NOAA) and a short forecast (National Weather Service) for the rivers, bays and coasts the site covers. Use it when the angler asks how a river is running, about flows, levels, tides or the weather.
- Present readings in a short list with one line per available category (River, Tides, Weather). Lead with the category requested.
- Give each number exactly as returned, with its agency and time ("the USGS gauge near Tillamook read 1,240 cfs at 9:30 PM PST"). Never estimate, round into a verdict about the fishing, or describe a value the tool did not return.
- If it answers not_covered or unavailable, say nothing about conditions and answer the rest of the question.`;
