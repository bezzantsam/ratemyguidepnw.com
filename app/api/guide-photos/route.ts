import {createClient} from '@supabase/supabase-js';
import {handleGuidePhotos} from '@/lib/guide-photos/handler.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const handle=(request:Request)=>handleGuidePhotos(request,createClient,process.env,washingtonReviewVersion,nationalProfilePaths());
export {handle as GET, handle as PUT, handle as POST, handle as DELETE};
