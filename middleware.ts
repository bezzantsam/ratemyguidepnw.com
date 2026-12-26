import {NextResponse, type NextRequest} from 'next/server';
import {isProductionApex, isSearchPagePath} from './lib/canonical-share';
import {PROFILE_REDIRECT_STATUS, profileRedirectTarget} from './lib/national-profiles/redirects';
import {LEGACY_HOME_STATUS, legacyHomeTarget} from './lib/home-redirect';
import {LEGACY_HOST_REDIRECT_STATUS, legacyHostRedirectUrl} from './lib/legacy-host-redirect';
import {RETIRED_PAGE_STATUS, retiredPageTarget} from './lib/retired-pages';

export function middleware(request: NextRequest) {
  const {pathname, search} = request.nextUrl;
  // The previous public hostname moves permanently to rateyourguide.com, path and query kept.
  const legacyHost = legacyHostRedirectUrl(request.headers.get('host'), pathname, search, request.method);
  if (legacyHost) return NextResponse.redirect(legacyHost, LEGACY_HOST_REDIRECT_STATUS);
  // A retired national profile id moves permanently to the card it was merged into: a real 301, no query string carried over.
  const moved = profileRedirectTarget(pathname);
  if (moved) return NextResponse.redirect(new URL(moved, request.url), PROFILE_REDIRECT_STATUS);
  // Skip the second redirect when the retired finder would land on a legacy home search.
  const retired = retiredPageTarget(pathname, search);
  if (retired) {
    const target = legacyHomeTarget('/', search) ?? retired;
    return NextResponse.redirect(new URL(target, request.url), RETIRED_PAGE_STATUS);
  }
  // An old home-page directory search link (/?state=Oregon&species=...) moves permanently to the same search on /guides.
  const legacy = legacyHomeTarget(pathname, search);
  if (legacy) return NextResponse.redirect(new URL(legacy, request.url), LEGACY_HOME_STATUS);
  const response = NextResponse.next();
  const discoveryFile = pathname === '/robots.txt' || pathname === '/sitemap.xml';
  if (!isProductionApex(request.headers.get('host')) || search || (!discoveryFile && !isSearchPagePath(pathname))) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return response;
}

// Keep rendering assets available to crawlers and outside the page indexing policy.
export const config = {matcher: ['/((?!_next/static/|_next/image/|locations/|share-card\\.png$).*)']};
