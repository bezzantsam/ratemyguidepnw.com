import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { illinoisPublicListings, illinoisRegions, illinoisSpeciesLabels, illinoisSpeciesOptions, illinoisWaterTypeLabels, illinoisWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Illinois fishing guides and charters | Rate Your Guide',
  description: 'Browse Illinois fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/illinois' },
  openGraph: { type: 'website', url: '/illinois', title: 'Illinois fishing guides and charters | Rate Your Guide', description: 'Browse Illinois fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /illinois/<id>.
const noProfile = new Set<string>(["il-xtasea-iv-charters","il-xtasea-iv-sport-fishing"]);

export default function IllinoisPage() {
  return (
    <StatePage slug="illinois" state="Illinois" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={illinoisRegions} listings={illinoisPublicListings} speciesLabels={illinoisSpeciesLabels} speciesOptions={illinoisSpeciesOptions}
      waterLabels={illinoisWaterTypeLabels} waterOptions={illinoisWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
