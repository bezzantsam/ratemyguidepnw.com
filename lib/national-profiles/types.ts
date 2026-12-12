// Types for the national profile pages (patch 11). Data only; no runtime code.
export type LocationKind = 'departure' | 'base' | 'service-area' | 'locality';
export type SourceKind = 'official' | 'marketplace' | 'tourism-directory' | 'state-directory';

export type ProfileLocation = Readonly<{ kind: LocationKind; value: string }>;
export type ProfileSource = Readonly<{ kind: SourceKind; url: `https://${string}`; label?: string }>;

/** One public profile. Every field below is already public on the state page; nothing else may be added. */
export type NationalProfile = Readonly<{
  id: string;
  /** Headline: the card name, which is the guide service (business) name for most cards. */
  name: string;
  /** Captain, only when the card names one separately from the business ("Capt. X - Business"). */
  captain?: string;
  vessel?: string;
  regionId: string;
  region: string;
  locations: readonly ProfileLocation[];
  sources: readonly ProfileSource[];
  /** Grouped taxonomy labels, as listed on the linked page. */
  species?: readonly string[];
  waterTypes?: readonly string[];
  /** No species and marketplace links only: the page is noindex and left out of the sitemap. */
  thin?: true;
  // Reserved optional slots. Nothing populates them today and the template renders nothing for an empty one,
  // so claiming and reviews can be added later without a URL or layout change.
  claimed?: true;
  ownerDetails?: readonly Readonly<{ label: string; value: string }>[];
  reviewsSummary?: Readonly<{ text: string; href: string }>;
}>;

export type StateProfiles = Readonly<{ slug: string; state: string; profiles: readonly NationalProfile[] }>;
