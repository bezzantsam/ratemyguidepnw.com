import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { floridaPublicListings, floridaRegions, floridaSpeciesLabels, floridaSpeciesOptions, floridaWaterTypeLabels, floridaWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Florida fishing guides and charters | Rate Your Guide',
  description: 'Browse Florida fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/florida' },
  openGraph: { type: 'website', url: '/florida', title: 'Florida fishing guides and charters | Rate Your Guide', description: 'Browse Florida fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /florida/<id>.
const noProfile = new Set<string>(["fl-tacos-hooked-up-sportfishing-3226","fl-tacos-hooked-up-fishing-charters","fl-cocoa-beach-sportfishing","fl-cocoa-beach-surf-fishing-charters"]);

export default function FloridaPage() {
  return (
    <StatePage slug="florida" state="Florida" macro={{ slug: "gulf-coast", name: "Gulf Coast" }}
      regions={floridaRegions} listings={floridaPublicListings} speciesLabels={floridaSpeciesLabels} speciesOptions={floridaSpeciesOptions}
      waterLabels={floridaWaterTypeLabels} waterOptions={floridaWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
