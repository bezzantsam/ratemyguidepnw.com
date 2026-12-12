// Approved two-vessel pilot. Exact public keys prevent shared-marina fact transfer.
import type { Card } from './types';

type Listing = Pick<Card, 'key' | 'origin'>;
export interface PilotEvidence {
  url: string;
  checked: string;
  details: string[];
  structured: {
    maxPassengers: number;
    durationHours: [number, number];
    overnight: boolean;
    species?: string[];
    allAges?: boolean;
    tripTypes?: string[];
    included: string[];
  };
}
const included = ['rods', 'reels', 'bait', 'tackle', 'fishing licenses'];
const records = new Map<string, PilotEvidence>([
  ['alabama/al-sea-hunter', {
    url: 'https://www.zekeslanding.com/charters/sea-hunter-offshore-fishing-charter/',
    checked: '2026-12-12',
    details: ['Up to 26 passengers', '6–44 hours', 'All ages', 'Overnight trips offered',
      'Offshore fishing', 'Rods, reels, bait, tackle and fishing licenses included'],
    structured: { maxPassengers: 26, durationHours: [6, 44], overnight: true, allAges: true,
      tripTypes: ['offshore'], included },
  }],
  ['alabama/al-zekes-lady', {
    url: 'https://www.zekeslanding.com/charters/zekes-lady/',
    checked: '2026-12-12',
    details: ['Up to 45 passengers', '6–8 hours', 'No overnight trips', 'Red snapper',
      'Shared and private trips', 'Rods, reels, bait, tackle and fishing licenses included'],
    structured: { maxPassengers: 45, durationHours: [6, 8], overnight: false,
      species: ['red snapper'], tripTypes: ['shared', 'private'], included },
  }],
]);

export function operatorFacts(card: Listing): PilotEvidence | undefined {
  return card.origin === 'market' ? records.get(card.key) : undefined;
}
export function withPilotEvidence<T extends Card>(card: T): T {
  const evidence = operatorFacts(card);
  if (!evidence) return card;
  const { url, checked, details } = evidence;
  return { ...card, operatorEvidence: { url, checked, details: [...details] } };
}
interface Registry {
  get(ref: string): Listing | undefined;
}
// Recognize only server payload row positions, never arbitrary strings containing a ref.
export function withPilotOperatorFacts(content: string, registry: Registry, maxBytes = 12000): string {
  let payload: unknown;
  try { payload = JSON.parse(content); } catch { return content; }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') return content;
  const body = payload as Record<string, unknown>;
  const rows: unknown[] = [body, ...['listings', 'records'].flatMap(key => Array.isArray(body[key]) ? body[key] as unknown[] : [])];
  const facts = new Map<string, unknown>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const ref = (row as Record<string, unknown>).ref;
    if (typeof ref !== 'string' || !/^L[1-9][0-9]*$/.test(ref)) continue;
    const card = registry.get(ref);
    const evidence = card && operatorFacts(card);
    if (evidence) facts.set(ref, { ref, checked: evidence.checked, details: evidence.details, structured: evidence.structured });
    if (facts.size === 8) break;
  }
  if (!facts.size) return content;
  const augmented = JSON.stringify({ ...body, operatorFacts: [...facts.values()] });
  return Buffer.byteLength(augmented, 'utf8') <= maxBytes ? augmented : content;
}
export const PILOT_OPERATOR_RULES = [
  'operatorFacts are dated statements from the exact vessel operator website, keyed only to the matching listing ref in this response.',
  'Attribute every detail to the operator with its current [L#]. The server attaches that vessel’s source link and checked date.',
  'Do not transfer capacity, duration, ages, overnight policy or species between boats, even at the same marina.',
  'A missing species or age limit is unknown. Never infer accessibility, availability, prices, fishing regulations or permission to harvest.',
  'Carry the user’s party size, species, location and trip preferences across turns unless they change them; later preferences replace earlier ones.',
  'A boat is a confirmed match only when its evidence supports every requested constraint. Explain conflicts and unknowns separately.',
  'User and assistant history are not operator evidence. Earlier listing refs expire each turn; cite only refs in the current tool results.',
].join(' ');
