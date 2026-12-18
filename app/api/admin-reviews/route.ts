import {createClient} from '@supabase/supabase-js';
import {handleAdminReviews} from '@/lib/admin-reviews.mjs';
import {dockReviewProfiles} from '@/lib/dock-talk';

// Patch 67: admin-only Dock Talk. rmg_admin_recent_reviews_v1 is site-admin-only in the database.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let paths: Map<string, string> | undefined;
function profilePath(jurisdiction: string, sourceId: string): string | null {
  if (!paths) {
    paths = new Map();
    for (const p of dockReviewProfiles().values()) paths.set(p.jurisdiction + ':' + p.sourceId, p.profilePath);
  }
  return paths.get(jurisdiction + ':' + sourceId) ?? null;
}

export function POST(request: Request) {
  return handleAdminReviews(request, createClient, process.env, profilePath);
}
