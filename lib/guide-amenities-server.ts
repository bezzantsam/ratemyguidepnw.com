// Server helper for search filters and the guide-finder chat: published captain checklists per listing.
// Usage (route handler or server component):
//   const row = await guideAmenities.forGuide('OR', 'OG.0000047');          // {amenities, facts, ...} | null
//   const {keys} = await guideAmenities.search('good with kids, heated boat'); // ["OR:OG...", "US:ak-..."] | null
// keys is null when the query names no amenity; an empty list means nobody has published a match.
import {createClient} from '@supabase/supabase-js';
import {createAmenitiesIndex} from '@/lib/guide-amenities/server.mjs';

export const guideAmenities = createAmenitiesIndex(createClient, process.env);
export type {PublishedAmenities} from '@/lib/guide-amenities/server.mjs';
