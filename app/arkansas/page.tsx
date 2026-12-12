import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { arkansasPublicListings, arkansasRegions, arkansasSpeciesLabels, arkansasSpeciesOptions, arkansasWaterTypeLabels, arkansasWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Arkansas fishing guides and charters | Rate Your Guide',
  description: 'Browse Arkansas fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/arkansas' },
  openGraph: { type: 'website', url: '/arkansas', title: 'Arkansas fishing guides and charters | Rate Your Guide', description: 'Browse Arkansas fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /arkansas/<id>.
const noProfile = new Set<string>([]);

export default function ArkansasPage() {
  return (
    <StatePage slug="arkansas" state="Arkansas" macro={{ slug: "southeast-atlantic", name: "Southeast Atlantic" }}
      regions={arkansasRegions} listings={arkansasPublicListings} speciesLabels={arkansasSpeciesLabels} speciesOptions={arkansasSpeciesOptions}
      waterLabels={arkansasWaterTypeLabels} waterOptions={arkansasWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites and public marketplace listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
