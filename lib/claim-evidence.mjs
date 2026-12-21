// Patch 38: what a claim tells the moderator, kept in the existing claim_evidence.public_evidence text so the admin
// card, the claim alert email and old claims keep working. Nothing in it is required (migration 38).
//   first line  "Website: https://…" | "Website: none — wants one built" | "Website: none"   (only when answered)
//   then         the guide's optional note ("Anything else that shows it's you")
import {normalizeWebsite} from './guide-amenities/schema.mjs';

export const CLAIM_EVIDENCE_MAX = 1200;
const WANTS = 'none — wants one built';

/** A typed website as the claim stores it (https:// added to a bare domain), '' for blank, undefined when invalid. */
export function claimWebsite(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  return normalizeWebsite(value);
}

/** website: {kind:'yes', url} | {kind:'none', wantsWebsite} | {kind:'unanswered'}; note: free text. */
export function composeClaimEvidence(website, note = '') {
  const lines = [];
  if (website?.kind === 'yes' && website.url) lines.push(`Website: ${website.url}`);
  else if (website?.kind === 'none') lines.push(`Website: ${website.wantsWebsite ? WANTS : 'none'}`);
  const text = typeof note === 'string' ? note.trim() : '';
  if (text) { if (lines.length) lines.push(''); lines.push(text); }
  return lines.join('\n');
}

/** Room left for the note once the website line is in. */
export function noteRoom(website) {
  const line = Array.from(composeClaimEvidence(website, '')).length;
  return CLAIM_EVIDENCE_MAX - (line ? line + 2 : 0);
}

/** The website answer and note in stored evidence. Evidence from before patch 38 is all note. */
export function parseClaimEvidence(evidence) {
  const text = typeof evidence === 'string' ? evidence : '';
  const match = text.match(/^Website: (https:\/\/\S+|none — wants one built|none)(?:\n\n?|$)/);
  if (!match) return {website: {kind: 'unanswered'}, note: text.trim()};
  const rest = text.slice(match[0].length).trim();
  if (match[1].startsWith('https://')) return {website: {kind: 'yes', url: match[1]}, note: rest};
  return {website: {kind: 'none', wantsWebsite: match[1] === WANTS}, note: rest};
}
