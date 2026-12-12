import {parseOwnerState,parsePublicProfile,type OwnerAmenitiesState} from '@/lib/guide-amenities/handler.mjs';
import type {Amenities} from '@/lib/guide-amenities/schema.mjs';

export type AmenitiesSource = {jurisdiction:'OR'|'WA'|'US';sourceId:string};
export class AmenitiesError extends Error { constructor(readonly code:string){super(code);} }

async function post(body:object,token?:string|null,signal?:AbortSignal):Promise<unknown> {
  const response=await fetch('/api/guide-amenities',{method:'POST',signal,credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
  const result=await response.json().catch(()=>null) as {error?:unknown}|null;
  if(!response.ok)throw new AmenitiesError(typeof result?.error==='string'?result.error:'service_unavailable');
  return result;
}

export function createAmenitiesClient(source:AmenitiesSource,getToken:()=>Promise<string|null>) {
  // One request id per (revision, content): a retried click of the same save is answered, not applied twice.
  let last:{key:string;id:string}|null=null;
  async function token(){const value=await getToken();if(!value)throw new AmenitiesError('sign_in_required');return value;}
  const state=(value:unknown):OwnerAmenitiesState=>{const parsed=parseOwnerState(value);if(!parsed)throw new AmenitiesError('service_unavailable');return parsed;};
  return {
    async load(signal?:AbortSignal){return state(await post({operation:'owner_get',...source},await token(),signal));},
    async save(expectedRevision:number,amenities:Amenities){
      const key=JSON.stringify([expectedRevision,amenities]);
      if(last?.key!==key)last={key,id:crypto.randomUUID()};
      const next=state(await post({operation:'owner_save',...source,requestId:last.id,expectedRevision,amenities},await token()));
      last=null;
      return next;
    },
  };
}

export async function fetchPublicAmenities(source:AmenitiesSource,signal:AbortSignal):Promise<Amenities|null> {
  const parsed=parsePublicProfile(await post({operation:'public_profile',...source},null,signal));
  if(!parsed)throw new AmenitiesError('service_unavailable');
  return parsed.amenities;
}

/** Admin read of one claim's intake answers (rmg_guide_amenities_admin_v1 'get'), for the claim review card. */
export async function fetchAdminAmenities(claimId:string,token:string|null,signal?:AbortSignal):Promise<OwnerAmenitiesState> {
  if(!token)throw new AmenitiesError('sign_in_required');
  const result=await post({operation:'admin_get',claimId},token,signal) as {claimId?:unknown};
  const parsed=parseOwnerState(result);
  if(!parsed||typeof result?.claimId!=='string'||result.claimId.toLowerCase()!==claimId.toLowerCase())throw new AmenitiesError('service_unavailable');
  return parsed;
}
