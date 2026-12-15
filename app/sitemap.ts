import {fishingTripTopics} from '@/lib/fishing-trip-topics';
import type {MetadataRoute} from 'next';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {canonicalProfileUrl, isProductionApex, PUBLIC_ORIGIN, PUBLIC_PAGES} from '@/lib/canonical-share';
import {guideSlug, oregonGuides} from '@/lib/registry';
import {washingtonGuides} from '@/lib/washington';
import {areaPath} from '@/lib/state-areas';
import {allAreaPages} from '@/lib/state-areas-data';
import nationalProfilePaths from '@/lib/national-profiles/sitemap-paths.json';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isProductionApex((await headers()).get('host'))) notFound();
  return [
    // Catalogs change independently. Omit lastmod until per-page dates are available.
    ...PUBLIC_PAGES.map(path => ({url: PUBLIC_ORIGIN + path})),
    ...allAreaPages().map(({slug, region, page}) => ({url: PUBLIC_ORIGIN + areaPath(slug, region, page)})),
    ...fishingTripTopics.map(trip => ({url: PUBLIC_ORIGIN + trip.href})),
    ...oregonGuides.map(guide => ({url: canonicalProfileUrl('/guides/' + guideSlug(guide))})),
    ...washingtonGuides.map(guide => ({url: canonicalProfileUrl('/washington/' + guide.id)})),
    // National profile pages that are indexable (thin profiles are left out). No lastmod: the date is not known per page.
    ...nationalProfilePaths.map(path => ({url: PUBLIC_ORIGIN + path})),
  ];
}
