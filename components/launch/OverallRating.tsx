'use client';

import {useEffect,useRef} from 'react';
import {Star} from 'lucide-react';
import styles from './OverallRating.module.css';

type OverallRatingProps = {
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  alignOnEntry?: boolean;
};

const ratings = ['1', '2', '3', '4', '5'];

export default function OverallRating({name, value, onChange, disabled, alignOnEntry}: OverallRatingProps) {
  const group=useRef<HTMLFieldSetElement>(null);
  useEffect(()=>{
    // The finder can reach its anchor before review availability and the form have resolved.
    if(!alignOnEntry || window.location.hash!=='#write-review')return;
    const frame=window.requestAnimationFrame(()=>{
      const bounds=group.current?.getBoundingClientRect();
      if(bounds && (bounds.top<0 || bounds.bottom>window.innerHeight)){
        group.current?.closest('#write-review')?.scrollIntoView({block:'start'});
      }
    });
    return ()=>window.cancelAnimationFrame(frame);
  },[alignOnEntry]);
  return (
    <fieldset ref={group} className={styles.group} disabled={disabled}>
      <legend>Overall quality</legend>
      <div className={styles.choices}>
        {ratings.map(rating => (
          <label className={styles.choice} key={rating}>
            <input
              className={styles.radio}
              type="radio"
              name={name}
              value={rating}
              aria-label={rating === '1' ? '1 star' : rating + ' stars'}
              checked={value === rating}
              onChange={() => onChange(rating)}
              required
            />
            <span className={styles.target} data-filled={Number(rating) <= Number(value) || undefined} aria-hidden="true">
              <Star className={styles.star} focusable="false" />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
