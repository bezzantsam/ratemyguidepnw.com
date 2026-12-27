import {createClient} from '@supabase/supabase-js';
import {handleAdminWebsiteBilling} from '@/lib/admin-website-billing.mjs';

// Read-only website billing snapshot. The database RPC is site-admin-only and is called with the admin's own token.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return handleAdminWebsiteBilling(request, createClient, process.env);
}
