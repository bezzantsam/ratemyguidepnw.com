import {createClient} from '@supabase/supabase-js';
import {handleGuideOfferings} from '@/lib/guide-offerings/handler.mjs';
import {washingtonListedReviewVersion} from '@/lib/wa-listed-review-version';
import {washingtonGuides} from '@/lib/washington';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';

export const dynamic='force-dynamic';

let exactListings:{sourceId:string;listingSha256:string}[]|undefined;
function washingtonListings(){
 return exactListings??=washingtonGuides.flatMap(({id:sourceId})=>{
  const listingSha256=washingtonListedReviewVersion(sourceId);
  return listingSha256?[{sourceId,listingSha256}]:[];
 });
}

export async function POST(request:Request) {
 return handleGuideOfferings(request,createClient,process.env,washingtonListings,nationalProfilePaths());
}
