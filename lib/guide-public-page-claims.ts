import published from './guide-public-page-claims.json';
import holdData from './guide-evidence-holds.json';

/**
 * Species, waters, methods and months that a public page advertises for a listing, collected by a
 * research pass and mapped onto the directory's existing vocabulary.
 *
 * These are unverified **claims read from a public page**. They are NOT editorially approved evidence
 * (see approved-guide-attributes.json), NOT a captain's own entry, NOT an angler report, and NOT a
 * licence, identity or endorsement check. Every surface that shows them must say so; use
 * publicPageClaimsLabel and publicPageClaimsNote from directory-query for the wording.
 *
 * The file carries no source address, no evidence text, no confidence score and no contact detail,
 * and this reader rejects a record that has any field other than the ones listed here.
 */
export type PublicPageSourceKind = 'operator_site' | 'third_party_directory';
export type PublicPageSeason = {species: string; months: number[]};
export type PublicPageClaims = {
  sourceKind: PublicPageSourceKind;
  /** Date the page was read. */
  observedOn: string;
  species: string[];
  waters: string[];
  methods: string[];
  seasons?: PublicPageSeason[];
};

const publicFields = new Set(['guide_id', 'expected_name', 'expected_business', 'source_kind', 'observed_on', 'species', 'waters', 'methods', 'seasons']);
const heldGuides = new Set(holdData.held_guides.map(item => item.guide_id));
const norm = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 &&
    !/[\u0000-\u001f\u007f]/.test(value) && !/https?:|www\.|@/i.test(value);
}
function labels(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(label) && new Set(value).size === value.length;
}
function season(value: unknown, species: string[]): value is PublicPageSeason {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).every(key => key === 'species' || key === 'months') && label(row.species) && species.includes(row.species) &&
    Array.isArray(row.months) && row.months.length > 0 && row.months.length <= 12 && new Set(row.months).size === row.months.length &&
    row.months.every(month => Number.isInteger(month) && month >= 1 && month <= 12);
}
function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

const indexed = new WeakMap<unknown[], Map<unknown, unknown[]>>();
function recordsByGuide(input: unknown[]) {
  let index = indexed.get(input);
  if (!index) {
    index = new Map();
    for (const item of input) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const id = (item as Record<string, unknown>).guide_id;
      index.set(id, [...(index.get(id) ?? []), item]);
    }
    indexed.set(input, index);
  }
  return index;
}

/**
 * Claims for the exact listing only: the record must name the same id, name and business as the
 * directory row, so a registry change detaches it instead of moving it to someone else.
 * A guide on the evidence hold list gets none, and a water excluded for a guide is removed.
 */
export function publicPageClaimsFor(guide: {id: string; name: string; business: string | null}, input: unknown = published): PublicPageClaims | undefined {
  if (!Array.isArray(input) || heldGuides.has(guide.id)) return undefined;
  const matches = recordsByGuide(input).get(guide.id) ?? [];
  // Two records for one listing are contradictory provenance: publish neither.
  if (matches.length !== 1) return undefined;
  const row = matches[0] as Record<string, unknown>;
  if (!Object.keys(row).every(key => publicFields.has(key)) ||
      row.expected_name !== guide.name || row.expected_business !== guide.business ||
      (row.source_kind !== 'operator_site' && row.source_kind !== 'third_party_directory') || !date(row.observed_on) ||
      !labels(row.species) || !labels(row.waters) || !labels(row.methods)) return undefined;
  const species = row.species;
  if (row.seasons !== undefined && (!Array.isArray(row.seasons) || !row.seasons.every(item => season(item, species)))) return undefined;
  const excluded = holdData.excluded_waterways.filter(item => item.guide_id === guide.id).map(item => norm(item.value));
  const waters = row.waters.filter(name => !excluded.includes(norm(name)));
  if (!species.length && !waters.length && !row.methods.length) return undefined;
  return {
    sourceKind: row.source_kind, observedOn: row.observed_on, species: [...species], waters, methods: [...row.methods],
    ...(Array.isArray(row.seasons) && row.seasons.length ? {seasons: (row.seasons as PublicPageSeason[]).map(item => ({species: item.species, months: [...item.months].sort((a, b) => a - b)}))} : {}),
  };
}
