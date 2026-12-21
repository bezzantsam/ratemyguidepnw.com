import { PUBLIC_ORIGIN } from './canonical-share';

export type Crumb = { name: string; path: string };

/** The one structured-data type the site uses on navigation pages. No ratings, reviews, offers or business markup. */
export function breadcrumbJson(crumbs: readonly Crumb[]): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({ '@type': 'ListItem', position: index + 1, name: crumb.name, item: PUBLIC_ORIGIN + crumb.path })),
  }).replace(/</g, '\\u003c');
}
