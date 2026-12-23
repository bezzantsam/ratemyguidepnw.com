import {createClient} from '@supabase/supabase-js';
import {after} from 'next/server';
import {deliverClaimAlertNow} from '@/lib/claim-alerts/delivery.mjs';
import {claimAlertListing} from '@/lib/claim-alerts/listing';
import {deliverClaimNoticesNow} from '@/lib/claim-alerts/notices.mjs';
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
 // Migration 70: the claimant is emailed too ("we received your claim"), from its own queue row.
 claimSubmitted:id=>after(async()=>{await Promise.all([
  deliverClaimAlertNow(id,process.env,createClient,claimAlertListing,fetch,{budgetMs:25000}),
  deliverClaimNoticesNow(id,process.env,createClient,claimAlertListing,fetch,{budgetMs:25000})])}),
 // Migration 70: email the claimant as soon as their claim is approved or not approved.
 claimDecided:id=>after(async()=>{await deliverClaimNoticesNow(id,process.env,createClient,claimAlertListing,fetch,{budgetMs:25000})}),
})}
