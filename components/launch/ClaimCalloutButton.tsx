'use client';

import {useEffect,useMemo,useState} from 'react';
import {client as authClient} from '@/components/AuthPanel';
import {createLaunchClient,LaunchClientError,type ClaimStatus,type GuideSource} from '@/lib/launch-client';
import {CLAIM_CALLOUT_HELP,CLAIM_CALLOUT_PENDING,claimCalloutHref,claimCalloutView,type ClaimCalloutLabels} from './claim-callout-model';

/** Server-rendered as the claim button (what a signed-out visitor sees), then refined by the viewer's own claim status. */
export function ClaimCalloutView({profilePath,labels,view}:{profilePath:string;labels:ClaimCalloutLabels;view:'claim'|'pending'|'hidden'}) {
  if(view==='hidden')return null;
  const href=claimCalloutHref(profilePath);
  if(view==='pending')return <div className="claim-callout">
    <a className="claim-callout-button" href={href}>{CLAIM_CALLOUT_PENDING}</a>
  </div>;
  return <div className="claim-callout">
    <a className="claim-callout-button" href={href} aria-describedby="claim-callout-help">
      {labels.short===labels.full?labels.full:<>
        <span className="claim-callout-full">{labels.full}</span>
        <span className="claim-callout-short">{labels.short}</span>
      </>}
    </a>
    <p className="claim-callout-help" id="claim-callout-help">{CLAIM_CALLOUT_HELP}</p>
  </div>;
}

export function ClaimCalloutButton({jurisdiction,sourceId,profilePath,labels}:GuideSource&{profilePath:string;labels:ClaimCalloutLabels}) {
  const source=useMemo<GuideSource>(()=>({jurisdiction,sourceId}),[jurisdiction,sourceId]);
  const [available,setAvailable]=useState<boolean|undefined>(undefined);
  const [status,setStatus]=useState<ClaimStatus|undefined>(undefined);
  useEffect(()=>{
    const api=createLaunchClient({enabled:true,getAccessToken:async()=>
      (await authClient?.auth.getSession())?.data.session?.access_token??null});
    let epoch=0;
    const refresh=async()=>{
      const current=++epoch;
      try{
        const [open,auth]=await Promise.all([api.claimAvailability(source),authClient?.auth.getSession()]);
        const own=open&&auth?.data.session?await api.claimStatus(source):undefined;
        if(current===epoch){setAvailable(open);setStatus(own);}
      }catch(error){
        if(current!==epoch)return;
        // Claims switched off: the claim section has nothing to offer either. Any other failure keeps the button.
        if(error instanceof LaunchClientError&&['forbidden','launch_unavailable'].includes(error.code))setAvailable(false);
        setStatus(undefined);
      }
    };
    void refresh();
    let timer:number|undefined;
    // Supabase runs this callback inside its auth lock: read the session again after it returns.
    const subscription=authClient?.auth.onAuthStateChange(()=>{
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>void refresh(),0);
    }).data.subscription;
    return()=>{epoch++;window.clearTimeout(timer);subscription?.unsubscribe();};
  },[source]);
  return <ClaimCalloutView profilePath={profilePath} labels={labels} view={claimCalloutView(available,status)}/>;
}
