import type { MetadataRoute } from 'next';
import { PUBLIC_ORIGIN } from '@/lib/canonical-share';
import { publicRobots } from '@/lib/discoverability';

export default function robots(): MetadataRoute.Robots {
  if (!publicRobots.index) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/api/', '/claim/', '/intel/', '/preview', '/write-review'],
    },
    sitemap: `${PUBLIC_ORIGIN}/sitemap.xml`,
  };
}
