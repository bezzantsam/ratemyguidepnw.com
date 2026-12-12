import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { arizonaPublicListings, arizonaRegions, arizonaSpeciesLabels, arizonaSpeciesOptions, arizonaWaterTypeLabels, arizonaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Arizona fishing guides and charters | Rate Your Guide',
  description: 'Browse Arizona fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/arizona' },
  openGraph: { type: 'website', url: '/arizona', title: 'Arizona fishing guides and charters | Rate Your Guide', description: 'Browse Arizona fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /arizona/<id>.
const noProfile = new Set<string>(["az-az-legend-adventures-kayak-fishing","az-az-legend-adventures"]);

export default function ArizonaPage() {
  return (
    <StatePage slug="arizona" state="Arizona" macro={{ slug: "southwest", name: "Southwest" }}
      regions={arizonaRegions} listings={arizonaPublicListings} speciesLabels={arizonaSpeciesLabels} speciesOptions={arizonaSpeciesOptions}
      waterLabels={arizonaWaterTypeLabels} waterOptions={arizonaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
