import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { michiganPublicListings, michiganRegions, michiganSpeciesLabels, michiganSpeciesOptions, michiganWaterTypeLabels, michiganWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Michigan fishing guides and charters | Rate Your Guide',
  description: 'Browse Michigan fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/michigan' },
  openGraph: { type: 'website', url: '/michigan', title: 'Michigan fishing guides and charters | Rate Your Guide', description: 'Browse Michigan fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /michigan/<id>.
const noProfile = new Set<string>(["mi-penrod-and-reel","mi-angling-adventures-guide-service"]);

export default function MichiganPage() {
  return (
    <StatePage slug="michigan" state="Michigan" macro={{ slug: "great-lakes-midwest", name: "Great Lakes & Midwest" }}
      regions={michiganRegions} listings={michiganPublicListings} speciesLabels={michiganSpeciesLabels} speciesOptions={michiganSpeciesOptions}
      waterLabels={michiganWaterTypeLabels} waterOptions={michiganWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
