import type {MetadataRoute} from 'next';
import {headers} from 'next/headers';
import {isProductionApex} from '@/lib/canonical-share';
import {productionRobots} from '@/lib/robots-policy';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  if (!isProductionApex((await headers()).get('host'))) {
    return {rules: {userAgent: '*', disallow: '/'}};
  }
  // Crawlers need access to the pages with noindex to discover the exclusion.
  // Training scrapers and non-search harvesters are named and disallowed;
  // Googlebot, Bingbot, and social preview crawlers keep the default allow.
  return productionRobots();
}
