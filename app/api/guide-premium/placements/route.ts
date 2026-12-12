import {placementJurisdiction,sponsoredPlacements,sponsoredSearchEnabled} from '@/lib/guide-premium/sponsored-search';

export const dynamic='force-dynamic';
const respond=(ids:string[],status=200)=>Response.json({ids},{status,headers:{'Cache-Control':'no-store'}});

// Oregon registrations, Washington listings and (patch 25c) published national card ids.
export async function GET(request:Request) {
  if(!sponsoredSearchEnabled())return respond([],404);
  const search=new URL(request.url).searchParams;
  const ids=search.getAll('id');
  if(!ids.length || ids.length>100 || [...search.keys()].some(key=>key!=='id') ||
     ids.some(id=>placementJurisdiction(id)===null))return respond([],400);
  const result=await sponsoredPlacements(ids,request.signal);
  return respond(result.ids,result.status);
}
