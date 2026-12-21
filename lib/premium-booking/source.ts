import {oregonGuides} from '@/lib/registry';
import {washingtonClaimSource} from '@/lib/backend-launch/wa-claim-source.mjs';
import {washingtonReviewVersion} from '@/lib/wa-listed-review-version';
import {nationalProfilePaths} from '@/lib/national-profiles/profile-paths';

const oregonRegistrations = new Set(oregonGuides.map(guide => guide.registration));

/** Only identities displayed as their own listing can be bound to Premium. */
export function premiumListingSource(jurisdiction: 'OR' | 'WA' | 'US', sourceId: string): string | null {
  if (process.env.RMG_CLAIMS_ENABLED !== 'true') return null;
  if (jurisdiction === 'OR') {
    return process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' && oregonRegistrations.has(sourceId) ? sourceId : null;
  }
  // Patch 23a: a published national card is bound by its card id, like an Oregon registration.
  if (jurisdiction === 'US') {
    return process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true' && nationalProfilePaths().has(sourceId) ? sourceId : null;
  }
  if (jurisdiction !== 'WA') return null;
  return washingtonClaimSource(sourceId, process.env, washingtonReviewVersion) ?? null;
}
