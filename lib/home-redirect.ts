// Old home-page search links (patch 14). Until patch 14 the home page embedded the Oregon and Washington directory
// search, so "/?state=Oregon&species=Steelhead&q=..." was a working search link (components/UnifiedSearch.tsx with
// the `home` prop, parameters read by lib/directory-url.ts). The home page no longer searches; the same search lives on /guides
// and reads the same parameters, so those links move there permanently, parameters unchanged.
// Pure: the middleware calls it, the tests call it.

/** Every query key lib/directory-url.ts reads (its `keys` set), plus the two the review flow adds. */
export const LEGACY_HOME_KEYS: readonly string[] = [
  'q', 'state', 'area', 'water', 'port', 'species', 'method', 'gear', 'features', 'boatMake', 'boatModel', 'firstTimers', 'minBoatLength',
  'electronicsCategory', 'electronicsBrand', 'electronicsModel', 'rodBrand', 'rodModel', 'reelBrand', 'reelModel', 'month', 'unavailable', 'page',
];
export const LEGACY_HOME_STATUS = 301;

/** The /guides URL for an old home-page search link, or undefined when the request has none of the search parameters (tracking tags alone stay on the home page). */
export function legacyHomeTarget(pathname: string, search: string): string | undefined {
  if (pathname !== '/' || !search) return undefined;
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const [key, value] of params) if (LEGACY_HOME_KEYS.includes(key)) kept.append(key, value);
  const text = kept.toString();
  return text ? `/guides?${text}` : undefined;
}
