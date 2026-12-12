import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { northCarolinaPublicListings, northCarolinaRegions, northCarolinaSpeciesLabels, northCarolinaSpeciesOptions, northCarolinaWaterTypeLabels, northCarolinaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'North Carolina fishing guides and charters | Rate Your Guide',
  description: 'Browse North Carolina fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/north-carolina' },
  openGraph: { type: 'website', url: '/north-carolina', title: 'North Carolina fishing guides and charters | Rate Your Guide', description: 'Browse North Carolina fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /north-carolina/<id>.
const noProfile = new Set<string>([]);

export default function NorthCarolinaPage() {
  return (
    <StatePage slug="north-carolina" state="North Carolina" macro={{ slug: "southeast-atlantic", name: "Southeast Atlantic" }}
      regions={northCarolinaRegions} listings={northCarolinaPublicListings} speciesLabels={northCarolinaSpeciesLabels} speciesOptions={northCarolinaSpeciesOptions}
      waterLabels={northCarolinaWaterTypeLabels} waterOptions={northCarolinaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
