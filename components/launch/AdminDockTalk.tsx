'use client';

import {useEffect,useState} from 'react';
import styles from '../DockReviews.module.css';

type Review={id:string;status:'pending'|'published'|'rejected'|'other';quality:number;body:string|null;createdAt:string;
  publishedAt:string|null;guideName:string;outfit:string|null;jurisdiction:'OR'|'WA'|'US'|null;profilePath:string|null;
  authorEmail:string|null;authorReviews:number|null;authorSameGuide:number|null;flagged:boolean};
type Phase={status:'loading'}|{status:'ready';reviews:Review[]}|{status:'unavailable';reason:'not_installed'|'error'};

const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles'});
const place={OR:'Oregon',WA:'Washington',US:'National'} as const;
const badge={pending:'Pending',rejected:'Rejected',other:'Other status'} as const;

/** Patch 67: Dock Talk for the admin only. Every review (pending, published, rejected), newest first. */
export default function AdminDockTalk({epoch,getAccessToken,refresh=0}:{
  epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>;refresh?:number;
}){
  const [phase,setPhase]=useState<Phase>({status:'loading'});
  useEffect(()=>{
    let live=true;
    void (async()=>{
      try{
        const token=await getAccessToken(epoch);
        if(!token){if(live)setPhase({status:'unavailable',reason:'error'});return}
        const response=await fetch('/api/admin-reviews',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
          headers:{authorization:'Bearer '+token}});
        const body=await response.json().catch(()=>null) as {reviews?:Review[];error?:unknown}|null;
        if(!live)return;
        if(response.ok&&Array.isArray(body?.reviews))setPhase({status:'ready',reviews:body.reviews});
        else setPhase({status:'unavailable',reason:body?.error==='not_installed'?'not_installed':'error'});
      }catch{if(live)setPhase({status:'unavailable',reason:'error'})}
    })();
    return()=>{live=false};
  },[epoch,getAccessToken,refresh]);

  const reviews=phase.status==='ready'?phase.reviews:[];
  const pending=reviews.filter(r=>r.status==='pending').length;
  const flaggedAccounts=new Set(reviews.filter(r=>r.flagged).map(r=>r.authorEmail??r.id)).size;
  return <section className="admin-dock-talk" aria-labelledby="admin-dock-talk-heading">
    <h2 id="admin-dock-talk-heading">Dock Talk <span className="admin-dock-talk-private">admin only</span></h2>
    <p className="admin-pulse-sub" role="status">{phase.status==='loading'?'Loading reviews…':
      phase.status==='unavailable'?(phase.reason==='not_installed'?'Turns on once migration 67 is applied.':'Reviews are unavailable right now.'):
      reviews.length===0?'No reviews yet.':
      `${reviews.length} most recent ${reviews.length===1?'review':'reviews'}, newest first${pending?` · ${pending} pending`:''}${flaggedAccounts?` · ${flaggedAccounts} flagged ${flaggedAccounts===1?'account':'accounts'} (more than 2 reviews)`:''}.`}</p>
    {reviews.length>0&&<ul className={styles.full} aria-label="All recent reviews">
      {reviews.map(review=><li key={review.id}>
        <div className={`${styles.review} surface-glow-subtle`}>
          <span className={styles.summary}>
            <span className={styles.stars} role="img" aria-label={review.quality+' out of 5 stars'}>
              <span aria-hidden="true">{'★'.repeat(review.quality)}<span className={styles.unfilled}>{'☆'.repeat(5-review.quality)}</span></span>
            </span>
            <strong>{review.guideName}</strong>
            {review.status!=='published'&&<span className={'admin-dock-talk-badge is-'+review.status}>{badge[review.status]}</span>}
            {review.profilePath&&<a className={styles.view} href={review.profilePath} target="_blank" rel="noopener">Profile ›</a>}
          </span>
          <span className={styles.context}>
            {[review.outfit&&review.outfit!==review.guideName?review.outfit:null,review.jurisdiction?place[review.jurisdiction]:null].filter(Boolean).join(' · ')}
            {review.outfit||review.jurisdiction?' · ':''}<time dateTime={review.createdAt}>{when.format(new Date(review.createdAt))}</time>
          </span>
          <span className={'admin-dock-talk-author'+(review.flagged?' is-flagged':'')}>
            {review.flagged&&<span className="admin-dock-talk-badge is-rejected">Flagged</span>}
            {review.authorEmail??'No email on file'}
            {review.authorReviews!==null&&<> · {review.authorReviews} {review.authorReviews===1?'review':'reviews'} total</>}
            {review.authorSameGuide!==null&&review.authorSameGuide>1&&<> · {review.authorSameGuide} for this guide</>}
          </span>
          {review.body&&<q className={styles.body}>{review.body}</q>}
        </div>
      </li>)}
    </ul>}
  </section>;
}
