'use client';

import {useEffect,useState} from 'react';
import type {BookAgainSummary,GuideSource,PublicRatingBreakdownRow} from '@/lib/launch-client';
import styles from './RatingBreakdown.module.css';

const labels={
 quality:'Overall quality', safety:'Safety', kindness:'Kindness', organization:'Organization',
 fishiness:'Finding fish', communication:'Communication', professionalism:'Professionalism',
 equipment:'Equipment', knowledge:'Knowledge', effort:'Effort', value:'Value',
 teaching_experience:'Instruction', guide_patience:'Patience with children', attentiveness:'Attentiveness',
 cleanliness:'Cleanliness', boat_seating:'Boat seating', boat_comfort:'Boat comfort',
 forward_sonar_skill:'Forward-facing sonar use', forward_sonar_explanation:'Explaining the sonar screen',
 response_slow_catch:'Handling slow fishing', respect_for_boundaries:'Respect for conversational boundaries',
 catch_care:'Catch care', intensity:'Trip intensity',
} satisfies Record<PublicRatingBreakdownRow['key'],string>;

const averageFormat=new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:2});
const countFormat=new Intl.NumberFormat('en-US');
type Load=(source:GuideSource,signal:AbortSignal)=>Promise<readonly PublicRatingBreakdownRow[]>;
type Result={status:'loading'|'error'}|{status:'ready';items:readonly PublicRatingBreakdownRow[]};

export default function RatingBreakdown({source,bookAgain,load}:{source:GuideSource;bookAgain?:BookAgainSummary;load:Load}){
 const [attempt,setAttempt]=useState(0);
 const [result,setResult]=useState<Result>({status:'loading'});
 useEffect(()=>{
  if(!attempt)return;
  const controller=new AbortController();
  load(source,controller.signal).then(items=>{
   if(!controller.signal.aborted)setResult({status:'ready',items});
  }).catch(()=>{
   if(!controller.signal.aborted)setResult({status:'error'});
  });
  return ()=>controller.abort();
 },[attempt,load,source]);

 return <details className={styles.breakdown} onToggle={event=>{
  if(event.currentTarget.open&&attempt===0)setAttempt(1);
 }}>
  <summary>Rating breakdown</summary>
  {bookAgain&&<dl aria-label="Booking feedback"><div>
    <dt>Would book again</dt>
    <dd><strong>{bookAgain.percent}%</strong><span>{countFormat.format(bookAgain.responses)} {bookAgain.responses===1?'response':'responses'}</span></dd>
  </div></dl>}
  {result.status==='loading'&&<p role="status">Loading category ratings…</p>}
  {result.status==='error'&&<div role="status">Category ratings are temporarily unavailable.{' '}
   <button type="button" onClick={()=>{setResult({status:'loading'});setAttempt(value=>value+1)}}>Retry</button></div>}
  {result.status==='ready'&&(result.items.length?<dl aria-label="Average rating by category">
   {result.items.map(({key,average,count})=><div key={key}>
    <dt><span>{labels[key]}</span>{key==='intensity'&&<small>Higher means more intense.</small>}</dt>
    <dd><strong>{averageFormat.format(average)} / 5</strong><span>{countFormat.format(count)} {count===1?'rating':'ratings'}</span></dd>
   </div>)}
  </dl>:<p>No category ratings yet.</p>)}
 </details>;
}
