import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { delawarePublicListings, delawareRegions, delawareSpeciesLabels, delawareSpeciesOptions, delawareWaterTypeLabels, delawareWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Delaware fishing guides and charters | Rate Your Guide',
  description: 'Browse Delaware fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/delaware' },
  openGraph: { type: 'website', url: '/delaware', title: 'Delaware fishing guides and charters | Rate Your Guide', description: 'Browse Delaware fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /delaware/<id>.
const noProfile = new Set<string>([]);

export default function DelawarePage() {
  return (
    <StatePage slug="delaware" state="Delaware" macro={{ slug: "mid-atlantic", name: "Mid-Atlantic" }}
      regions={delawareRegions} listings={delawarePublicListings} speciesLabels={delawareSpeciesLabels} speciesOptions={delawareSpeciesOptions}
      waterLabels={delawareWaterTypeLabels} waterOptions={delawareWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
