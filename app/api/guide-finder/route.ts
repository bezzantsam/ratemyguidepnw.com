// POST /api/guide-finder
//
// Server only. While GUIDE_FINDER_ENABLED is off this answers 404. Provider
// keys live in Vercel environment variables and are read by the provider on
// the server; nothing in this file or its imports is shipped to the browser.
// The handler lives in lib/ because a Next route file may only export route
// handlers and route config.
import { routePost } from '@/lib/guide-finder/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export function POST(request: Request): Promise<Response> {
  return routePost(request);
}
