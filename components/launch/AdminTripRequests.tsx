'use client';

import {useEffect,useState} from 'react';
import {detailLines} from '@/lib/trip-requests/core.mjs';

type Inquiry={id:string|null;createdAt:string|null;status:string|null;guideName:string|null;profilePath:string|null;customerName:string|null;
  customerEmail:string|null;sentAt:string|null;remindedAt:string|null;conversationId:string|null;details:Record<string,unknown>};
type Turn={at:string|null;question:string|null;answer:string|null;mode:string|null;cards:string[]};
type Conversation={id:string|null;updatedAt:string|null;path:string|null;turns:Turn[]};
type Phase={status:'loading'}|{status:'ready';accepting:number;inquiries:Inquiry[];conversations:Conversation[]}|{status:'unavailable';reason:'not_installed'|'error'};

const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles'});
const date=(value:string|null)=>{const time=value?new Date(value):null;return time&&!Number.isNaN(time.getTime())?when.format(time):''};
const label:Record<string,string>={received:'Saved, not emailed yet',sent:'Emailed to guide',held:'Held (test site, no email)',failed:'Email failed',expired:'No reply in 72 hours'};

/** Trip requests and saved assistant conversations, for the admin only (migration 69). Read-only: nothing here contacts anyone. */
export default function AdminTripRequests({epoch,getAccessToken,refresh=0}:{
  epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>;refresh?:number;
}){
  const [phase,setPhase]=useState<Phase>({status:'loading'});
  useEffect(()=>{
    let live=true;
    void (async()=>{
      try{
        const token=await getAccessToken(epoch);
        if(!token){if(live)setPhase({status:'unavailable',reason:'error'});return}
        const response=await fetch('/api/admin-trip-requests',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
          headers:{authorization:'Bearer '+token}});
        const body=await response.json().catch(()=>null) as {accepting?:number;inquiries?:Inquiry[];conversations?:Conversation[];error?:unknown}|null;
        if(!live)return;
        if(response.ok&&Array.isArray(body?.inquiries)&&Array.isArray(body?.conversations))
          setPhase({status:'ready',accepting:body.accepting??0,inquiries:body.inquiries,conversations:body.conversations});
        else setPhase({status:'unavailable',reason:body?.error==='not_installed'?'not_installed':'error'});
      }catch{if(live)setPhase({status:'unavailable',reason:'error'})}
    })();
    return()=>{live=false};
  },[epoch,getAccessToken,refresh]);

  return <section className="admin-dock-talk" aria-labelledby="admin-trip-requests-heading">
    <h2 id="admin-trip-requests-heading">Trip requests <span className="admin-dock-talk-private">admin only</span></h2>
    <p className="admin-pulse-sub" role="status">{phase.status==='loading'?'Loading trip requests…':
      phase.status==='unavailable'?(phase.reason==='not_installed'?'Turns on once migration 69 is applied.':'Trip requests are unavailable right now.'):
      `${phase.accepting} ${phase.accepting===1?'guide accepts':'guides accept'} trip requests · ${phase.inquiries.length} ${phase.inquiries.length===1?'request':'requests'} in the last 180 days · ${phase.conversations.length} saved ${phase.conversations.length===1?'conversation':'conversations'} (kept 30 days).`}</p>
    {phase.status==='ready'&&phase.inquiries.length>0&&<ul aria-label="Trip requests, newest first" style={{listStyle:'none',padding:0,display:'grid',gap:'12px'}}>
      {phase.inquiries.map((item,index)=><li key={item.id??index} className="card" style={{overflowWrap:'anywhere'}}>
        <p style={{margin:0}}><strong>{item.guideName}</strong> · {label[item.status??'']??item.status} · {date(item.createdAt)}
          {item.profilePath&&<> · <a href={item.profilePath} target="_blank" rel="noopener">Profile ›</a></>}</p>
        <p className="muted" style={{margin:'4px 0'}}>From {item.customerName} ({item.customerEmail}){item.remindedAt?` · guide reminded ${date(item.remindedAt)}`:''}</p>
        <ul style={{margin:0,paddingInlineStart:'1.1rem'}}>{detailLines(item.details).map((line:{label:string;value:string})=><li key={line.label}>{line.label}: {line.value}</li>)}</ul>
      </li>)}
    </ul>}
    {phase.status==='ready'&&phase.conversations.length>0&&<details>
      <summary style={{minHeight:'44px',cursor:'pointer',paddingBlock:'10px'}}>Assistant conversations ({phase.conversations.length})</summary>
      <ul style={{listStyle:'none',padding:0,display:'grid',gap:'12px'}}>
        {phase.conversations.map((conversation,index)=><li key={conversation.id??index} className="card" style={{overflowWrap:'anywhere'}}>
          <p className="muted" style={{margin:0}}>{date(conversation.updatedAt)}{conversation.path?` · asked on ${conversation.path}`:''}</p>
          {conversation.turns.map((turn,position)=><div key={position} style={{marginBlockStart:'8px'}}>
            <p style={{margin:0}}><strong>Q:</strong> {turn.question}</p>
            <p style={{margin:0,whiteSpace:'pre-wrap'}}><strong>A{turn.mode==='search'?' (search)':''}:</strong> {turn.answer}</p>
            {turn.cards.length>0&&<p className="muted" style={{margin:0}}>Shown: {turn.cards.join('; ')}</p>}
          </div>)}
        </li>)}
      </ul>
    </details>}
  </section>;
}
