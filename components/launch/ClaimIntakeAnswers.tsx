'use client';

import {useEffect,useState} from 'react';
import {client as authClient} from '@/components/AuthPanel';
import {amenitySummary} from '@/lib/guide-amenities/schema.mjs';
import type {OwnerAmenitiesState} from '@/lib/guide-amenities/handler.mjs';
import {AmenitiesError,fetchAdminAmenities} from './guide-amenities-client';

/** Pure view of a claimant's intake answers for the moderator: every answered line, the note, and business details. */
export function ClaimIntakeSummary({state}:{state:OwnerAmenitiesState}) {
  const {groups,note,business}=amenitySummary(state.amenities);
  if(!groups.length&&!note&&!business)return <p className="muted">The claimant did not add any profile details.</p>;
  return <div className="claim-intake-answers">
    {business&&<p><strong>Business</strong> · {[business.name,business.legalName&&`legal: ${business.legalName}`,business.website]
      .filter(Boolean).join(' · ')}</p>}
    {groups.map(group=><p key={group.id}><strong>{group.label}</strong> · {group.items.join(' · ')}</p>)}
    {note&&<p><strong>Note</strong> · “{note}”</p>}
    <p className="muted">Revision {state.revision}{state.updatedAt?` · saved ${state.updatedAt}`:''}
      {state.published?' · published as “From the captain”':' · not public until the claim is approved'}</p>
  </div>;
}

/**
 * Self-contained block for the admin claim card: loads the claimant's intake answers (admin_get, admin-only on the
 * server) so they can be weighed with the claim. Renders nothing when the feature is off.
 */
export default function ClaimIntakeAnswers({claimId}:{claimId:string}) {
  const [state,setState]=useState<OwnerAmenitiesState|null>(null);
  const [problem,setProblem]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setState(null);setProblem('');
    (async()=>{
      const token=(await authClient?.auth.getSession())?.data.session?.access_token??null;
      return fetchAdminAmenities(claimId,token,controller.signal);
    })().then(setState).catch(error=>{
      if(controller.signal.aborted)return;
      const code=(error as AmenitiesError).code;
      setProblem(code==='paused'?'off':code==='not_found'?'none':'error');
    });
    return()=>controller.abort();
  },[claimId]);
  if(problem==='off')return null;
  return <section className="claim-intake-review" aria-label="Claimant’s profile details">
    <h4>Profile details from the claimant</h4>
    {problem==='none'?<p className="muted">No profile details for this claim.</p>
      :problem?<p className="muted">Profile details could not be loaded.</p>
      :state?<ClaimIntakeSummary state={state}/>:<p role="status">Loading profile details…</p>}
  </section>;
}
