import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { massachusettsPublicListings, massachusettsRegions, massachusettsSpeciesLabels, massachusettsSpeciesOptions, massachusettsWaterTypeLabels, massachusettsWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Massachusetts fishing guides and charters | Rate Your Guide',
  description: 'Browse Massachusetts fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/massachusetts' },
  openGraph: { type: 'website', url: '/massachusetts', title: 'Massachusetts fishing guides and charters | Rate Your Guide', description: 'Browse Massachusetts fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /massachusetts/<id>.
const noProfile = new Set<string>([]);

export default function MassachusettsPage() {
  return (
    <StatePage slug="massachusetts" state="Massachusetts" macro={{ slug: "new-england", name: "New England" }}
      regions={massachusettsRegions} listings={massachusettsPublicListings} speciesLabels={massachusettsSpeciesLabels} speciesOptions={massachusettsSpeciesOptions}
      waterLabels={massachusettsWaterTypeLabels} waterOptions={massachusettsWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
