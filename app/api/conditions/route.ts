// Patch 55: GET /api/conditions?place=<registry key or alias> → the same data as the "Conditions now" card, as JSON.
// Input is checked against the registry only (lib/conditions/waters.ts): anything else is 400 (malformed) or 404 (not a registry place),
// before any outside request is made. No rate limit is needed: every agency answer comes from Next's data cache (20 minutes), and the
// response itself may be cached by the CDN for 10 minutes.
import { getConditionsForPlace, resolvePlace } from '@/lib/conditions';
import { PLACE_KEY } from '@/lib/conditions/waters';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status: number, cache: string) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
const NO_STORE = 'no-store';

export async function GET(request: Request): Promise<Response> {
  const values = new URL(request.url).searchParams.getAll('place');
  const place = values.length === 1 ? values[0] : '';
  if (!place || place.length > 60 || !PLACE_KEY.test(place)) return json({ error: 'place must be one registry place key, for example ?place=wilson-river' }, 400, NO_STORE);
  if (!resolvePlace(place)) return json({ error: 'unknown place' }, 404, 'public, max-age=3600');
  const conditions = await getConditionsForPlace(place);
  if (!conditions) return json({ error: 'unknown place' }, 404, 'public, max-age=3600');
  return json(conditions, 200, conditions.available ? 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200' : 'public, max-age=60, s-maxage=60');
}
