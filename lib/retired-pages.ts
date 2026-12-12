// Retired pages (patch 52). The separate rating finder page ("Write a Review" in the header) is gone: rating starts from
// the home search, whose results each link to the guide's rating form, or from a profile. Old links to the page and any
// path under it move permanently to the home page, query string kept.
// Pure: the middleware calls it, the tests call it.

export const RETIRED_PAGE_STATUS = 308;
const RETIRED_PREFIX = '/write-review';

/** The home-page URL for a request to the retired rating finder page, or undefined for every other path. */
export function retiredPageTarget(pathname: string, search: string): string | undefined {
  if (pathname !== RETIRED_PREFIX && !pathname.startsWith(RETIRED_PREFIX + '/')) return undefined;
  return '/' + (search && search !== '?' ? (search.startsWith('?') ? search : '?' + search) : '');
}
