// Server only. Mirror the actual route for this profile, including the WA pilots.
import { washingtonReviewSource } from '../backend-launch/wa-review-source.mjs';
import { washingtonReviewVersion } from '../wa-listed-review-version';
import type { ScopedRecord } from './core';

export function canRateListing(record: Pick<ScopedRecord, 'href' | 'id'>, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.RMG_LAUNCH_ENABLED !== 'true') return false;
  return record.href.startsWith('/washington/')
    ? Boolean(washingtonReviewSource(record.id, env, washingtonReviewVersion))
    : env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED === 'true';
}
