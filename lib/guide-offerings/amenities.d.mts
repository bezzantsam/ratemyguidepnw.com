export type TripAmenity = Readonly<{id: string; label: string}>;
export const tripAmenities: readonly TripAmenity[];
export function tripAmenityLabel(id: string): string | null;
export function validTripAmenities(ids: unknown): ids is string[];
export function normalizeTripAmenities(value: unknown): string[] | null;
