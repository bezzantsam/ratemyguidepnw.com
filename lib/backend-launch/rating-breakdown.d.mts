export const ratingBreakdownKeys:readonly [
 'quality','intensity','communication','professionalism','safety','equipment','knowledge','effort','value',
 'kindness','organization','fishiness','boat_seating','boat_comfort','forward_sonar_skill','forward_sonar_explanation',
 'teaching_experience','guide_patience','attentiveness','cleanliness','response_slow_catch','respect_for_boundaries','catch_care',
];
export type RatingBreakdownRow=Readonly<{key:typeof ratingBreakdownKeys[number];average:number;count:number}>;
export function parseRatingBreakdown(value:unknown):RatingBreakdownRow[]|null;
