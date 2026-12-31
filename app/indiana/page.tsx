import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { indianaPublicListings, indianaRegions, indianaSpeciesLabels, indianaSpeciesOptions, indianaWaterTypeLabels, indianaWaterTypeOptions } from './catalog';

const description = catalogDescription('Indiana', indianaRegions, indianaPublicListings);

export const metadata: Metadata = {
  title: 'Indiana fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/indiana' },
  openGraph: { type: 'website', url: '/indiana', title: 'Indiana fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /indiana/<id>.
const noProfile = new Set<string>(["in-fowl-hooked-fishing-charters","in-wild-cat-guide-service"]);

export default function IndianaPage() {
  return (
    <StatePage slug="indiana" state="Indiana" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={indianaRegions} listings={indianaPublicListings} speciesLabels={indianaSpeciesLabels} speciesOptions={indianaSpeciesOptions}
      waterLabels={indianaWaterTypeLabels} waterOptions={indianaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
