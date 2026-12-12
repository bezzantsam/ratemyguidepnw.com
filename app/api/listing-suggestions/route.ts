import {createClient} from '@supabase/supabase-js';
import {handleListings} from '@/lib/listing-suggestions/handler.mjs';
import {findGuide} from '@/lib/registry';
import {washingtonGuide} from '@/lib/washington';

export const dynamic = 'force-dynamic';

function existingPath(path: string) {
  if (path.startsWith('/guides/')) return !!findGuide(path.slice('/guides/'.length));
  if (path.startsWith('/washington/')) return !!washingtonGuide(path.slice('/washington/'.length));
  return false;
}

function handle(req: Request) {
  return handleListings(req, createClient, process.env, existingPath);
}
export {handle as GET, handle as POST};
