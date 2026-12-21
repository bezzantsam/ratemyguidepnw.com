// The established production Supabase project is distinct from the isolated QA database.
const productionDatabase = 'https://kdzwyjizvskyonjrrogt.supabase.co';
const productionSite = 'https://rateyourguide.com';

export function premiumMode(env) {
  const requested = env.RMG_PREMIUM_STRIPE_MODE ?? 'test';
  if (requested === 'live') {
    const exactSite = env.NEXT_PUBLIC_SITE_URL === productionSite || env.NEXT_PUBLIC_SITE_URL === productionSite + '/';
    const exactDatabase = env.NEXT_PUBLIC_SUPABASE_URL === productionDatabase || env.NEXT_PUBLIC_SUPABASE_URL === productionDatabase + '/';
    return env.VERCEL_ENV === 'production' && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV === 'production') &&
      exactSite && exactDatabase ? 'live' : null;
  }
  if (requested !== 'test' || env.VERCEL_ENV === 'production' || env.VERCEL_TARGET_ENV === 'production') return null;
  if (env.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      const target = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
      if (target.hostname.replace(/\.$/, '') === new URL(productionDatabase).hostname) return null;
    } catch { return null; }
  }
  return 'test';
}
