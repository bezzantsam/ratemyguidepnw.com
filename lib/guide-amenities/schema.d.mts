export type AmenityChoice = Readonly<{value:string;label:string}>;
export type BoatType = AmenityChoice & Readonly<{aliases:readonly string[]}>;
export type AmenityField =
  | Readonly<{key:string;kind:'boolean';label:string;yes:string;no:string}>
  | Readonly<{key:string;kind:'enum'|'list';label:string;options:readonly AmenityChoice[]}>
  | Readonly<{key:string;kind:'integer';label:string;min:number;max:number}>
  | Readonly<{key:string;kind:'length';label:string}>
  | Readonly<{key:string;kind:'text'|'url';label:string;max:number}>
  | Readonly<{key:string;kind:'waters';label:string;options:readonly AmenityChoice[];max:number}>;
export type AmenitySection = Readonly<{id:string;label:string;fields:readonly AmenityField[]}>;
/** Answered facts only: a missing key means "not answered". */
export type Amenities = Readonly<Record<string, boolean|number|string|readonly string[]>>;
export type AmenityBusiness = {name:string|null;legalName:string|null;website:string|null};
export type AmenitySummary = {groups:{id:string;label:string;items:string[]}[];note:string|null;business:AmenityBusiness|null};
/** What the listing page already shows; the captain's business name / website display only where they differ. */
export type AmenityListing = {name?:string|null;businessName?:string|null;website?:string|null};

export const boatTypes: readonly BoatType[];
export const boatTypeValues: readonly string[];
export const lifeJacketTypes: readonly AmenityChoice[];
export const rodTypes: readonly AmenityChoice[];
export const electronics: readonly AmenityChoice[];
export const languages: readonly AmenityChoice[];
export const fishCare: readonly AmenityChoice[];
export const rodsProvided: readonly AmenityChoice[];
export const licenseSales: readonly AmenityChoice[];
export const waterChoices: readonly AmenityChoice[];
export const maxWaters: number;
export const waterIdPattern: string;
export const speciesChoices: readonly AmenityChoice[];
export const methodChoices: readonly AmenityChoice[];
export const tripStyles: readonly AmenityChoice[];
export const monthChoices: readonly AmenityChoice[];
export const tripLengths: readonly AmenityChoice[];
export const websitePattern: string;
export const maxWebsite: number;
export function validWebsite(value: unknown): boolean;
export function normalizeWebsite(value: unknown): string | undefined;
export function catalogPort(text: string): {state:string;name:string;aliases:string[];source:string} | undefined;
export function canonicalHomePort(text: string): string;
export function waterNames(ids: readonly string[] | undefined): string[];
export function monthRanges(values: readonly string[] | undefined): string;
export function portFact(text: string): string;
export function businessFact(text: string): string;
export type AmenityPhrase = {words:string[];facts:string[]};
export function amenityNamePhrases(rows: readonly unknown[]): AmenityPhrase[];
export const amenitySections: readonly AmenitySection[];
export const amenityFields: readonly AmenityField[];
export const amenityKeys: readonly string[];
export const maxAmenitiesBytes: number;
export function amenityText(value: unknown, max: number): string | undefined;
export function validAmenities(value: unknown): value is Amenities;
export function validAmenitiesInput(value: unknown): value is Amenities;
export function normalizeAmenities(draft: unknown): Amenities | null;
export function isAnswered(amenities: Amenities | null | undefined): boolean;
export function amenitySummary(amenities: unknown, listing?: AmenityListing): AmenitySummary;
export function amenityFacts(amenities: unknown): string[];
export function amenityQueryFacts(query: string, extra?: readonly AmenityPhrase[]): string[][];
export function amenitiesMatch(amenities: unknown, requirementGroups: readonly (readonly string[])[]): boolean;
export type AmenityPhraseIndex = Readonly<{candidates: readonly (readonly [string, string[]])[]; words: ReadonlySet<string>}>;
export function amenityPhraseIndex(extra?: readonly AmenityPhrase[]): AmenityPhraseIndex;
export type AmenityQueryTerm = {phrase: string; facts: string[]};
export function amenityQueryTerms(query: string, index?: AmenityPhraseIndex): {terms: AmenityQueryTerm[]; rest: string[]};
export function amenityFactLabel(amenities: unknown, fact: string): string | undefined;
