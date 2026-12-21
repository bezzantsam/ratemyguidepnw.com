// Patch 35: "From the captain" facts in the main search. Pure: it turns the published checklists (already read through the
// public batch read, lib/guide-amenities/server.mjs) into the CaptainFacts that lib/scoped-search/core.ts matches and ranks with.
// Only what readPublishedAmenities returns reaches here: approved-claim, published rows. Nothing is read from a private table,
// nothing here holds a key, and a record without a published row never gets a fact or a reason.
import type { CaptainFacts, CaptainTerm, ScopedRecord } from './core';
import { normalize, speciesGroup } from './core';
import type { Amenities } from '../guide-amenities/schema.mjs';
import { amenityFactLabel, amenityFacts, amenityNamePhrases, amenityPhraseIndex, amenityQueryTerms, validAmenities } from '../guide-amenities/schema.mjs';

/** One published checklist as the batch read returns it ("OR:OG.0000047", "WA:wa-123", "US:ak-sea-hunter"). */
export interface PublishedChecklist { jurisdiction: 'OR' | 'WA' | 'US'; sourceId: string; amenities: Amenities }

/** The key a record's checklist is published under: Oregon registration, Washington wa-NNN (its /washington/ page), national card id. */
export function captainKeyOf(record: Pick<ScopedRecord, 'id' | 'source' | 'href'>): string {
  if (record.source === 'national') return `US:${record.id}`;
  return `${record.href.startsWith('/washington/') ? 'WA' : 'OR'}:${record.id}`;
}

/**
 * Facts that only rank. A month or a trip length is a "when", and kid- or beginner-friendly is a "who": a listing that has not
 * said is not ruled out by them, it just comes after the ones whose captain did.
 */
const SOFT = (fact: string): boolean => fact.startsWith('month:') || fact.startsWith('trip-length:') || fact === 'kid-friendly' || fact === 'beginner-friendly';
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

interface Entry { checklists: Amenities[]; facts: Set<string>; species: { group: string; fact: string }[] }

/**
 * CaptainFacts over the records search shows. merged: national cards folded into a directory profile (dedupeRecords pairs),
 * so a checklist published on the national card still reaches the one result. Returns undefined when nothing is published.
 */
export function buildCaptainFacts(published: Iterable<PublishedChecklist>, records: readonly ScopedRecord[],
  merged: readonly { directoryId: string; nationalId: string }[] = []): CaptainFacts | undefined {
  const byKey = new Map<string, string>(records.map((record) => [captainKeyOf(record), record.id]));
  // A merged operator can publish a different checklist on each state's card.
  for (const record of records) {
    for (const card of record.stateCards ?? []) byKey.set(captainKeyOf(card), card.id);
  }
  for (const pair of merged) if (!byKey.has(`US:${pair.nationalId}`)) byKey.set(`US:${pair.nationalId}`, pair.directoryId);
  const entries = new Map<string, Entry>();
  const all: Amenities[] = [];
  for (const row of published) {
    if (!validAmenities(row.amenities) || Object.keys(row.amenities).length === 0) continue;
    const id = byKey.get(`${row.jurisdiction}:${row.sourceId}`);
    if (!id) continue; // a checklist for a listing search does not show (an unpublished card): nothing to attach it to
    const entry = entries.get(id) ?? { checklists: [], facts: new Set<string>(), species: [] };
    entry.checklists.push(row.amenities);
    for (const fact of amenityFacts(row.amenities)) entry.facts.add(fact);
    const party = row.amenities.maxParty;
    if (typeof party === 'number') for (let n = 1; n <= party; n += 1) entry.facts.add(`party-of:${n}`);
    for (const label of (row.amenities.species as readonly string[] | undefined) ?? []) {
      const group = speciesGroup(label);
      const fact = `species:${slug(label)}`;
      if (group && !entry.species.some((item) => item.fact === fact)) entry.species.push({ group, fact });
    }
    entries.set(id, entry);
    all.push(row.amenities);
  }
  if (entries.size === 0) return undefined;
  const index = amenityPhraseIndex(amenityNamePhrases(all));
  const vocabulary = new Set<string>();
  for (const phrase of index.words) for (const word of normalize(phrase).split(' ')) if (word) vocabulary.add(word);
  return {
    vocabulary,
    read(q: string): { terms: CaptainTerm[]; rest: string[] } {
      const { terms, rest } = amenityQueryTerms(q, index);
      return {
        terms: terms.map((term) => ({ words: normalize(term.phrase).split(' ').filter(Boolean), facts: term.facts, soft: term.facts.every(SOFT) })),
        rest,
      };
    },
    has: (recordId, fact) => entries.get(recordId)?.facts.has(fact) ?? false,
    species: (recordId) => entries.get(recordId)?.species ?? [],
    reason(recordId, facts) {
      const entry = entries.get(recordId);
      if (!entry) return '';
      const labels: string[] = [];
      for (const fact of facts) {
        for (const checklist of entry.checklists) {
          const label = amenityFactLabel(checklist, fact);
          if (label && !labels.some((seen) => seen.toLowerCase() === label.toLowerCase())) { labels.push(label); break; }
        }
      }
      return labels.join(' · ');
    },
  };
}
