// Saved guides resolve up to 50 published national cards by ID.
import {nationalProfilesByIds} from '@/lib/national-profiles/search-server';

export const runtime = 'nodejs';

export function GET(request: Request): Response {
  const params = new URL(request.url).searchParams;
  const ids = params.getAll('ids');
  const list = ids.length === 1 ? ids[0].split(',') : [];
  if ([...params.keys()].some(key => key !== 'ids') || !list.length || list.length > 50 || list.some(id => id.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))) {
    return Response.json({error: 'invalid_input'}, {status: 400, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
  }
  return Response.json({items: nationalProfilesByIds([...new Set(list)])}, {headers: {'Cache-Control': 'public, max-age=300, s-maxage=3600', 'X-Content-Type-Options': 'nosniff'}});
}
