'use client';

import {useEffect,useState} from 'react';
import {ADMIN_QUEUES,countText,type AdminCounts,type AdminQueue} from '@/lib/admin-attention';
import {OFFER_PLACEMENTS,parseOfferClicks} from '@/lib/website-plans/clicks.mjs';
import {changeText,parsePulse,shortDate,sparkPoints,visitStats} from '@/lib/admin-pulse.mjs';

type QueueCount={pending:number;new:number};
type Pulse={today:string;since:string|null;queues:Partial<Record<AdminQueue,QueueCount>>;
  reviews:{published:number;week:number;new:number}|null;visits:[string,number,number][];countingSince:string|null};
type OfferClicks=Record<string,{today:number;last7:number;last30:number}>;
type Phase={status:'loading'}|{status:'ready';pulse:Pulse;clicks:OfferClicks|null}|{status:'unavailable';reason:'not_installed'|'error'};
const n=(value:number)=>value.toLocaleString('en-US');

/** "N items waiting" for the bar: the queue tabs' own counts (pending), with the database's count as a fallback. */
export function pendingFor(id:AdminQueue,counts:AdminCounts|null,pulse:Pulse|null):number|null|undefined{
  const own=counts?.[id];
  if(typeof own==='number')return own;
  const db=pulse?.queues[id]?.pending;
  return typeof db==='number'?db:counts?own:undefined;
}

/**
 * Patch 49: the first thing on /admin. "Needs you" tiles (every queue, non-zero highlighted, "N new since your last
 * visit"), the published-review counter (moved here from the old "Needs your attention" summary), and site visits.
 */
export default function AdminPulse({epoch,getAccessToken,counts,enabledQueues,onOpen,refresh=0}:{
  epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>;counts:AdminCounts|null;enabledQueues:readonly AdminQueue[];
  onOpen:(queue:AdminQueue)=>void;refresh?:number;
}){
  const [phase,setPhase]=useState<Phase>({status:'loading'});
  useEffect(()=>{
    let live=true;
    void (async()=>{
      try{
        const token=await getAccessToken(epoch);
        if(!token){if(live)setPhase({status:'unavailable',reason:'error'});return}
        const response=await fetch('/api/admin-pulse',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
          headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({markSeen:refresh===0})});
        const body=await response.json().catch(()=>null) as {pulse?:unknown;websiteClicks?:unknown;error?:unknown}|null;
        const pulse=response.ok?parsePulse(body?.pulse) as Pulse|null:null;
        if(live)setPhase(pulse?{status:'ready',pulse,clicks:parseOfferClicks(body?.websiteClicks) as OfferClicks|null}:{status:'unavailable',reason:body?.error==='not_installed'?'not_installed':'error'});
      }catch{if(live)setPhase({status:'unavailable',reason:'error'})}
    })();
    return()=>{live=false};
  },[epoch,getAccessToken,refresh]);
  const pulse=phase.status==='ready'?phase.pulse:null;
  const clicks=phase.status==='ready'?phase.clicks:null;
  const queues=ADMIN_QUEUES.filter(queue=>enabledQueues.includes(queue.id));
  const pending=queues.map(queue=>pendingFor(queue.id,counts,pulse));
  const waiting=pending.every(value=>typeof value==='number')?(pending as number[]).reduce((a,b)=>a+b,0):null;
  const fresh=pulse?queues.reduce((sum,queue)=>sum+(pulse.queues[queue.id]?.new??0),0):0;
  const stats=pulse?visitStats(pulse.visits,pulse.today):null;
  return <section className="admin-pulse" aria-labelledby="admin-pulse-heading">
    <h2 id="admin-pulse-heading">Pulse</h2>
    <p role="status" className="admin-pulse-summary">{waiting===null?'Counting waiting items…':waiting===0?'Nothing is waiting. Every queue is clear.':
      `${waiting} ${waiting===1?'item is':'items are'} waiting.`}{pulse&&fresh>0?` ${fresh} new since your last visit.`:''}</p>
    <h3 className="admin-pulse-label">Needs you</h3>
    <ul className="admin-pulse-tiles">
      {queues.map((queue,i)=>{
        const value=pending[i],isNew=pulse?.queues[queue.id]?.new??0;
        return <li key={queue.id}><a href={'#'+queue.anchor} className={'admin-pulse-tile'+(typeof value==='number'&&value>0?' has-items':'')}
          onClick={event=>{event.preventDefault();onOpen(queue.id);document.getElementById('admin-queue-panel')?.scrollIntoView?.()}}>
          <span className="admin-pulse-count">{countText(value,queue.cap)}</span>
          <span className="admin-pulse-name">{queue.label}</span>
          {isNew>0&&<span className="admin-pulse-new">{isNew} new since your last visit</span>}
        </a></li>;
      })}
    </ul>
    <div className="admin-pulse-stats">
      <div className="admin-pulse-stat">
        <h3 className="admin-pulse-label">Published reviews</h3>
        {pulse?.reviews?<><p className="admin-pulse-big">{n(pulse.reviews.published)}</p>
          <p className="admin-pulse-sub">+{n(pulse.reviews.week)} this week{pulse.reviews.new>0?` · ${pulse.reviews.new} since your last visit`:''}</p></>
          :<p className="admin-pulse-sub">{phase.status==='loading'?'Loading…':'Unavailable right now.'}</p>}
      </div>
      <div className="admin-pulse-stat admin-pulse-visits">
        <h3 className="admin-pulse-label">Site visits</h3>
        {stats&&pulse?<>
          <dl className="admin-pulse-visit-numbers">
            <div><dt>Today</dt><dd>{n(stats.today)}</dd></div>
            <div><dt>7 days</dt><dd>{n(stats.last7)}</dd></div>
            <div><dt>30 days</dt><dd>{n(stats.last30)}</dd></div>
          </dl>
          <svg className="admin-pulse-spark" width="112" height="28" viewBox="0 0 112 28" role="img"
            aria-label={`Visits per day, last 14 days: ${stats.spark.map(point=>point.visits).join(', ')}`}>
            <polyline points={sparkPoints(stats.spark.map(point=>point.visits))} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
          </svg>
          <p className={'admin-pulse-sub'+(stats.change!==null&&stats.change<0?' is-down':'')}>{changeText(stats.change)}</p>
          {pulse.countingSince&&<p className="admin-pulse-sub muted">Counting since {shortDate(pulse.countingSince)} · bots and admin pages excluded</p>}
        </>:<p className="admin-pulse-sub">{phase.status==='loading'?'Loading…':phase.status==='unavailable'&&phase.reason==='not_installed'
          ?'Visit counting starts once it is switched on (migration 49).':'Unavailable right now.'}</p>}
      </div>
      <div className="admin-pulse-stat">
        <h3 className="admin-pulse-label">Guide website clicks</h3>
        {clicks?<table className="admin-pulse-clicks">
          <thead><tr><th scope="col">Link</th><th scope="col">Today</th><th scope="col">7 days</th><th scope="col">30 days</th></tr></thead>
          <tbody>{OFFER_PLACEMENTS.map(({id,label})=><tr key={id}><th scope="row">{label}</th>
            <td>{n(clicks[id].today)}</td><td>{n(clicks[id].last7)}</td><td>{n(clicks[id].last30)}</td></tr>)}</tbody>
        </table>:<p className="admin-pulse-sub">{phase.status==='loading'?'Loading…':'Unavailable right now.'}</p>}
      </div>
    </div>
  </section>;
}
