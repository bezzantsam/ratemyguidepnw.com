'use client';

import {useEffect,useState} from 'react';
import {client as authClient} from '@/components/AuthPanel';
import {claimAlertLabel,parseClaimAlertRow} from '@/lib/claim-alerts/status.mjs';

type Alert=NonNullable<ReturnType<typeof parseClaimAlertRow>>;

// The cards on one page ask together: one request per page load (which also retries due alerts server-side).
let waiting:{ids:Set<string>;result:Promise<Map<string,Alert>|null>}|null=null;
function lookup(claimId:string):Promise<Map<string,Alert>|null>{
  if(waiting){waiting.ids.add(claimId);return waiting.result;}
  const ids=new Set([claimId]);
  const result=new Promise<void>(resolve=>setTimeout(resolve,0)).then(async()=>{
    waiting=null;
    const token=(await authClient?.auth.getSession())?.data.session?.access_token??null;
    if(!token)return null;
    const response=await fetch('/api/private/claim-alerts/status',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify({claims:[...ids].slice(0,100)})});
    if(!response.ok)return null;
    const body=await response.json().catch(()=>null) as {alerts?:unknown}|null;
    if(!Array.isArray(body?.alerts))return null;
    return new Map(body.alerts.map(parseClaimAlertRow).filter((a):a is Alert=>a!==null).map(a=>[a.claim,a]));
  }).catch(()=>null);
  waiting={ids,result};
  return result;
}

/** Patch 40: one line on the admin claim card saying whether Sam's email alert for this claim went out. */
export default function ClaimAlertStatus({claimId}:{claimId:string}){
  const [label,setLabel]=useState<string|null>(null);
  useEffect(()=>{
    let live=true;
    lookup(claimId.toLowerCase()).then(alerts=>{if(live&&alerts)setLabel(claimAlertLabel(alerts.get(claimId.toLowerCase())??null));});
    return()=>{live=false};
  },[claimId]);
  return label?<p className="admin-claim-alert muted">{label}</p>:null;
}
