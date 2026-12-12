import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { southCarolinaPublicListings, southCarolinaRegions, southCarolinaSpeciesLabels, southCarolinaSpeciesOptions, southCarolinaWaterTypeLabels, southCarolinaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'South Carolina fishing guides and charters | Rate Your Guide',
  description: 'Browse South Carolina fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/south-carolina' },
  openGraph: { type: 'website', url: '/south-carolina', title: 'South Carolina fishing guides and charters | Rate Your Guide', description: 'Browse South Carolina fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /south-carolina/<id>.
const noProfile = new Set<string>([]);

export default function SouthCarolinaPage() {
  return (
    <StatePage slug="south-carolina" state="South Carolina" macro={{ slug: "southeast-atlantic", name: "Southeast Atlantic" }}
      regions={southCarolinaRegions} listings={southCarolinaPublicListings} speciesLabels={southCarolinaSpeciesLabels} speciesOptions={southCarolinaSpeciesOptions}
      waterLabels={southCarolinaWaterTypeLabels} waterOptions={southCarolinaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
