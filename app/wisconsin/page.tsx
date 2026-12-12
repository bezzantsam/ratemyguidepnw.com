import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { wisconsinPublicListings, wisconsinRegions, wisconsinSpeciesLabels, wisconsinSpeciesOptions, wisconsinWaterTypeLabels, wisconsinWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Wisconsin fishing guides and charters | Rate Your Guide',
  description: 'Browse Wisconsin fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/wisconsin' },
  openGraph: { type: 'website', url: '/wisconsin', title: 'Wisconsin fishing guides and charters | Rate Your Guide', description: 'Browse Wisconsin fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /wisconsin/<id>.
const noProfile = new Set<string>(["wi-reel-sensation-fishing-charters","wi-kinn-s-sport-fishing","wi-lynn-a-fishing-charters","wi-lynn-a-charter-fishing"]);

export default function WisconsinPage() {
  return (
    <StatePage slug="wisconsin" state="Wisconsin" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={wisconsinRegions} listings={wisconsinPublicListings} speciesLabels={wisconsinSpeciesLabels} speciesOptions={wisconsinSpeciesOptions}
      waterLabels={wisconsinWaterTypeLabels} waterOptions={wisconsinWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
