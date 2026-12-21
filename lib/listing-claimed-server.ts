// Server helper: the profile page's "has an approved owner" check (migration 39), with the publishable key.
import {createClient} from '@supabase/supabase-js';
import {createClaimedReader} from '@/lib/listing-claimed.mjs';

export const listingClaimed = createClaimedReader(createClient, process.env);
