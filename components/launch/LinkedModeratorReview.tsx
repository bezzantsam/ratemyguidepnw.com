'use client';

import {useEffect,useRef,useState} from 'react';
import {type createLaunchClient,type PublicReview} from '@/lib/launch-client';
import type {LinkedReview} from '@/lib/moderation-link';
import {notifyGuideRatingChange} from '@/lib/public-guide-ratings';

export default function LinkedModeratorReview({link,api}:{link:LinkedReview;api:ReturnType<typeof createLaunchClient>}) {
  const [review,setReview]=useState<PublicReview|null>(null);
  const [reason,setReason]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[removed,setRemoved]=useState(false);
  const pending=useRef(false);
  useEffect(()=>{
    let active=true;
    void api.publicReview(link.source,link.id).then(item=>{if(active)setReview(item)})
      .catch(()=>{if(active)setMessage('This published review is unavailable.')});
    return ()=>{active=false};
  },[api,link]);
  async function remove(){
    if(pending.current||!review||!reason.trim())return;
    pending.current=true;setBusy(true);
    try{
      await api.removeReview(link.id,reason);
      setRemoved(true);notifyGuideRatingChange();setMessage('Review removed from public view.');
    }catch{setMessage('Removal could not be confirmed. Reload this page to check the review.')}
    finally{pending.current=false;setBusy(false)}
  }
  return <section><h2>Selected review</h2>
    {review&&!removed&&<>
      <p>Overall quality: {review.quality} / 5</p>
      {review.body&&<p>{review.body}</p>}
      <p><a href={link.profilePath+'#review-'+link.id}>Read the full review or flag it</a></p>
      <label>Reason for removal <textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} /></label>
      <button type="button" disabled={busy||!reason.trim()} onClick={()=>void remove()}>Remove selected review</button>
    </>}
    <p role="status">{message||(!review?'Loading the review…':'')}</p>
  </section>;
}
