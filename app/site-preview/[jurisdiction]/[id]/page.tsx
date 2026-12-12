// Patch 43: /site-preview/<or|wa|us>/<profile id>[?theme=river|coast|classic] — a free preview of the website we would
// build for a guide, made only from the listing and the guide's own published facts. A sales page for the guide, not a
// public page: noindex, nofollow (and the middleware's X-Robots-Tag), never in the sitemap. The listing's records are
// cached per server instance for five minutes (lib/site-preview/load.ts); the page itself renders no client JavaScript.
import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import SitePreview from '@/components/SitePreview';
import {websiteRequestState} from '@/components/launch/website-request-client';
import {buildSitePreview, previewDisplayName} from '@/lib/site-preview/model.mjs';
import {parsePreviewParams, sitePreviewPath, websiteRequestHref} from '@/lib/site-preview/paths.mjs';
import {sitePreviewShareMetadata} from '@/lib/canonical-share';
import {photoAddress, previewListing, previewRecords} from '@/lib/site-preview/load';

type Props = {params: Promise<{jurisdiction: string; id: string}>; searchParams: Promise<{theme?: string | string[]}>};

async function listingFor(params: Props['params']) {
  const {jurisdiction, id} = await params;
  const parsed = parsePreviewParams(jurisdiction, id);
  const listing = parsed && await previewListing(parsed.jurisdiction, parsed.id);
  if (!listing) notFound();
  return listing;
}

// Patch 44: the tab title and the share card name the business exactly as the page heading does (previewDisplayName,
// the model's own resolver, over the same cached records), and the link unfurls with the site's share card.
export async function generateMetadata({params}: Props): Promise<Metadata> {
  const listing = await listingFor(params);
  const {amenities} = await previewRecords(listing);
  const path = sitePreviewPath({jurisdiction: listing.jurisdiction, sourceId: listing.sourceId}) ?? '';
  return sitePreviewShareMetadata(path, previewDisplayName({listing, amenities}));
}

export default async function Page({params, searchParams}: Props) {
  const listing = await listingFor(params);
  const [{theme}, records] = await Promise.all([searchParams, previewRecords(listing)]);
  const source = {jurisdiction: listing.jurisdiction, sourceId: listing.sourceId};
  const model = buildSitePreview({listing, ...records, photoUrl: id => photoAddress(source, id), theme: typeof theme === 'string' ? theme : undefined});
  const claims = process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' &&
    (listing.jurisdiction !== 'WA' || (process.env.RMG_CLAIMS_ENABLED === 'true' && process.env.RMG_WA_CLAIMS_ENABLED === 'true'));
  return <SitePreview model={model} websiteHref={websiteRequestHref(model.title, websiteRequestState(source))}
    claimHref={claims && records.claimed === false ? `${listing.profilePath}?intent=claim#claim-profile` : null}/>;
}
