import Link from 'next/link';
import {notFound} from 'next/navigation';
import {createClient} from '@supabase/supabase-js';
import {isListingId, listingClient, readPublicListing} from '@/lib/listing-suggestions/handler.mjs';
import ReturnToResults from '@/components/ReturnToResults';

export const dynamic = 'force-dynamic';
export default async function CommunityListing({params}: {params:Promise<{id:string}>}) {
  const {id} = await params;
  if (process.env.RMG_GUIDE_SUGGESTIONS_ENABLED !== 'true' || !isListingId(id)) notFound();
  const client = listingClient(createClient, process.env);
  if (!client) throw new Error('Directory connection unavailable');
  const listing = await readPublicListing(client,id);
  if (!listing) notFound();
  const state = listing.state === 'OR' ? 'Oregon' : 'Washington';
  return <main>
    <h1>{listing.name}</h1>
    <p>{[listing.area, state].filter(Boolean).join(', ')}</p>
    <p>Added to the directory after a community suggestion.</p>
    <ReturnToResults fallback="/guides"/>
    <p><Link href="/">Find a guide to review</Link></p>
  </main>;
}
