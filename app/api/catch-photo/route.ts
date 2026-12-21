import {createClient} from '@supabase/supabase-js';
import {handleCatchPhoto} from '@/lib/catch-photo/handler.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';

export const runtime='nodejs';
export const dynamic='force-dynamic';
function handle(request:Request) {
  return handleCatchPhoto(request,createClient,process.env,washingtonReviewVersion);
}
export {handle as POST, handle as PUT, handle as DELETE};
