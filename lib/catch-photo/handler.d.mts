import type {WashingtonReviewVersion} from '../backend-launch/wa-review-source.mjs';
export function handleCatchPhoto(request:Request,createClient:typeof import('@supabase/supabase-js').createClient,
 env:NodeJS.ProcessEnv,versionFor:WashingtonReviewVersion):Promise<Response>;
