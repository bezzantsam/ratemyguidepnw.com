export type ClaimWebsiteAnswer = {kind: 'yes'; url: string} | {kind: 'none'; wantsWebsite: boolean} | {kind: 'unanswered'};
export const CLAIM_EVIDENCE_MAX: number;
export function claimWebsite(value: unknown): string | undefined;
export function composeClaimEvidence(website: ClaimWebsiteAnswer, note?: string): string;
export function noteRoom(website: ClaimWebsiteAnswer): number;
export function parseClaimEvidence(evidence: unknown): {website: ClaimWebsiteAnswer; note: string};
