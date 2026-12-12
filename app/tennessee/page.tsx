import type { Metadata } from 'next';
import StatePage from '@/components/StatePage';
import { tennesseePublicListings, tennesseeRegions, tennesseeSpeciesLabels, tennesseeSpeciesOptions, tennesseeWaterTypeLabels, tennesseeWaterTypeOptions } from './catalog';

export const metadata: Metadata = {
  title: 'Tennessee fishing guides and charters | Rate Your Guide',
  description: 'Browse Tennessee fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.',
  alternates: { canonical: '/tennessee' },
  openGraph: { type: 'website', url: '/tennessee', title: 'Tennessee fishing guides and charters | Rate Your Guide', description: 'Browse Tennessee fishing guide and charter operators by region. Trip departures, operator bases, service areas and listed localities are labeled separately.', siteName: 'Rate Your Guide', images: [{ url: '/share-card.png', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /tennessee/<id>.
const noProfile = new Set<string>(["tn-smoky-mountain-angler","tn-smoky-mountain-guides"]);

export default function TennesseePage() {
  return (
    <StatePage slug="tennessee" state="Tennessee" macro={{ slug: "southeast-atlantic", name: "Southeast Atlantic" }}
      regions={tennesseeRegions} listings={tennesseePublicListings} speciesLabels={tennesseeSpeciesLabels} speciesOptions={tennesseeSpeciesOptions}
      waterLabels={tennesseeWaterTypeLabels} waterOptions={tennesseeWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings and tourism directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
