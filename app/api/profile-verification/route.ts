import {createClient} from '@supabase/supabase-js';
import {handleProfileVerification} from '@/lib/profile-verification/handler.mjs';
import {oregonGuides} from '@/lib/registry';
import {washingtonGuides} from '@/lib/washington';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';

export const dynamic = 'force-dynamic';

const listings = {
  OR: new Set(oregonGuides.map(guide => guide.registration)),
  WA: new Set(washingtonGuides.map(guide => guide.id)),
};
type Jurisdiction = keyof typeof listings | 'US';

function handle(request: Request) {
  return handleProfileVerification(request, createClient, process.env,
    (jurisdiction: Jurisdiction, sourceId: string) =>
      jurisdiction === 'US' ? nationalProfilePaths().has(sourceId) : listings[jurisdiction].has(sourceId));
}
export {handle as GET, handle as POST};
