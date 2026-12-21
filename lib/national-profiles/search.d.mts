export type NationalSearchRow = Readonly<{
  id: string; name: string; service_name?: string | null; captain?: string; vessel?: string;
  state: string; state_slug: string; region: string; path: string;
}>;
export type NationalSearchEntry = Readonly<{
  id: string; name: string; captain?: string; state: string; stateSlug: string; region: string; path: string;
  nameKey: string; nameWords: readonly string[]; words: readonly string[];
}>;
export type NationalProfileMatch = Readonly<{id: string; name: string; captain?: string; state: string; stateSlug: string; region: string; path: string}>;
export function normalizeProfileSearch(value: unknown): string;
export function buildNationalSearchIndex(rows: readonly NationalSearchRow[]): NationalSearchEntry[];
export function nationalStateSlug(index: readonly NationalSearchEntry[], value: unknown): string | undefined;
export function searchNationalProfiles(index: readonly NationalSearchEntry[], query: string, options?: {stateSlug?: string; limit?: number}): NationalProfileMatch[];
export function publicMatch(row: NationalSearchEntry): NationalProfileMatch;
