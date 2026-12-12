import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { coloradoPublicListings, coloradoRegions, coloradoSpeciesLabels, coloradoSpeciesOptions, coloradoWaterTypeLabels, coloradoWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Colorado fishing guides and charters | Rate Your Guide',
  description: 'Browse Colorado fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/colorado' },
  openGraph: { type: 'website', url: '/colorado', title: 'Colorado fishing guides and charters | Rate Your Guide', description: 'Browse Colorado fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /colorado/<id>.
const noProfile = new Set<string>([]);

export default function ColoradoPage() {
  return (
    <StatePage slug="colorado" state="Colorado" macro={{ slug: "mountain-west", name: "Mountain West" }}
      regions={coloradoRegions} listings={coloradoPublicListings} speciesLabels={coloradoSpeciesLabels} speciesOptions={coloradoSpeciesOptions}
      waterLabels={coloradoWaterTypeLabels} waterOptions={coloradoWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
