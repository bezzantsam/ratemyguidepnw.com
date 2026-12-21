import {createClient} from '@supabase/supabase-js';
import {after} from 'next/server';
import {deliverClaimAlertNow} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';
import {handleLaunch} from '@/lib/backend-launch/handler.mjs';
import {washingtonCatalogModerationName,washingtonReviewVersion} from '@/lib/wa-listed-review-version';

import {washingtonGuides} from '@/lib/washington';
import {engagementProfilePaths} from '@/lib/national-profiles/profile-paths';

const waDirectorySourceIds=washingtonGuides.map(guide=>guide.id);

export const dynamic='force-dynamic';
export async function POST(req:Request){return handleLaunch(req,createClient,process.env,washingtonReviewVersion,washingtonCatalogModerationName,waDirectorySourceIds,engagementProfilePaths(),{
 // Patch 31: email the owner as soon as a new claim commits; the queued row is the durable backup.
 // Patch 40: after() keeps the function alive until this promise settles (Vercel waitUntil); the send is bounded to
 // 25 s overall and always records its outcome and reason. Retries: admin claims queue load, then the scheduled worker.
 claimSubmitted:id=>after(async()=>{await deliverClaimAlertNow(id,process.env,createClient,claimAlertListing,fetch,{budgetMs:25000})}),
})}
