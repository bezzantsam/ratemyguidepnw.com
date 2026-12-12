import {createClient} from '@supabase/supabase-js';
import {handleAdminPulse} from '@/lib/admin-pulse.mjs';

// Patch 49: the admin Pulse bar. rmg_admin_pulse_v1 is site-admin-only in the database and is read with the admin's own token.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return handleAdminPulse(request, createClient, process.env);
}
