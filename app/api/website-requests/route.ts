import {createClient} from '@supabase/supabase-js';
import {after} from 'next/server';
import {sendWebsiteRequestAlert} from '@/lib/website-plans/alert.mjs';
import {handleWebsiteRequests} from '@/lib/website-plans/handler.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return handleWebsiteRequests(request, createClient, process.env, {
    submitted: (details: unknown) => after(async () => { await sendWebsiteRequestAlert(details, process.env); }),
  });
}
