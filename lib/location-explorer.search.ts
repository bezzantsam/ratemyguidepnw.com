import type {FishingPlace, FishingState} from './trip-features/waters.mjs';

export type ExplorerPlace = {
  id: string;
  name: string;
  state: FishingState;
  kind: FishingPlace['kind'] | 'water';
  aliases: string[];
  evidence: 'advertised' | 'catalog';
  href: string;
};

function foldPlaceName(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function filterExplorerPlaces(places: ExplorerPlace[], state: FishingState, query: string): ExplorerPlace[] {
  const scoped = places.filter(place => place.state === state);
  // The water catalog accepts this local spelling for the river, lake and reservation.
  const text = foldPlaceName(query).replace(/\bquinalt\b/g, 'quinault');
  if (!text) return scoped;
  const words = text.split(' ');
  return scoped.flatMap(place => {
    const labels = [place.name, ...place.aliases].map(foldPlaceName);
    if (!labels.some(label => words.every(word => label.includes(word)))) return [];
    const rank = labels.includes(text) ? 0 : labels.some(label => label.startsWith(text)) ? 1 : 2;
    return [{place, rank}];
  }).sort((a, b) => a.rank - b.rank || a.place.name.localeCompare(b.place.name, 'en')).map(match => match.place);
}
