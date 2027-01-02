'use client';

import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import OverallRating from '@/components/launch/OverallRating';
import StarRating from './StarRating';
import {FishingPlacePicker} from './FishingPlacePicker';
import {EquipmentTripPicker} from './EquipmentTripPicker';
import {fishingPlaceById} from '@/lib/trip-features/waters.mjs';
import {RestroomQuestion,TripFeaturesEditor} from './TripFeaturesEditor';
import type {TripFeatures} from '@/lib/trip-features/model.mjs';
import {REVIEW_DIMENSIONS, type ReviewDimension, type ReviewDimensions, type ReviewRatingPatch, type ReviewDraft, type SubmissionReceipt, isSubmissionReceipt, reviewBodyError, validateReviewDraft} from './submission-model';
import {suggestedTripGear} from '../../lib/trip-features/context-options.mjs';
import {projectFishingOptionIds} from '../../lib/captain-fishing/catalog.mjs';
import {TripDetails,TripFields} from './TripDetails';
import {BOAT_AMENITY_FIELDS,FISH_LANDED_FIELD,GUIDE_SMOKED_FIELD,REVIEW_TRIP_RATINGS,TRIP_FIELDS,selectedSpecies,decodeTripResponses,encodeTripResponses,isTripHighlight,type TripDraft} from './trip-responses';
import {clearReviewDraft,clearStarterRating,readReviewDraft, restoreReviewSurvey,reviewDraftStorageKey,saveReviewDraft,type ReviewDraftScope,type SavedReviewDraft} from './review-draft-storage';

type SubmitReview = (draft: ReviewDraft, requestId?: string) => Promise<SubmissionReceipt>;

export function SubmissionStatus({kind, receipt}: {kind: 'review' | 'claim' | 'revision'; receipt: SubmissionReceipt}) {
  if (!isSubmissionReceipt(receipt,kind)) return <p role="status">Submission status is temporarily unavailable.</p>;
  const label = kind === 'review' ? 'Review' : kind === 'revision' ? 'Review edit' : 'Claim request';
  const next = kind === 'revision'
    ? receipt.status === 'approved' ? 'Your changes have been published.'
      : receipt.status === 'pending' ? 'Your changes are pending review. Your current published review is still visible.'
      : 'Your changes were not published.'
    : receipt.status === 'pending'
    ? kind === 'review' ? 'Your review is pending. It is not on the public page.' : 'Your claim request is pending review.'
    : receipt.status === 'published' ? 'Your review has been published.'
    : receipt.status === 'removed' ? 'Your review is no longer published.'
    : receipt.status === 'approved' ? 'Your claim has been approved.'
    : 'It was not approved.';
  return <div role="status"><strong>{label}: {receipt.status}</strong><p>{next}</p>{receipt.message && <p>{receipt.message}</p>}</div>;
}

const waterPauseMessage='Trip location and fishing observation changes are temporarily unavailable. Your answers are still in this form.';
const monthName=new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'UTC'});
const equipmentTripConflict='The listed trip has changed. Check the latest trips or discard this trip link change to publish without updating it.';
const featurePauseMessage='Trip feature changes are temporarily unavailable. Your answers are still in this form.';

function reportedFishing(features?:TripFeatures|null) {
  return {
    ...(features?.methodIds?{methodIds:features.methodIds}:{}),
    ...(features?.gearIds?{gearIds:features.gearIds}:{}),
    ...(features?.fishedMonth?{fishedMonth:features.fishedMonth}:{}),
    ...(features?.boatLengthFt!==undefined?{boatLengthFt:features.boatLengthFt}:{}),
    ...(features?.beginnerFriendly!==undefined?{beginnerFriendly:features.beginnerFriendly}:{}),
    ...(typeof features?.onboardRestroom==='boolean'?{onboardRestroom:features.onboardRestroom}:{}),
    ...(features?.electronicsIds?{electronicsIds:features.electronicsIds}:{}),
  };
}

function bookingWithoutFishing(features?:TripFeatures|null) {
  const {methodIds,gearIds,fishedMonth,boatLengthFt,beginnerFriendly,onboardRestroom,electronicsIds,...booking}=features??{};
  return booking;
}

type ReviewRetryStatus = 'ready' | 'closed' | 'submitted';

function initialReviewForm(initial?: ReviewDraft): SavedReviewDraft {
  const ratings:ReviewDimensions={};
  for(const {key} of REVIEW_DIMENSIONS) {
    const score=initial?.ratings?.[key];
    if(score!=null)ratings[key]=score;
  }
  return {
    quality:initial?String(initial.quality):'', intensity:initial?.intensity==null?'':String(initial.intensity),
    wouldBookAgain:initial?.wouldBookAgain===true?'yes':initial?.wouldBookAgain===false?'no':'',
    ratings, body:initial?.body??'', tripMonth:initial?.tripMonth??'',
    tripDraft:decodeTripResponses(initial?.tripResponses), tripVersion:initial?.tripResponses?.version??1, relationship:initial?.relationship??'',
    firsthand:false, needsCheck:false,
  };
}

export function ReviewSubmission({onSubmit, onCheckBeforeRetry, allowTripResponses=false, allowTripFeatures=false, allowNamedWater=false, allowSmokingQuestion=false, charter=false, writeAvailable=true, initial, mode='review', draftScope, priorRevisionId, onClose, listedTripDetails, instantPublication=false, legacyLivePublication=false}: {
  onSubmit: SubmitReview;
  onCheckBeforeRetry?: (priorRevisionId?: string | null) => Promise<ReviewRetryStatus>;
  allowTripResponses?: boolean;
  allowTripFeatures?: boolean;
  allowNamedWater?:boolean;
  /** Off until the review validator accepts the answer. A saved answer always stays editable. */
  allowSmokingQuestion?:boolean;
  charter?:boolean;
  writeAvailable?: boolean;
  initial?: ReviewDraft;
  mode?: 'review' | 'revision';
  draftScope?: ReviewDraftScope;
  listedTripDetails?: ReactNode;
  priorRevisionId?: string | null;
  onClose?: () => void;
  instantPublication?: boolean;
  legacyLivePublication?: boolean;
}) {
  const prefix = useId();
  const publishesOnSubmit=instantPublication||legacyLivePublication;
  const scopeKey = draftScope ? reviewDraftStorageKey(draftScope,mode) ?? 'invalid-scope' : 'unscoped';
  const [values, setValues] = useState<SavedReviewDraft>(()=>initialReviewForm(initial));
  const {quality,intensity,wouldBookAgain,ratings,body,tripMonth,tripDraft,relationship,needsCheck}=values;
  const [readyScope, setReadyScope] = useState<string|null>(draftScope?null:scopeKey);
  const [draftStatus, setDraftStatus] = useState('');
  const [equipmentOpened,setEquipmentOpened]=useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  const [foundEdit, setFoundEdit] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);
  const submitting = useRef(false);
  const latest = useRef({scopeKey,values,dirty:false,active:!draftScope});
  const ready = readyScope===scopeKey;
  const canEditWater=allowTripResponses&&instantPublication&&allowNamedWater;
  const hasWaterPatch=values.tripWaterwayId!==undefined&&(values.tripWaterwayId!==null||!!initial?.tripWaterwayId);
  const canEditFeatures=allowTripResponses&&instantPublication&&allowTripFeatures;
  const hasFeaturePatch=values.tripFeatures!==undefined&&(values.tripFeatures!==null||!!initial?.tripFeatures);
  const canEditFishing=canEditWater&&canEditFeatures;
  const editedFeatures=values.tripFeatures===undefined?initial?.tripFeatures:values.tripFeatures;
  const features=values.tripFeatures!==undefined&&typeof initial?.tripFeatures?.onboardRestroom==='boolean'&&
    editedFeatures?.onboardRestroom===undefined&&!values.clearOnboardRestroom
    ?{...editedFeatures,onboardRestroom:initial.tripFeatures.onboardRestroom}:editedFeatures;
  const placeId=values.tripWaterwayId===undefined?initial?.tripWaterwayId:values.tripWaterwayId;
  const suggestions=suggestedTripGear({species:selectedSpecies(tripDraft?.target_species),water:placeId,
    method:features?.methodIds?.join(' '),setting:typeof tripDraft?.setting==='string'?tripDraft.setting:undefined,
    boatType:features?.boat?.model,charter});
  const inlineSonar=suggestions.includes('forward-facing-sonar');
  const inlineRestroom=canEditFishing&&suggestions.includes('onboard-restroom');
  const inlineFields=TRIP_FIELDS.filter(field=>inlineSonar&&SONAR_FIELDS.includes(field)||
    field.key==='boat_heat'&&suggestions.includes('heated-boat')||field.key==='boat_cover'&&suggestions.includes('covered-boat'));
  // Sonar is asked once: beside the suggestions when the trip calls for it, otherwise with the boat and electronics.
  const singleSonar=canEditFishing&&!!tripDraft;
  const equipmentFields=[...BOAT_AMENITY_FIELDS,...SONAR_FIELDS].filter(field=>!inlineFields.includes(field));
  const reportedSonar=features?.gearIds?.some(id=>projectFishingOptionIds([id],'gear').includes('forward-facing-sonar'));
  const surveyForPrompts=tripDraft&&(inlineSonar||singleSonar)&&reportedSonar&&!tripDraft.forward_sonar?{...tripDraft,forward_sonar:'value:used'}:tripDraft;
  // A national card (US) links its owner's published trips the same way an Oregon listing does.
  const canLinkEquipmentTrip=canEditFishing&&!!draftScope;
  const savedEquipmentTrip=initial?.equipmentTrip??null;
  const equipmentTrip=values.equipmentTrip===undefined?savedEquipmentTrip:values.equipmentTrip;
  const hasEquipmentTripPatch=equipmentTrip?.offeringId!==savedEquipmentTrip?.offeringId||
    equipmentTrip?.vesselId!==savedEquipmentTrip?.vesselId||equipmentTrip?.publishedVersion!==savedEquipmentTrip?.publishedVersion;
  const hasObservedPatch=hasFeaturePatch&&JSON.stringify(reportedFishing(features))!==JSON.stringify(reportedFishing(initial?.tripFeatures));
  const clearedObservedMonth=Boolean(hasFeaturePatch&&initial?.tripFeatures?.fishedMonth&&!features?.fishedMonth);
  const useLegacyMonth=Boolean(tripMonth&&!features?.fishedMonth&&!clearedObservedMonth);


  useEffect(()=>{
    const saved=draftScope?readReviewDraft(draftScope,mode):{status:'empty' as const};
    const current=initialReviewForm(initial);
    const restored=saved.status==='restored'?restoreReviewSurvey(saved.draft,current):current;
    if (mode==='review' && draftScope) clearStarterRating(draftScope);
    latest.current={scopeKey,values:restored,dirty:false,active:true};
    setValues(restored);
    setReceipt(null);
    setError(restored.needsCheck?'We couldn’t confirm your last submission. Check its status before trying again.':'');
    setRetryMessage('');
    setFoundEdit(false);
    setDraftStatus(saved.status==='restored'?'Draft saved on this device.':saved.status==='unavailable'?'This browser cannot save your draft. Keep this page open to avoid losing it.':'');
    setReadyScope(scopeKey);
    function flush(){
      if(draftScope&&latest.current.active&&latest.current.scopeKey===scopeKey&&latest.current.dirty){
        const saved=saveReviewDraft(draftScope,mode,latest.current.values);
        latest.current.dirty=!saved;
        setDraftStatus(saved?'Draft saved on this device.':'This browser cannot save your draft. Keep this page open to avoid losing it.');
      }
    }
    function background(){if(document.visibilityState==='hidden')flush()}
    window.addEventListener('pagehide',flush);
    document.addEventListener('visibilitychange',background);
    return ()=>{
      window.removeEventListener('pagehide',flush);
      document.removeEventListener('visibilitychange',background);
      // Never save during cleanup: sign-out, discard, or a receipt may have removed it.
      if(latest.current.scopeKey===scopeKey)latest.current.active=false;
    };
  },[scopeKey]);

  function change(patch:Partial<SavedReviewDraft>){
    if(!latest.current.active||latest.current.scopeKey!==scopeKey)return;
    const next={...latest.current.values,...patch};
    latest.current.values=next;
    latest.current.dirty=true;
    setValues(next);
    if(draftScope){
      // Write the event's next value synchronously, before the browser can suspend this page.
      const saved=saveReviewDraft(draftScope,mode,next);
      latest.current.dirty=!saved;
      setDraftStatus(saved?'Draft saved on this device.':'This browser cannot save your draft. Keep this page open to avoid losing it.');
    }
  }

  function updateInput(patch:Partial<SavedReviewDraft>){
    change({...patch,publicationRequestId:undefined});
  }

  function discard(){
    if(submitting.current||(needsCheck&&!foundEdit))return;
    const cleared=!draftScope||clearReviewDraft(draftScope,mode);
    if(foundEdit&&onClose){
      if(cleared){latest.current.active=false;onClose();}
      else setDraftStatus('This browser could not remove the saved draft.');
      return;
    }
    const reset=initialReviewForm(initial);
    latest.current={scopeKey,values:reset,dirty:false,active:true};
    setValues(reset);setError('');setRetryMessage('');
    setDraftStatus(cleared?'Draft discarded.':'Your form was reset, but this browser could not remove the saved draft.');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !ready || !writeAvailable || needsCheck) return;
    if (!tripDraft) {setError('Your saved trip details cannot be edited here. No changes were submitted.');return;}
    const tripAnswers={...tripDraft};
    if(mode==='revision') {
      // An omitted highlight keeps its published value. Clearing a saved answer writes an explicit state.
      for(const key of Object.keys(initial?.tripResponses?.answers??{})) {
        if(isTripHighlight(key)&&!Object.hasOwn(tripAnswers,key))tripAnswers[key]='na';
      }
    }
    if (!allowTripResponses && Object.keys(tripAnswers).length) {setError('Trip details are no longer available. Refresh before submitting.');return;}
    if((hasWaterPatch&&!canEditWater)||(hasObservedPatch&&!canEditFishing)||(hasEquipmentTripPatch&&!canLinkEquipmentTrip)){setError(waterPauseMessage);return;}
    if(values.tripWaterwayId&&!fishingPlaceById(values.tripWaterwayId)){setError('Choose a listed water or fishing area, or clear the unavailable selection.');return;}
    if(hasFeaturePatch&&!canEditFeatures){setError(featurePauseMessage);return;}
    const details=encodeTripResponses(tripAnswers,initial?.tripResponses?.version);
    if(details.error) {setError(details.error);return;}
    const patch:ReviewRatingPatch={};
    for(const {key} of REVIEW_DIMENSIONS) {
      const before=initial?.ratings?.[key]??null;
      const after=ratings[key]??null;
      if(before!==after)patch[key]=after;
    }
    const bookingAnswer=wouldBookAgain===''?null:wouldBookAgain==='yes';
    const bookingPatch=mode==='revision'&&bookingAnswer===initial?.wouldBookAgain?null:bookingAnswer;
    const writeUp=body.trim();
    // Older reviews and saved drafts can still carry an explicit disclosure.
    const recordedRelationship=initial?.relationship && initial.relationship!=='none' ? initial.relationship : relationship || 'none';
    const draft:ReviewDraft = {
      quality:Number(quality), intensity:intensity===''?null:Number(intensity),
      wouldBookAgain:bookingPatch,
      ...(mode==='revision'&&writeUp===(initial?.body??'').trim()?{}:{body:writeUp}),
      firsthand:true, tripMonth:clearedObservedMonth?null:tripMonth||null, relationship:recordedRelationship,
      ...(allowTripResponses&&details.value?{tripResponses:details.value}:{}),
      ...(hasWaterPatch?{tripWaterwayId:values.tripWaterwayId}:{}),
      ...(hasFeaturePatch?{tripFeatures:features}:{}),
      ...(mode==='revision'&&hasFeaturePatch&&values.tripFeatures&&values.clearOnboardRestroom?{clearOnboardRestroom:true}:{}),
      ...(hasEquipmentTripPatch?{equipmentTrip:values.equipmentTrip}:{}),
      ratingVersion:1, ...(Object.keys(patch).length?{ratings:patch}:{}),
    };
    const problem = validateReviewDraft(draft,mode);
    if (problem) {
      setError(problem);
      if(problem===reviewBodyError){
        const field=document.getElementById(`${prefix}-body`);
        const details=field?.closest('details');
        if(details)details.open=true;
        field?.focus();
      }
      return;
    }
    let requestId: string|undefined;
    if(instantPublication){
      try{requestId=latest.current.values.publicationRequestId??crypto.randomUUID();}
      catch{setError('This browser could not start publication. Your draft is still here.');return;}
    }
    submitting.current = true; setBusy(true); setError(''); setRetryMessage('');
    // An interrupted request may have reached the server even if its receipt never arrived.
    if(onCheckBeforeRetry)change({needsCheck:true,priorRevisionId,publicationRequestId:requestId});
    try {
      const result = await onSubmit(draft,requestId);
      if (!isSubmissionReceipt(result,mode) ||
          !(mode==='revision'?['pending','approved']:['pending','published']).includes(result.status)) throw new Error('Invalid receipt');
      latest.current.dirty=false;latest.current.active=false;
      if(draftScope)clearReviewDraft(draftScope,mode);
      setReceipt(result);
    }
    catch (error) {
      if(hasEquipmentTripPatch&&error&&typeof error==='object'&&'code' in error&&error.code==='conflict'){
        change({needsCheck:false,publicationRequestId:undefined});
        setError(equipmentTripConflict);
      }else if(error&&typeof error==='object'&&'code' in error&&
          (error.code==='trip_features_unavailable'||error.code==='trip_discovery_unavailable')){
        const bookingPaused=error.code==='trip_features_unavailable';
        if(bookingPaused||onCheckBeforeRetry)change({needsCheck:false,publicationRequestId:bookingPaused?requestId:undefined});
        setError(bookingPaused?featurePauseMessage:waterPauseMessage);
      } else if (onCheckBeforeRetry) {
        setError('We couldn’t confirm your submission. Your draft is still here. Check before trying again.');
      } else {
        setError('We could not confirm your submission. Check your review status before trying again.');
      }
    }
    finally { submitting.current = false; setBusy(false); }
  }

  async function checkBeforeRetry() {
    if (submitting.current || !onCheckBeforeRetry) return;
    submitting.current = true;
    setChecking(true);
    setError('');
    setRetryMessage('');
    try {
      const status = await onCheckBeforeRetry(latest.current.values.priorRevisionId);
      if (status === 'ready') {
        change({needsCheck:false,priorRevisionId:undefined});
        setRetryMessage(mode==='revision'
          ? publishesOnSubmit?'No new edit was found. You can publish your draft again.':'No new edit was found. You can submit your draft again.'
          : 'You can submit your draft again.');
      } else if (status === 'closed') {
        setRetryMessage('Reviews are still unavailable. Your draft is still here.');
      } else if (status === 'submitted') {
        if(mode==='revision')setFoundEdit(true);
        if(mode==='review'){
          latest.current.dirty=false;latest.current.active=false;
          if(draftScope)clearReviewDraft(draftScope,mode);
        }
        setRetryMessage(mode==='revision'?'An edit was recorded for this review. Check the published review and your submissions before editing again.':'Your submission was found. Check your submissions for its status.');
      }
    } catch {
      setError('We couldn’t check your review. Your draft is still here.');
    } finally {
      submitting.current = false;
      setChecking(false);
    }
  }
  function changeFeatures(value:TripFeatures){
    updateInput({tripFeatures:Object.keys(value).length?value:null,
      clearOnboardRestroom:typeof initial?.tripFeatures?.onboardRestroom==='boolean'&&value.onboardRestroom===undefined&&
        (values.clearOnboardRestroom||typeof features?.onboardRestroom==='boolean')?true:undefined});
  }
  function changeSurvey(next:TripDraft){
    const sonarChanged=next.forward_sonar!==surveyForPrompts?.forward_sonar;
    const patch={...next};
    // A saved gear checkbox already reports that the sonar was used. Record that as an answer only once a follow-up needs it.
    if(!sonarChanged&&!tripDraft?.forward_sonar&&!SONAR_FIELDS.some(field=>field.requiresSonarUse&&next[field.key]))delete patch.forward_sonar;
    if(sonarChanged&&reportedSonar&&next.forward_sonar!=='value:used'&&features){
      const gearIds=features.gearIds?.filter(id=>!projectFishingOptionIds([id],'gear').includes('forward-facing-sonar'));
      const remaining={...features};if(gearIds?.length)remaining.gearIds=gearIds;else delete remaining.gearIds;
      updateInput({tripDraft:patch,tripFeatures:Object.keys(remaining).length?remaining:null});
    }else updateInput({tripDraft:patch});
  }
  const restroomQuestion=<RestroomQuestion role="angler" value={features?.onboardRestroom} onChange={answer=>{
    const next={...features};
    if(answer===undefined)delete next.onboardRestroom;else next.onboardRestroom=answer;
    changeFeatures(next);
  }}/>;
  if(!ready)return <p role="status">Restoring your review draft…</p>;
  if (receipt) return <SubmissionStatus kind={mode} receipt={receipt}/>;
  return <form onSubmit={submit} className="card launch-form">
    <h3>{mode==='revision'?'Edit your review':'Rate your trip'}</h3>
    {mode==='revision'&&<p>{publishesOnSubmit?'Your changes replace the published review after they are saved.':'Your published review stays visible until your changes are published.'}</p>}
    <fieldset aria-label={mode==='revision'?'Review changes':'Your review'} disabled={busy||checking||needsCheck}
      style={{border:0,margin:0,padding:0,minInlineSize:0,display:'grid',gap:12}}>
    <OverallRating alignOnEntry={mode==='review'} name={`${prefix}-quality`} value={quality} onChange={quality=>updateInput({quality})}/>
    {charter&&inlineRestroom&&restroomQuestion}
    <details open={mode==='revision'||undefined}>
      <summary>Add details (optional)</summary>
      <label htmlFor={`${prefix}-again`}>Would you book again? (optional)</label>
      <select id={`${prefix}-again`} value={wouldBookAgain} onChange={event=>updateInput({wouldBookAgain:event.target.value})}>
        <option value="" disabled={mode==='revision'&&initial?.wouldBookAgain!=null}>Not answered</option><option value="yes">Yes</option><option value="no">No</option>
      </select>
      {allowTripResponses&&tripDraft&&(allowSmokingQuestion||!!tripDraft.guide_smoked)&&<TripFields fields={smokingFields} draft={tripDraft} onChange={tripDraft=>updateInput({tripDraft})}/>}
      <details><summary>Guide and catch ratings</summary>
      <ReviewDimensionFields ratings={ratings} onChange={(key,value)=>{
        const next={...latest.current.values.ratings};
        if(value==='')delete next[key];else next[key]=Number(value);
        updateInput({ratings:next});
      }}>
        {allowTripResponses&&tripDraft&&<TripFields fields={REVIEW_TRIP_RATINGS} draft={tripDraft} onChange={tripDraft=>updateInput({tripDraft})}/>}
      </ReviewDimensionFields>
      {allowTripResponses&&tripDraft&&<TripFields fields={catchFields} draft={tripDraft} onChange={tripDraft=>updateInput({tripDraft})}/>}
      </details>
      {canEditFeatures&&<details onToggle={event=>{if(event.currentTarget.open)setEquipmentOpened(true)}}>
        <summary>{canEditFishing?'Boat, electronics and fishing details':'Equipment, ports, prices and catch'}</summary>
        {equipmentOpened&&<><TripFeaturesEditor role="angler" value={features??{}} allowObservedFishing={canEditFishing}
          allowObservedMonth={!useLegacyMonth} inlineRestroom={inlineRestroom} inlineSonar={inlineSonar||singleSonar}
          boatAmenities={singleSonar&&surveyForPrompts&&<TripFields fields={equipmentFields} draft={surveyForPrompts} onChange={changeSurvey}/>}
          onChange={changeFeatures}/>
        {canLinkEquipmentTrip&&draftScope&&<EquipmentTripPicker
          source={{jurisdiction:draftScope.jurisdiction,sourceId:draftScope.sourceId}}
          {...(listedTripDetails?{listedTripDetails}:{})}
          value={equipmentTrip}
          onChange={equipmentTrip=>{updateInput({equipmentTrip});if(error===equipmentTripConflict)setError('');}}/>}
        </>}
      </details>}
      {allowTripResponses && tripDraft && <TripDetails draft={tripDraft} showBoatAmenities={!canEditFishing} onChange={tripDraft=>updateInput({tripDraft})}
        inlineFields={singleSonar?[...inlineFields,...SONAR_FIELDS]:inlineFields} inlineQuestions={(inlineFields.length>0||inlineRestroom&&!charter)&&<fieldset>
          <legend>Suggested trip details</legend>
          {surveyForPrompts&&<TripFields fields={inlineFields} draft={surveyForPrompts} onChange={changeSurvey}/>}
          {inlineRestroom&&!charter&&restroomQuestion}
        </fieldset>}>
        {canEditWater&&<FishingPlacePicker defaultState={draftScope?.jurisdiction==='US'?undefined:draftScope?.jurisdiction} value={(values.tripWaterwayId===undefined?initial?.tripWaterwayId:values.tripWaterwayId)??null}
          onChange={tripWaterwayId=>updateInput({tripWaterwayId})}/>}
        {!canEditFishing&&features?.fishedMonth&&<p>Month fished: {monthName.format(Date.UTC(2000,features.fishedMonth-1))}</p>}
        {((!canEditFishing&&!features?.fishedMonth)||useLegacyMonth)&&<>
          <label htmlFor={`${prefix}-month`}>Trip month (optional)</label>
          <input type="month" id={`${prefix}-month`} value={tripMonth} onChange={event=>updateInput({tripMonth:event.target.value})}/>
        </>}
        <label htmlFor={`${prefix}-intensity`}>Trip intensity (optional)</label>
        <select id={`${prefix}-intensity`} value={intensity} onChange={event=>updateInput({intensity:event.target.value})}><option value="">Not answered</option>{[1,2,3,4,5].map(value=><option key={value} value={value}>{value} / 5</option>)}</select>
      </TripDetails>}
      <label htmlFor={`${prefix}-body`}>Your experience (optional)</label>
      <p id={`${prefix}-body-help`}>{mode==='revision'?'Leave this blank to remove your write-up.':'You can submit your rating without a write-up.'} Up to 3,000 characters.</p>
      <textarea id={`${prefix}-body`} aria-invalid={error===reviewBodyError||undefined}
        aria-describedby={error===reviewBodyError?`${prefix}-body-help ${prefix}-error`:`${prefix}-body-help`}
        value={body} onChange={event=>{if(error===reviewBodyError)setError('');updateInput({body:event.target.value})}} />
    </details>
    <p id={`${prefix}-affirmation`}>By submitting, I confirm I personally took this trip.</p>
    <p>{publishesOnSubmit
      ? 'Your rating and any details you share will be public after submission and can be reported.'
      : 'Submitted reviews are public when published and can be reported.'} Signing in confirms your account, not that a trip occurred.</p>
    </fieldset>
    {draftStatus&&<p role="status" className="muted">{draftStatus}</p>}
    {error && <p id={`${prefix}-error`} role="alert">{error}</p>}
    {(!canLinkEquipmentTrip||error===waterPauseMessage||error===equipmentTripConflict)&&hasEquipmentTripPatch&&<button type="button" disabled={busy||checking} onClick={()=>{
      updateInput({equipmentTrip:undefined});setError(hasWaterPatch||hasObservedPatch?waterPauseMessage:'');
    }}>Discard saved trip link change</button>}
    {(!canEditWater||error===waterPauseMessage)&&hasWaterPatch&&<button type="button" disabled={busy||checking} onClick={()=>{
      updateInput({tripWaterwayId:undefined});setError(hasObservedPatch?waterPauseMessage:'');
    }}>Discard saved trip location change</button>}
    {(!canEditFishing||error===waterPauseMessage)&&hasObservedPatch&&<button type="button" disabled={busy||checking} onClick={()=>{
      const booking=bookingWithoutFishing(features);
      const bookingChanged=JSON.stringify(booking)!==JSON.stringify(bookingWithoutFishing(initial?.tripFeatures));
      const restored={...booking,...reportedFishing(initial?.tripFeatures)};
      updateInput({clearOnboardRestroom:undefined,tripFeatures:bookingChanged?(Object.keys(restored).length?restored:null):undefined});
      setError(hasWaterPatch?waterPauseMessage:'');
    }}>Discard saved fishing observation changes</button>}
    {(!canEditFeatures||error===featurePauseMessage)&&hasFeaturePatch&&<button type="button" disabled={busy||checking} onClick={()=>{
      updateInput({tripFeatures:undefined,clearOnboardRestroom:undefined});setError('');
    }}>Discard saved trip feature changes</button>}
    {retryMessage && <p role="status">{retryMessage}</p>}
    {!writeAvailable && !error && !retryMessage && <p role="status">Review submissions are temporarily unavailable. Your draft remains here while you check again.</p>}
    {onCheckBeforeRetry && (needsCheck || !writeAvailable) && <button type="button" disabled={busy || checking} onClick={()=>void checkBeforeRetry()}>{checking ? 'Checking…' : 'Check before retrying'}</button>}
    <button type="submit" aria-describedby={`${prefix}-affirmation`} disabled={busy || checking || needsCheck || !writeAvailable}>{busy ? 'Submitting…' : mode==='revision' ? (publishesOnSubmit?'Confirm and publish changes':'Confirm and submit changes') : (publishesOnSubmit?'Confirm and publish review':'Confirm and submit review')}</button>
    <button type="button" disabled={busy || checking || (needsCheck&&!foundEdit)} onClick={discard}>Discard draft</button>
  </form>;
}

const catchFields=[FISH_LANDED_FIELD];
const smokingFields=[GUIDE_SMOKED_FIELD];
const SONAR_FIELDS=TRIP_FIELDS.filter(field=>field.key==='forward_sonar'||field.requiresSonarUse);

function ReviewDimensionFields({ratings,onChange,children}:{
  ratings:ReviewDimensions;
  onChange:(key:ReviewDimension,value:string)=>void;
  children?:React.ReactNode;
}) {
  function renderScore({key,label}:typeof REVIEW_DIMENSIONS[number]) {
    return <StarRating key={key} label={label} value={String(ratings[key]??'')} onChange={value=>onChange(key,value)}/>;
  }

  return <fieldset className="review-dimensions">
    <legend>Rate individual aspects (optional)</legend>
    <p>1 is poor and 5 is excellent. Finding fish is your assessment of how well the guide put you on fish.</p>
    <div className="review-dimension-fields">
      {REVIEW_DIMENSIONS.filter(field=>field.key==='safety').map(renderScore)}
      {children}
    </div>
    <details>
      <summary>More ratings (optional)</summary>
      <div className="review-dimension-fields">
        {REVIEW_DIMENSIONS.filter(field=>field.key!=='safety').map(renderScore)}
      </div>
    </details>
  </fieldset>;
}

