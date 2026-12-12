import {validEquipmentTrip,validTripFeatures,type EquipmentTrip,type TripFeatures} from '../../lib/trip-features/model.mjs';
import {REVIEW_DIMENSIONS, isReviewScore, type ReviewDimensions, type RelationshipDisclosure} from './submission-model';
import {TRIP_FIELDS, isStoredWaterwayId, isTripSurveyVersion, validSpeciesList, type TripDraft, type TripSurveyVersion} from './trip-responses';

export type ReviewDraftScope = Readonly<{
  accountId: string;
  jurisdiction: 'OR' | 'WA' | 'US';
  sourceId: string;
  reviewId?: string;
}>;
export type ReviewDraftMode = 'review' | 'revision';

/** Editable values, including incomplete answers which are not yet valid submissions. */
export type SavedReviewDraft = {
  quality: string;
  intensity: string;
  wouldBookAgain: string;
  ratings: ReviewDimensions;
  body: string;
  tripMonth: string;
  tripDraft: TripDraft | null;
  tripVersion?:TripSurveyVersion;
  // Missing uses the published value. Null restores an intentional clear.
  tripFeatures?: TripFeatures | null;
  clearOnboardRestroom?:true;
  tripWaterwayId?:string|null;
  equipmentTrip?:EquipmentTrip|null;
  relationship: RelationshipDisclosure | '';
  firsthand: boolean;
  needsCheck: boolean;
  priorRevisionId?: string | null;
  publicationRequestId?: string;
};

type ReviewGuide = Pick<ReviewDraftScope, 'jurisdiction' | 'sourceId'>;
const starterLifetime = 60 * 60 * 1000;
function starterKey(guide: ReviewGuide) {
  return 'rmg:review-stars:' + guide.jurisdiction + ':' + encodeURIComponent(guide.sourceId);
}

/** A signed-out visitor can carry just the chosen stars through a sign-in in another tab. */
export function readStarterRating(guide: ReviewGuide): string {
  try {
    const key = starterKey(guide);
    const record = JSON.parse(window.localStorage.getItem(key) ?? 'null');
    if (!record) return '';
    const now = Date.now();
    if (typeof record.quality === 'string' && /^[1-5]$/.test(record.quality) &&
        record.expiresAt > now && record.expiresAt <= now + starterLifetime) return record.quality;
    window.localStorage.removeItem(key);
  } catch { /* Storage can be unavailable. */ }
  return '';
}

export function rememberStarterRating(guide: ReviewGuide, quality: string): void {
  if (!/^[1-5]$/.test(quality)) return;
  try {
    window.localStorage.setItem(starterKey(guide), JSON.stringify({quality, expiresAt:Date.now()+starterLifetime}));
  } catch { /* The current page keeps its selection in memory. */ }
}

export function clearStarterRating(guide: ReviewGuide): void {
  try { window.localStorage.removeItem(starterKey(guide)); } catch { /* Storage is optional. */ }
}

const REVISION_ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Includes the bounded gear/port document, the review body, survey and storage envelope.
const MAX_STORED_REVIEW_LENGTH=48_000;
const PREFIX = 'rmg:review-draft:v1:';
export const REVIEW_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;

export function reviewDraftStorageKey(scope: ReviewDraftScope, mode: ReviewDraftMode = 'review'): string | null {
  if (!scope || !identifier(scope.accountId) || !identifier(scope.sourceId) ||
      !['OR', 'WA', 'US'].includes(scope.jurisdiction) || !['review', 'revision'].includes(mode) ||
      (scope.reviewId !== undefined && !identifier(scope.reviewId)) ||
      (mode === 'revision' && !identifier(scope.reviewId))) return null;
  return PREFIX + [scope.accountId, scope.jurisdiction, scope.sourceId, mode, scope.reviewId ?? '']
    .map(encodeURIComponent).join(':');
}

function cleanDraft(value: unknown): SavedReviewDraft | null {
  if (!isRecord(value) || !['', '1', '2', '3', '4', '5'].includes(value.quality as string) ||
      !['', '1', '2', '3', '4', '5'].includes(value.intensity as string) ||
      !['', 'yes', 'no'].includes(value.wouldBookAgain as string) ||
      typeof value.body !== 'string' || Array.from(value.body).length > 3000 ||
      typeof value.tripMonth !== 'string' || value.tripMonth.length > 32 ||
      !['', 'none', 'personal', 'financial', 'other'].includes(value.relationship as string) ||
      typeof value.firsthand !== 'boolean' || typeof value.needsCheck !== 'boolean' ||
      (value.priorRevisionId!=null&&(typeof value.priorRevisionId!=='string'||!REVISION_ID.test(value.priorRevisionId))) ||
      (value.publicationRequestId!==undefined&&(typeof value.publicationRequestId!=='string'||!REVISION_ID.test(value.publicationRequestId))) ||
      (value.tripVersion !== undefined && !isTripSurveyVersion(value.tripVersion)) ||
      // Keep an older catalog ID editable alongside the rest of a draft.
      (value.tripWaterwayId!=null&&!isStoredWaterwayId(value.tripWaterwayId)) ||
      (value.equipmentTrip!=null&&!validEquipmentTrip(value.equipmentTrip)) ||
      (value.tripFeatures!=null && !validTripFeatures(value.tripFeatures,'angler')) ||
      !isRecord(value.ratings)) return null;
  const ratings: ReviewDimensions = {};
  for (const [key, score] of Object.entries(value.ratings)) {
    const dimension = REVIEW_DIMENSIONS.find(field => field.key === key);
    if (!dimension || !isReviewScore(score)) return null;
    ratings[dimension.key] = score;
  }
  let tripDraft: Record<string, string|string[]> | null = null;
  if (value.tripDraft !== null) {
    if (!isRecord(value.tripDraft)) return null;
    tripDraft = {};
    for (const [key, entry] of Object.entries(value.tripDraft)) {
      // Do not encode here: values such as "value:" are legitimate unfinished inputs.
      if (key === 'target_species' && validSpeciesList(entry)) {
        tripDraft[key] = [...entry];
        continue;
      }
      if (!TRIP_FIELDS.some(field => field.key === key) || typeof entry !== 'string' || entry.length > 128) return null;
      tripDraft[key] = entry;
    }
  }
  return {
    quality: value.quality as string, intensity: value.intensity as string,
    wouldBookAgain: value.wouldBookAgain as string, ratings, body: value.body,
    ...(value.tripWaterwayId!==undefined?{tripWaterwayId:value.tripWaterwayId as string|null}:{}),
    ...(value.equipmentTrip!==undefined?{equipmentTrip:value.equipmentTrip as EquipmentTrip|null}:{}),
    ...(value.clearOnboardRestroom===true?{clearOnboardRestroom:true as const}:{}),
    ...(value.tripFeatures!==undefined ? {tripFeatures:value.tripFeatures as TripFeatures|null} : {}),
    tripMonth: value.tripMonth, tripDraft, ...(value.tripVersion ? {tripVersion:value.tripVersion} : {}), relationship: value.relationship as SavedReviewDraft['relationship'],
    firsthand: value.firsthand, needsCheck: value.needsCheck,
    ...(value.priorRevisionId!==undefined?{priorRevisionId:value.priorRevisionId as string|null}:{}),
    ...(typeof value.publicationRequestId==='string'?{publicationRequestId:value.publicationRequestId}:{}),
  };
}

// A local edit may predate newer answers saved from another device.
export function restoreReviewSurvey(saved:SavedReviewDraft, current:SavedReviewDraft):SavedReviewDraft {
  const savedVersion=saved.tripVersion??1;
  const currentVersion=current.tripVersion??1;
  if(currentVersion<=savedVersion||!current.tripDraft||!saved.tripDraft)return saved;
  const tripDraft={...saved.tripDraft};
  for(const field of TRIP_FIELDS){
    const value=current.tripDraft[field.key];
    if(value===undefined)continue;
    if((field.since??1)>savedVersion&&!Object.hasOwn(tripDraft,field.key))tripDraft[field.key]=value;
    if(savedVersion===1&&field.kind==='species'&&Array.isArray(value)&&!Array.isArray(tripDraft[field.key]))tripDraft[field.key]=value;
  }
  if(tripDraft.forward_sonar!=='value:used'){
    for(const field of TRIP_FIELDS)if(field.requiresSonarUse)delete tripDraft[field.key];
  }
  return {...saved,tripDraft,tripVersion:currentVersion};
}

type ReadResult = {status: 'empty' | 'unavailable'; draft?: never} | {status: 'restored'; draft: SavedReviewDraft};

export function readReviewDraft(scope: ReviewDraftScope, mode: ReviewDraftMode = 'review', now = Date.now()): ReadResult {
  const key = reviewDraftStorageKey(scope, mode);
  if (!key) return {status: 'unavailable'};
  try {
    const storage = window.localStorage;
    const raw = storage.getItem(key);
    if (raw === null) return {status: 'empty'};
    let saved: unknown;
    try { saved = raw.length <= MAX_STORED_REVIEW_LENGTH ? JSON.parse(raw) : null; } catch { saved = null; }
    const savedScope = isRecord(saved) && isRecord(saved.scope) ? saved.scope : null;
    const draft = isRecord(saved) ? cleanDraft(saved.draft) : null;
    if (!isRecord(saved) || saved.version !== 1 || saved.mode !== mode || !draft ||
        !savedScope || savedScope.accountId !== scope.accountId || savedScope.jurisdiction !== scope.jurisdiction ||
        savedScope.sourceId !== scope.sourceId || (savedScope.reviewId ?? '') !== (scope.reviewId ?? '') ||
        typeof saved.updatedAt !== 'number' || !Number.isFinite(saved.updatedAt) ||
        saved.updatedAt > now || now - saved.updatedAt >= REVIEW_DRAFT_MAX_AGE_MS) {
      storage.removeItem(key);
      return {status: 'empty'};
    }
    return {status: 'restored', draft};
  } catch { return {status: 'unavailable'}; }
}

export function saveReviewDraft(scope: ReviewDraftScope, mode: ReviewDraftMode, value: SavedReviewDraft, now = Date.now()): boolean {
  const key = reviewDraftStorageKey(scope, mode), draft = cleanDraft(value);
  if (!key || !draft) return false;
  try {
    // Deliberately reconstruct the envelope: no account session, tokens, or extra props are stored.
    window.localStorage.setItem(key, JSON.stringify({
      version: 1, updatedAt: now, mode,
      scope: {accountId: scope.accountId, jurisdiction: scope.jurisdiction, sourceId: scope.sourceId,
        ...(scope.reviewId ? {reviewId: scope.reviewId} : {})},
      draft,
    }));
    return true;
  } catch { return false; }
}

export function clearReviewDraft(scope: ReviewDraftScope, mode: ReviewDraftMode = 'review'): boolean {
  const key = reviewDraftStorageKey(scope, mode);
  if (!key) return false;
  try { window.localStorage.removeItem(key); return true; } catch { return false; }
}

export function clearReviewDraftsForAccount(accountId: string): boolean {
  if (!identifier(accountId)) return false;
  try {
    const storage = window.localStorage, prefix = PREFIX + encodeURIComponent(accountId) + ':';
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    return true;
  } catch { return false; }
}
