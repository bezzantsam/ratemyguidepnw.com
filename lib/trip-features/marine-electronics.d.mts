export type MarineElectronicsCategoryId =
  | 'forward-facing-sonar' | 'fishfinders' | 'marine-autopilot'
  | 'marine-radar' | 'thermal-camera' | 'gps-anchor';

export type MarineElectronicsProduct = Readonly<{
  id: string;
  categoryId: MarineElectronicsCategoryId;
  brand: string;
  model: string;
  source: string;
  aliases: readonly string[];
  keywords: readonly string[];
}>;

export const marineElectronicsCatalog: readonly MarineElectronicsProduct[];
export function getMarineElectronicsProduct(id: unknown): MarineElectronicsProduct | undefined;
export function matchMarineElectronicsProduct(text: unknown, categoryId?: string): MarineElectronicsProduct | undefined;
export function marineElectronicsSearchTerms(id: unknown): readonly string[];
export function searchMarineElectronics(query?: string, categoryId?: string): MarineElectronicsProduct[];
