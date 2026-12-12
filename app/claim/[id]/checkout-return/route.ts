import {getDirectoryEntry} from '@/lib/directory';

export const dynamic = 'force-dynamic';

export async function GET(request:Request, {params}:{params:Promise<{id:string}>}) {
  const {id} = await params;
  const guide = getDirectoryEntry(id);
  const headers = {'Cache-Control':'private, no-store'};
  if (!guide) return new Response(null, {status:404, headers});
  const values = new URL(request.url).searchParams.getAll('premium');
  const result = values.length === 1 ? values[0] : undefined;
  const canClaim = guide.href.startsWith('/guides/')
    ? process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true'
    : process.env.RMG_CLAIMS_ENABLED === 'true' && process.env.RMG_WA_CLAIMS_ENABLED === 'true';
  const claimPath = '/claim/' + encodeURIComponent(id);
  const location = canClaim && (result === 'return' || result === 'cancelled')
    ? guide.href + '?intent=claim&premium=' + result + '#guide-premium'
    : claimPath;
  return new Response(null, {status:303, headers:{...headers, Location:location}});
}
