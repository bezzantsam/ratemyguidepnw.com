import type {CharterOffering} from './charter-offerings';
import type {DirectoryEntry} from './directory';
import {directoryEntryInState, directoryFisheryFacets} from './directory-query';
import {DEFAULT_DIRECTORY_STATE, directoryUrl} from './directory-url';
import {
  fishingRegions, namedWaters, resolveFishingPlace, sharedWaterName, sharedWaterPlace, sharedWaterAliases, type FishingPlace, type FishingState,
} from './trip-features/waters.mjs';

import type {ExplorerPlace} from './location-explorer.search';

export {filterExplorerPlaces, type ExplorerPlace} from './location-explorer.search';

const states = {OR: 'Oregon', WA: 'Washington'} as const;

export function buildLocationExplorer(
  entries: DirectoryEntry[],
  charters: CharterOffering[],
  tripDiscoveryEnabled: boolean,
): ExplorerPlace[] {
  const places = new Map<string, ExplorerPlace>();

  function add(state: FishingState, label: string, place?: FishingPlace, advertised = true) {
    const shared = sharedWaterName(place?.id ?? label);
    if (shared) place = sharedWaterPlace(shared, state);
    const id = place?.id ?? state + ':advertised:' + label;
    const existing = places.get(id);
    // Several accepted source spellings may refer to the same water. Keep a
    // directly advertised spelling in the URL while discovery is disabled.
    if (existing?.evidence === 'advertised' || (existing && !advertised)) return;
    const waterway = shared ?? (tripDiscoveryEnabled && place ? place.id : label);
    places.set(id, {
      id, state, name: place?.name ?? label, kind: place?.kind ?? 'water',
      aliases: shared ? sharedWaterAliases(shared) : place?.aliases ?? [],
      evidence: advertised ? 'advertised' : 'catalog',
      href: directoryUrl({...DEFAULT_DIRECTORY_STATE, state: states[state], waterway}),
    });
  }

  for (const state of ['OR', 'WA'] as const) {
    for (const entry of entries) {
      if (entry.testFixture || entry.communityListing || !entry.advertisedWaters.length ||
          !directoryEntryInState(entry, states[state], true)) continue;
      const inState = (entry.fisheryOfferings ?? entry.locatedOfferings ?? [])
        .filter(offering => offering.state === state);
      for (const label of directoryFisheryFacets(entry, states[state]).waters) {
        const place = resolveFishingPlace(label, state);
        const explicitState = inState.some(offering => offering.relationship?.waterway === label);
        // Historic guide profiles can advertise trips across borders. Without
        // a water's own jurisdiction, only an unambiguous catalog match qualifies.
        if (!explicitState && (!place || resolveFishingPlace(label)?.id !== place.id)) continue;
        if (!place && resolveFishingPlace(label)) continue;
        add(state, label, place);
      }
    }

    for (const charter of charters) {
      if (charter.state !== states[state]) continue;
      for (const label of [...(charter.waters ?? []), ...(charter.waterway ? [charter.waterway] : [])]) {
        const place = resolveFishingPlace(label, state);
        if (!place && resolveFishingPlace(label)) continue;
        add(state, label, place);
      }
    }
  }

  if (tripDiscoveryEnabled) {
    for (const place of [...namedWaters, ...fishingRegions]) add(place.state, place.name, place, false);
  }
  return [...places.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
}
