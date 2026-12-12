import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { mainePublicListings, maineRegions, maineSpeciesLabels, maineSpeciesOptions, maineWaterTypeLabels, maineWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Maine fishing guides and charters | Rate Your Guide',
  description: 'Browse Maine fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/maine' },
  openGraph: { type: 'website', url: '/maine', title: 'Maine fishing guides and charters | Rate Your Guide', description: 'Browse Maine fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /maine/<id>.
const noProfile = new Set<string>([]);

export default function MainePage() {
  return (
    <StatePage slug="maine" state="Maine" macro={{ slug: "new-england", name: "New England" }}
      regions={maineRegions} listings={mainePublicListings} speciesLabels={maineSpeciesLabels} speciesOptions={maineSpeciesOptions}
      waterLabels={maineWaterTypeLabels} waterOptions={maineWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
