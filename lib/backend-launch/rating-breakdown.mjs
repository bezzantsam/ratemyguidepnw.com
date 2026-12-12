export const ratingBreakdownKeys=Object.freeze([
 'quality','intensity','communication','professionalism','safety','equipment','knowledge','effort','value',
 'kindness','organization','fishiness','boat_seating','boat_comfort','forward_sonar_skill','forward_sonar_explanation',
 'teaching_experience','guide_patience','attentiveness','cleanliness','response_slow_catch','respect_for_boundaries','catch_care',
]);

const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

export function parseRatingBreakdown(value){
 if(!isRecord(value)||Object.keys(value).length!==1||!Array.isArray(value.items)||value.items.length>ratingBreakdownKeys.length)return null;
 const byKey=new Map();
 for(const row of value.items){
  if(!isRecord(row)||Object.keys(row).length!==3)return null;
  const {key,average,count}=row;
  if(!ratingBreakdownKeys.includes(key)||byKey.has(key)||
   !Number.isFinite(average)||average<1||average>5||average!==Number(average.toFixed(2))||
   !Number.isSafeInteger(count)||count<1)return null;
  byKey.set(key,{key,average,count});
 }
 return ratingBreakdownKeys.filter(key=>byKey.has(key)).map(key=>byKey.get(key));
}
