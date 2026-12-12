// Patch 37: the "I'm <name> — claim this profile" button under a guide's name. Pure helpers, shared by the server
// gate (ClaimCallout) and the client button, so the wording and the visible states are tested without a browser.
import type {ClaimStatus,GuideJurisdiction} from '@/lib/launch-client';

/** Longest label that stays on one line of a 360px screen at the button's mobile size (≈294px of text, bold 15px). */
export const MOBILE_LABEL_MAX=32;
/** Longest label shown on wider screens before the short label is used everywhere. */
export const WIDE_LABEL_MAX=64;

export type ClaimCalloutLabels=Readonly<{full:string;short:string}>;

const suffixFor=(jurisdiction:GuideJurisdiction)=>jurisdiction==='WA'?'apply to claim':'claim this profile';
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,' ').trim();

/**
 * name: the guide's name as the page shows it. person: false for a business name (a national card with no captain),
 * which never shortens to its first word. short is the label for narrow screens; it equals full when full fits.
 */
export function claimCalloutLabels(jurisdiction:GuideJurisdiction,name:string,person=true):ClaimCalloutLabels {
  const suffix=suffixFor(jurisdiction);
  const label=(who:string)=>`I’m ${who} — ${suffix}`;
  const generic=`This is me — ${suffix}`;
  const clean=normalize(name);
  if(!clean)return {full:generic,short:generic};
  const fullLabel=label(clean);
  const fits=(value:string)=>Array.from(value).length<=MOBILE_LABEL_MAX;
  let short=generic;
  if(fits(fullLabel))short=fullLabel;
  else if(person){
    const first=clean.split(' ')[0];
    if(first&&first!==clean&&fits(label(first)))short=label(first);
  }
  return {full:Array.from(fullLabel).length<=WIDE_LABEL_MAX?fullLabel:short,short};
}

/** A national card names a captain ("Capt. Rich Mitchell") when it has one; otherwise the card name is a business. */
export function nationalClaimName(profile:{name:string;captain?:string}):{name:string;person:boolean} {
  const captain=normalize(profile.captain??'').replace(/^(captain|capt)\.?\s+/i,'');
  if(captain&&captain.split(' ').length>=2&&!/['’]s\b/i.test(captain))return {name:captain,person:true};
  return {name:profile.name,person:false};
}

export type CalloutView='claim'|'pending'|'hidden';
/**
 * available: the public claim_availability answer (undefined while unknown or after a failed read).
 * status: the signed-in viewer's own claim status (undefined when signed out or not read yet).
 * The approved owner, anyone after another person's claim was approved ('unavailable'), and a denied claimant see nothing.
 */
export function claimCalloutView(available:boolean|undefined,status:ClaimStatus|undefined):CalloutView {
  if(available===false)return 'hidden';
  if(status==='pending')return 'pending';
  if(status==='approved'||status==='unavailable'||status==='denied')return 'hidden';
  return 'claim';
}

export const claimCalloutHref=(profilePath:string)=>`${profilePath}?intent=claim#claim-profile`;
export const CLAIM_CALLOUT_HELP='Free. Add your boat, rivers and trips so anglers can find you.';
export const CLAIM_CALLOUT_PENDING='Your claim is pending';
