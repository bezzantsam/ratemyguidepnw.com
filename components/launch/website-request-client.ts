// Patch 38: the claim form's "Not yet" website offer. Reuses the existing website-request path (/api/website-requests,
// rmg_website_request_v1: same validation, rate limit and admin "Website requests" queue). The request id is the
// claim's own id, so sending again after a failure (or a double submit) never makes a second request.
import {isStateCode} from '@/lib/website-plans/plans.mjs';
import type {GuideSource} from '@/lib/launch-client';

type Token=()=>Promise<string|null>;

async function post(token:string,body:Record<string,unknown>,signal?:AbortSignal){
  return fetch('/api/website-requests',{method:'POST',cache:'no-store',credentials:'omit',signal,
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
}

/** The state a website request is filed under: the listing's own (a national card id starts with its state code). */
export function websiteRequestState(source:GuideSource):string|null {
  if(source.jurisdiction==='OR'||source.jurisdiction==='WA')return source.jurisdiction;
  const code=source.sourceId.slice(0,2).toUpperCase();
  return /^[a-z]{2}-/.test(source.sourceId)&&isStateCode(code)?code:null;
}

export type ClaimWebsiteRequest={claimId:string;source:GuideSource;businessName:string;profilePath:string};
/** The body sent for a claim's website request; null when it cannot pass the website-request validation. */
export function websiteRequestBody({claimId,source,businessName,profilePath}:ClaimWebsiteRequest) {
  const state=websiteRequestState(source);
  const name=businessName.trim();
  if(!state||Array.from(name).length<2||Array.from(name).length>120)return null;
  return {operation:'submit',requestId:claimId,plan:'starter',billing:'monthly',businessName:name,state,
    notes:`Asked for a website while claiming ${profilePath}.`};
}

export async function sendClaimWebsiteRequest(getToken:Token,request:ClaimWebsiteRequest):Promise<'sent'|'failed'> {
  const body=websiteRequestBody(request);
  if(!body)return 'failed';
  try{
    const token=await getToken();
    if(!token)return 'failed';
    const response=await post(token,body);
    return response.ok?'sent':'failed';
  }catch{return 'failed';}
}
