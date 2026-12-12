// Patch 37: "I'm <name> — claim this profile", directly under the guide's name. Server gate, then the client button.
//
// Whether a listing has an approved owner is read only from public data:
//   1. the national card's static `claimed` flag;
//   2. rmg_listings_claimed_v1 (migration 39, patch 39): a public yes/no per listing, no claimant identity;
//   3. only when that answer is unknown (migration 39 not installed yet, a failed read): the older signal, a published
//      "From the captain" checklist (rmg_guide_amenities_public_v1, approved claims only).
// In the browser the viewer's own claim status still refines it (pending / owner / others after approval).
import type {GuideSource} from '@/lib/launch-client';
import {guideAmenities} from '@/lib/guide-amenities-server';
import {listingClaimed} from '@/lib/listing-claimed-server';
import {ClaimCalloutButton} from './ClaimCalloutButton';
import {claimCalloutLabels} from './claim-callout-model';

export type ClaimCalloutProps=GuideSource&{profilePath:string;name:string;person?:boolean;claimed?:boolean};

/** True when public data shows an approved owner. If every read fails it counts as unclaimed (the client check still applies). */
export async function listingHasPublicOwner({jurisdiction,sourceId,claimed}:GuideSource&{claimed?:boolean}):Promise<boolean> {
  if(claimed)return true;
  const answer=await listingClaimed.isClaimed(jurisdiction,sourceId).catch(()=>null);
  if(answer!==null)return answer;
  try{return (await guideAmenities.forGuide(jurisdiction,sourceId))!==null;}catch{return false;}
}

export async function ClaimCallout({jurisdiction,sourceId,profilePath,name,person=true,claimed}:ClaimCalloutProps) {
  if(await listingHasPublicOwner({jurisdiction,sourceId,claimed}))return null;
  return <ClaimCalloutButton jurisdiction={jurisdiction} sourceId={sourceId} profilePath={profilePath}
    labels={claimCalloutLabels(jurisdiction,name,person)}/>;
}
