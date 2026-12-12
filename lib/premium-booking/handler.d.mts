import type {createClient} from '@supabase/supabase-js';

export function handlePremiumBooking(
  request: Request, client: typeof createClient, env: NodeJS.ProcessEnv, enabled: boolean,
  resolveSource: (jurisdiction:'OR'|'WA', sourceId:string) => string | null
): Promise<Response>;
