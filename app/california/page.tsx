import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { californiaPublicListings, californiaRegions, californiaSpeciesLabels, californiaSpeciesOptions, californiaWaterTypeLabels, californiaWaterTypeOptions } from './catalog';

const description = catalogDescription('California', californiaRegions, californiaPublicListings);

export const metadata: Metadata = {
  title: 'California fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/california' },
  openGraph: { type: 'website', url: '/california', title: 'California fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /california/<id>.
const noProfile = new Set<string>([]);

export default function CaliforniaPage() {
  return (
    <StatePage slug="california" state="California" macro={{ slug: "california", name: "California guides" }}
      regions={californiaRegions} listings={californiaPublicListings} speciesLabels={californiaSpeciesLabels} speciesOptions={californiaSpeciesOptions}
      waterLabels={californiaWaterTypeLabels} waterOptions={californiaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
