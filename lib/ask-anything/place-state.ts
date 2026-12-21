// Patch 56: the state a question's town or water is in ("patient guide near Tillamook" -> Oregon), so a question typed on the home
// page is answered in that state, not in the whole region the town's region spans (Oregon and Washington). Two sources, both the
// site's own: the conditions registry's waters and coasts (lib/conditions/waters.ts: "Wilson River", "Garibaldi", "Kenai") and the
// fishing towns listings name as their place (the same towns the home page's place tiles come from, lib/home-waters.ts).
// A name found in more than one state ("Portland", "Newport") decides nothing; a question whose places point to two states is left
// to the existing scope rules. A listing town counts only after a place word ("near Homer", "out of Venice", "in Key West"), and never
// when it is also a fish ("Salmon", Idaho): town names are often people's names or plain words ("Austin", "Page", "Marathon"). Pure.
import { plainWords, registryStatesIn } from '../conditions/ask';
import { townName } from '../home-waters';
import type { ScopedRecord } from '../scoped-search/core';
import { findSpeciesInText } from '../scoped-search/core';

/** Words that put a place after them. */
const AT = '(?:near|in|at|around|out of|from|on|off|by|outside|to)(?: the)?';

/** A town is used only when at least this many listings name it (as for the home page's town tiles), and its name has 4+ letters. */
const MIN_LISTINGS = 2;
const MIN_NAME = 4;
/** Oregon's registry areas are management zones, not towns (as in home-waters.ts). */
const NOT_A_TOWN = new Set(['Registry area']);

const towns = new WeakMap<readonly ScopedRecord[], Map<string, Set<string>>>();

/** Town name (plain words) -> the states listings place it in. Built once per record set. */
export function townStates(records: readonly ScopedRecord[]): Map<string, Set<string>> {
  const known = towns.get(records);
  if (known) return known;
  const counts = new Map<string, Map<string, number>>();
  const stateNames = new Set(records.map((record) => plainWords(record.state)));
  for (const record of records) {
    if (!record.place || NOT_A_TOWN.has(record.placeLabel ?? '')) continue;
    const name = plainWords(townName(record.place));
    if (name.replace(/ /g, '').length < MIN_NAME || stateNames.has(name) || findSpeciesInText(name)) continue;
    const byState = counts.get(name) ?? new Map<string, number>();
    byState.set(record.state, (byState.get(record.state) ?? 0) + 1);
    counts.set(name, byState);
  }
  const map = new Map<string, Set<string>>();
  for (const [name, byState] of counts) {
    if ([...byState.values()].reduce((a, b) => a + b, 0) >= MIN_LISTINGS) map.set(name, new Set(byState.keys()));
  }
  towns.set(records, map);
  return map;
}

/** The one state the question's towns and waters are in, or undefined (none named, or they point to more than one state). */
export function placeStateOf(question: string, records: readonly ScopedRecord[]): string | undefined {
  const words = ` ${plainWords(question)} `;
  const states = registryStatesIn(question);
  for (const [name, where] of townStates(records)) {
    if (words.includes(` ${name} `) && new RegExp(` ${AT} ${name} `).test(words)) for (const state of where) states.add(state);
  }
  return states.size === 1 ? [...states][0] : undefined;
}
