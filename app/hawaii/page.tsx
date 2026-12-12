import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { hawaiiPublicListings, hawaiiRegions, hawaiiSpeciesLabels, hawaiiSpeciesOptions, hawaiiWaterTypeLabels, hawaiiWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Hawaii fishing guides and charters | Rate Your Guide',
  description: 'Browse Hawaii fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/hawaii' },
  openGraph: { type: 'website', url: '/hawaii', title: 'Hawaii fishing guides and charters | Rate Your Guide', description: 'Browse Hawaii fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /hawaii/<id>.
const noProfile = new Set<string>(["hi-phantom-sport-fishing-kona","hi-phantom-sportfishing"]);

export default function HawaiiPage() {
  return (
    <StatePage slug="hawaii" state="Hawaii" macro={{ slug: "hawaii", name: "Hawaii guides" }}
      regions={hawaiiRegions} listings={hawaiiPublicListings} speciesLabels={hawaiiSpeciesLabels} speciesOptions={hawaiiSpeciesOptions}
      waterLabels={hawaiiWaterTypeLabels} waterOptions={hawaiiWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
