'use client';

import {useId,useRef} from 'react';
import {Star} from 'lucide-react';
import styles from './OverallRating.module.css';

type StarRatingProps={
  label:string;
  /** '1' to '5', 'na', or '' when unanswered. */
  value:string;
  onChange:(value:string)=>void;
  /** Adds one more choice for questions that may not apply to the trip. */
  notApplicableLabel?:string;
};

/** An optional one to five star answer. Each choice reads "4 of 5" so it is never confused with the overall "4 stars". */
export default function StarRating({label,value,onChange,notApplicableLabel}:StarRatingProps) {
  const name=useId();
  const first=useRef<HTMLInputElement>(null);
  return <fieldset className={styles.group}>
    <legend>{label}</legend>
    <div className={styles.choices}>
      {['1','2','3','4','5'].map(score=><label className={styles.choice} key={score}>
        <input ref={score==='1'?first:undefined} className={styles.radio} type="radio" name={name} value={score}
          aria-label={`${score} of 5`} checked={value===score} onChange={()=>onChange(score)}/>
        <span className={styles.target} data-filled={Number(score)<=Number(value)||undefined} aria-hidden="true">
          <Star className={styles.star} focusable="false"/>
        </span>
      </label>)}
      {value&&<button type="button" className={styles.clear} aria-label={`Clear ${label}`} onClick={()=>{
        onChange('');
        // The button goes away with the answer, so keep keyboard users in the same question.
        first.current?.focus();
      }}>Clear</button>}
    </div>
    {notApplicableLabel&&<label className={styles.notApplicable}>
      <input type="radio" name={name} value="na" checked={value==='na'} onChange={()=>onChange('na')}/>
      {notApplicableLabel}
    </label>}
  </fieldset>;
}
