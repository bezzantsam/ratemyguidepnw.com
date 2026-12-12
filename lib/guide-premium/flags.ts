import {premiumMode} from './deployment.mjs';

export function premiumPilotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RMG_PREMIUM_BOOKING_ENABLED === 'true' && premiumMode(env) !== null;
}
