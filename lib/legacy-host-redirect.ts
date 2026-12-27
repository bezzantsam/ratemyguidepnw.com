// The previous public hostname still resolves for some visitors. When this app receives those
// requests, send them permanently to the current site and keep the path and query string.
// Pure: the middleware calls it, the tests call it.

export const LEGACY_HOST_REDIRECT_STATUS = 308;
export const LEGACY_PUBLIC_HOSTS = ['ratemyguidepnw.com', 'www.ratemyguidepnw.com'] as const;
const CANONICAL_ORIGIN = 'https://rateyourguide.com';

const SKIP_PATHS = [
  '/api/guide-premium/webhook',
  '/api/website-checkout/webhook',
  '/auth/callback',
] as const;

function hostnameOf(host: string | null): string {
  if (!host) return '';
  return host.trim().toLowerCase().replace(/\.$/, '').replace(/:\d+$/, '');
}

function skipLegacyHostRedirect(pathname: string, search: string): boolean {
  if (SKIP_PATHS.some(path => pathname === path || pathname.startsWith(path + '/'))) return true;
  // Auth providers return the visitor to the page they left, often with a PKCE `code` query.
  return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).has('code');
}

/** Absolute canonical URL for a legacy-host request, or undefined when this request should stay put. */
export function legacyHostRedirectUrl(host: string | null, pathname: string, search: string, method = 'GET'): string | undefined {
  if (method !== 'GET' && method !== 'HEAD') return undefined;
  if (!LEGACY_PUBLIC_HOSTS.includes(hostnameOf(host) as typeof LEGACY_PUBLIC_HOSTS[number])) return undefined;
  if (skipLegacyHostRedirect(pathname, search)) return undefined;
  const path = pathname.startsWith('/') ? pathname : '/' + pathname;
  const query = !search || search === '?' ? '' : (search.startsWith('?') ? search : '?' + search);
  return CANONICAL_ORIGIN + path + query;
}
