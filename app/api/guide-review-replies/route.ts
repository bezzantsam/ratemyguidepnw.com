import {createClient} from '@supabase/supabase-js';
import {premiumPilotEnabled} from '@/lib/guide-premium/flags';
import {handleGuideReviewReplies} from '@/lib/guide-review-replies/handler.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';

export const dynamic='force-dynamic';
export function POST(request:Request){
 return handleGuideReviewReplies(request,createClient,process.env,washingtonReviewVersion,premiumPilotEnabled(),nationalProfilePaths());
}
