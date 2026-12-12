import {fishingTripTopics} from '@/lib/fishing-trip-topics';
import type {MetadataRoute} from 'next';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {canonicalProfileUrl, isProductionApex, PUBLIC_ORIGIN, PUBLIC_PAGES} from '@/lib/canonical-share';
import {guideSlug, oregonGuides} from '@/lib/registry';
import {washingtonGuides} from '@/lib/washington';
import {LIVE_MARKET_PATHS, MARKETS_LASTMOD} from '@/lib/markets';
import nationalProfilePaths from '@/lib/national-profiles/sitemap-paths.json';

export const dynamic = 'force-dynamic';

const lastmodPaths = new Set<string>(['/states', '/oregon', ...LIVE_MARKET_PATHS]);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isProductionApex((await headers()).get('host'))) notFound();
  return [
    // lastmod only where the date is known: the state pages, /states and /oregon share the market data date.
    ...PUBLIC_PAGES.map(path => ({url: PUBLIC_ORIGIN + path, ...(lastmodPaths.has(path) ? {lastModified: MARKETS_LASTMOD} : {})})),
    ...fishingTripTopics.map(trip => ({url: PUBLIC_ORIGIN + trip.href})),
    ...oregonGuides.map(guide => ({url: canonicalProfileUrl('/guides/' + guideSlug(guide))})),
    ...washingtonGuides.map(guide => ({url: canonicalProfileUrl('/washington/' + guide.id)})),
    // National profile pages that are indexable (thin profiles are left out). No lastmod: the date is not known per page.
    ...nationalProfilePaths.map(path => ({url: PUBLIC_ORIGIN + path})),
  ];
}
