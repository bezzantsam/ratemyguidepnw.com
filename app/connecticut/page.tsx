import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { connecticutPublicListings, connecticutRegions, connecticutSpeciesLabels, connecticutSpeciesOptions, connecticutWaterTypeLabels, connecticutWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Connecticut fishing guides and charters | Rate Your Guide',
  description: 'Browse Connecticut fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/connecticut' },
  openGraph: { type: 'website', url: '/connecticut', title: 'Connecticut fishing guides and charters | Rate Your Guide', description: 'Browse Connecticut fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /connecticut/<id>.
const noProfile = new Set<string>(["ct-middlebank-sport-fishing","ct-sea-sprite-sportfishing"]);

export default function ConnecticutPage() {
  return (
    <StatePage slug="connecticut" state="Connecticut" macro={{ slug: "new-england", name: "New England" }}
      regions={connecticutRegions} listings={connecticutPublicListings} speciesLabels={connecticutSpeciesLabels} speciesOptions={connecticutSpeciesOptions}
      waterLabels={connecticutWaterTypeLabels} waterOptions={connecticutWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
