import type {ReactNode} from "react";
import type {TripFeatures} from '../../lib/trip-features/model.mjs';
import {TripFeaturesSummary} from './TripFeaturesEditor';
import {CatchPhoto} from './CatchPhoto';
import {GuideReviewReply} from './GuideReviewReply';
import {ReviewShare} from './ReviewShare';
import {ReportReview} from './ReportReview';
import {REVIEW_DIMENSIONS,type ReviewDimensions} from './submission-model';
import type {TripResponseDescription} from './trip-responses';
import type {BookAgainSummary,ReportReason} from '@/lib/launch-client';
import {representativeQuotes} from '../../lib/review-search/quotes';
import ReviewQuotes from '../ReviewQuotes';
type ReportAction=(id:string,reason:ReportReason)=>Promise<{id:string;status:'submitted';existing:boolean}>;

/** Display data is supplied by the published-only backend adapter. */
export type PublishedReview = Readonly<{
  id: string;
  catchPhotoId?: string;
  guideKey: string;
  status: 'published';
  rating: number;
  wouldBookAgain?: boolean;
  ratings?: ReviewDimensions;
  tripHighlights?: readonly TripResponseDescription[];
  body: string;
  publishedAt: string;
  tripMonth?: string | null;
  tripDetails?: readonly string[] | null;
  tripFeatures?: TripFeatures;
  tripPlace?:{name:string;state:string;kind:'water'|'area'};
  /** Patch 54: a disclosed relationship to the guide; absent when none. */
  relationship?: string;
}>;
export type PublishedReviewPage = Readonly<{
  guideKey: string;
  total: number;
  catchPhotosEnabled?: boolean;
  average: number | null;
  bookAgain?: BookAgainSummary;
  reviews: readonly PublishedReview[];
}>;

/** Refuse mismatched identities and malformed summaries rather than showing a wrong rating. */
export function validReviewPage(requestedGuide: string, page: PublishedReviewPage): boolean {
  if (!requestedGuide || !page || page.guideKey !== requestedGuide || !Number.isSafeInteger(page.total) || page.total < 0 || !Array.isArray(page.reviews) || page.reviews.length > page.total) return false;
  if (page.total === 0 ? page.average !== null : typeof page.average !== 'number' || !Number.isFinite(page.average) || page.average < 1 || page.average > 5) return false;
  const ids = new Set<string>();
  return page.reviews.every(review=>{
    if (!review || typeof review.id !== 'string' || !review.id || ids.has(review.id) || review.guideKey !== requestedGuide || review.status !== 'published' ||
        !Number.isInteger(review.rating) || review.rating < 1 || review.rating > 5 || typeof review.body !== 'string' || typeof review.publishedAt !== 'string' || !review.publishedAt || (review.tripMonth!==undefined&&review.tripMonth!==null&&!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(review.tripMonth)) || (review.tripDetails!==undefined&&review.tripDetails!==null&&(!Array.isArray(review.tripDetails)||!review.tripDetails.every((item:unknown)=>typeof item==='string')))) return false;
    ids.add(review.id);
    return true;
  });
}

export type ReviewLoadState = Readonly<{status:'loading'}> | Readonly<{status:'error'}> | Readonly<{status:'ready'; page:PublishedReviewPage}>;

export function ReviewCard({review,helpful,allReviewsCount,profilePath,guideName,onReport,allowSignIn=true}: {review:PublishedReview;helpful?:ReactNode;allReviewsCount?:number;profilePath?:string;guideName?:string;onReport?:ReportAction;allowSignIn?:boolean}) {
  const surveyRatings=review.tripHighlights?.filter(item=>item.key!=='fish_landed')??[];
  const catchCount=review.tripHighlights?.find(item=>item.key==='fish_landed');
  const scores=REVIEW_DIMENSIONS.flatMap(({key,label})=>{
    const rating=review.ratings?.[key];
    return rating===undefined?[]:[{key,label,answer:`${rating} / 5`}];
  });
  const ratings=[...scores.filter(item=>item.key==='safety'),...surveyRatings,...scores.filter(item=>item.key!=='safety')];
  return <article className="card surface-glow-subtle" id={`review-${review.id}`}>
    <p><strong>Overall quality: {review.rating} / 5</strong></p>
    {allReviewsCount!==undefined&&allReviewsCount>1&&<p><a className="guide-retry" href="#reviews">See all {allReviewsCount} reviews</a></p>}
    {typeof review.wouldBookAgain==='boolean'&&<p>Would book again: <strong>{review.wouldBookAgain?'Yes':'No'}</strong></p>}
    {ratings.length>0&&<dl className="published-review-dimensions" aria-label="Individual ratings">
      {ratings.map(({key,label,answer})=><div key={key}><dt>{label}</dt><dd>{answer}</dd></div>)}
    </dl>}
    {catchCount&&<p>{catchCount.label}, including releases: <strong>{catchCount.answer}</strong></p>}
    {review.body.trim() ? <p>{review.body}</p> : <p className="muted">No written comment.</p>}
    {review.catchPhotoId&&<CatchPhoto key={review.catchPhotoId} guideKey={review.guideKey} reviewId={review.id} photoId={review.catchPhotoId}/>}
    {review.tripMonth&&!review.tripFeatures?.fishedMonth&&<p>Trip month reported by the angler: {review.tripMonth}</p>}
    {review.tripDetails===null&&<p>Trip details are temporarily unavailable.</p>}
    {(!!review.tripDetails?.length||!!review.tripFeatures||!!review.tripPlace)&&<details>
      <summary>Trip details reported by the angler</summary>
      {review.tripPlace&&<p>{review.tripPlace.kind==='area'?'Fishing area':'Water fished'}: {review.tripPlace.name}, {review.tripPlace.state}</p>}
      {!!review.tripDetails?.length&&<ul>{review.tripDetails.map((item,index)=><li key={index}>{item}</li>)}</ul>}
      {review.tripFeatures&&<TripFeaturesSummary role="angler" value={review.tripFeatures}/>}
    </details>}
    {helpful}
    {profilePath&&guideName&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(review.id)&&<ReviewShare profilePath={profilePath} reviewId={review.id} guideName={guideName}/>}
    <GuideReviewReply reviewId={review.id}/>
    <ReportReview onReport={onReport?(reason=>onReport(review.id,reason)):undefined} allowSignIn={allowSignIn}/>
  </article>;
}

export function PublishedReviews({guideKey, state,linkedReview,helpfulButton,profilePath,guideName,onReport,allowSignIn=true,compactProfile=false,inviteFirst=false}: {guideKey:string; state:ReviewLoadState;helpfulButton?:(id:string)=>ReactNode;linkedReview?:PublishedReview;profilePath?:string;guideName?:string;onReport?:ReportAction;allowSignIn?:boolean;compactProfile?:boolean;inviteFirst?:boolean}) {
  const page = state.status==='ready' && validReviewPage(guideKey,state.page) ? state.page : null;
  const linked = linkedReview?.guideKey===guideKey ? linkedReview : undefined;
  if (!page && !linked) {
    if (compactProfile) return null;
    return <p role="status">{state.status==='loading'?'Loading reviews…':'Reviews are temporarily unavailable.'}</p>;
  }
  if (page && !page.total && !linked) {
    if (compactProfile) return inviteFirst ? <p>Fished with this guide? Be the first to share your experience.</p> : null;
    return <p>No published reviews yet.</p>;
  }
  const rows = page?.reviews ?? [];
  // Preserve list order. A shared review can also be older than the first page.
  const cards = linked && !rows.some(row=>row.id===linked.id) ? [linked,...rows] : rows;
  return <section aria-labelledby="published-reviews-heading">
    <h2 id="published-reviews-heading">Angler reviews{page && page.total>0 ? ` (${page.total})` : ''}</h2>
    {!compactProfile && page && page.total>0 && <p><strong>{page.average?.toFixed(1)} / 5</strong> · {page.total} {page.total === 1 ? 'published review' : 'published reviews'}</p>}
    {page && <AnglersSay page={page} profilePath={profilePath} guideName={guideName}/>}
    {cards.map(row=>{
      const isLinked = row.id===linked?.id;
      return <ReviewCard key={row.id} helpful={helpfulButton?.(row.id)} review={isLinked ? linked : row} allReviewsCount={isLinked && cards.length===page?.total ? cards.length : undefined}
        profilePath={profilePath} guideName={guideName} onReport={onReport} allowSignIn={allowSignIn}/>;
    })}
  </section>;
}

/**
 * Patch 54: "What anglers say": 2-3 passages from this profile's published reviews, chosen by a fixed rule
 * (lib/review-search/quotes.ts representativeQuotes: grouped by star rating, newest of each group, no disclosed relationship),
 * shown only with at least 3 published reviews. No model, no summary: each passage is the opening of one review, in quotation
 * marks, linked to that review below.
 */
export function AnglersSay({page,profilePath,guideName}:{page:PublishedReviewPage;profilePath?:string;guideName?:string}) {
  const picked = representativeQuotes(page.reviews.map(review=>({id:review.id,body:review.body,rating:review.rating,publishedAt:review.publishedAt,...(review.relationship?{relationship:review.relationship}:{})})),page.total);
  if (picked.length===0) return null;
  const quotes = picked.map(quote=>({reviewId:quote.id,guideName:guideName??'',profileHref:profilePath??'',reviewHref:`#review-${quote.id.toLowerCase()}`,rating:quote.rating,text:quote.text,...(quote.truncated?{truncated:true as const}:{}),matched:[]}));
  return <section className="anglers-say" aria-labelledby="anglers-say-heading" data-anglers-say="">
    <h3 id="anglers-say-heading">What anglers say</h3>
    <ReviewQuotes quotes={quotes} showGuide={false} label="What anglers say"/>
  </section>;
}
