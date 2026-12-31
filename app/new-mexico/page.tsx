import type { Metadata } from 'next';
import { catalogDescription } from '@/lib/state-page';
import StatePage from '@/components/StatePage';
import { newMexicoPublicListings, newMexicoRegions, newMexicoSpeciesLabels, newMexicoSpeciesOptions, newMexicoWaterTypeLabels, newMexicoWaterTypeOptions } from './catalog';

const description = catalogDescription('New Mexico', newMexicoRegions, newMexicoPublicListings);

export const metadata: Metadata = {
  title: 'New Mexico fishing guides and charters | Rate Your Guide',
  description,
  alternates: { canonical: '/new-mexico' },
  openGraph: { type: 'website', url: '/new-mexico', title: 'New Mexico fishing guides and charters | Rate Your Guide', description, siteName: 'Rate Your Guide', images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: 'Rate Your Guide fishing guide directory' }] },
  robots: { index: true, follow: true },
};

// Cards with no profile page yet (held back for owner review); every other card links to /new-mexico/<id>.
const noProfile = new Set<string>([]);

export default function NewMexicoPage() {
  return (
    <StatePage slug="new-mexico" state="New Mexico" macro={{ slug: "southwest", name: "Southwest" }}
      regions={newMexicoRegions} listings={newMexicoPublicListings} speciesLabels={newMexicoSpeciesLabels} speciesOptions={newMexicoSpeciesOptions}
      waterLabels={newMexicoWaterTypeLabels} waterOptions={newMexicoWaterTypeOptions} noProfile={[...noProfile]}
      footnote={"Listings link to operator official websites, public marketplace listings, tourism directory listings and state directory listings. Inclusion is not an endorsement or verification, and a listed locality is not a confirmed departure point."} />
  );
}
