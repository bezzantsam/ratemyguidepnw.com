import type {MetadataRoute} from 'next';
import {headers} from 'next/headers';
import {isProductionApex, PUBLIC_ORIGIN} from '@/lib/canonical-share';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  if (!isProductionApex((await headers()).get('host'))) {
    return {rules: {userAgent: '*', disallow: '/'}};
  }
  // Crawlers need access to the pages with noindex to discover the exclusion.
  return {rules: {userAgent: '*', allow: '/', disallow: '/api/'}, sitemap: PUBLIC_ORIGIN + '/sitemap.xml'};
}
