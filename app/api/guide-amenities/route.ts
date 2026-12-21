import {createClient} from '@supabase/supabase-js';
import {handleGuideAmenities} from '@/lib/guide-amenities/handler.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';

export const dynamic='force-dynamic';

// Washington ids resolve with the same listing version the claim lane uses (app/api/launch).
export async function POST(request:Request) {
  return handleGuideAmenities(request,createClient,process.env,washingtonReviewVersion,nationalProfilePaths());
}
