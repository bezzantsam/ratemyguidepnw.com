import {premiumPilotEnabled} from './flags';
import {billingEnabled, portalEnabled} from './stripe.mjs';

/** Only these booleans cross from server configuration into an owner's profile. */
export function premiumProfileControls(reviewRepliesSupported:boolean, env:NodeJS.ProcessEnv = process.env) {
  const pilot = premiumPilotEnabled(env);
  return {
    checkoutEnabled:billingEnabled(env,pilot),
    portalEnabled:portalEnabled(env,pilot),
    repliesEnabled:pilot && reviewRepliesSupported && env.RMG_LAUNCH_ENABLED === 'true' &&
      env.NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED === 'true',
    searchEnabled:pilot && env.RMG_PREMIUM_SEARCH_ENABLED === 'true'
  };
}
