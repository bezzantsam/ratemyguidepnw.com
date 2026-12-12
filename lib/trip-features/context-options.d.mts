export type SuggestedTripGearId = 'forward-facing-sonar' | 'heated-boat' | 'covered-boat' | 'onboard-restroom';
export function suggestedTripGear(context?: {
  species?: readonly string[];
  water?: string | null;
  method?: string | null;
  query?: string | null;
  setting?: string | null;
  boatType?: string | null;
  charter?: boolean;
}): SuggestedTripGearId[];
