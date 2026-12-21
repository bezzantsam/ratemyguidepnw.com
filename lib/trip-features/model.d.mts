export type TripFeatureRole = 'angler' | 'guide';
export type EquipmentTrip = Readonly<{offeringId:string;vesselId:string;publishedVersion:number}>;
export type Equipment = Readonly<{brand:string;model?:string}>;
/** USPS state and DC codes. An OR/WA trip (and every angler review) names only 'OR' or 'WA'; a national ('US') trip any of them. */
export type PortState = 'AL'|'AK'|'AZ'|'AR'|'CA'|'CO'|'CT'|'DE'|'DC'|'FL'|'GA'|'HI'|'ID'|'IL'|'IN'|'IA'|'KS'|'KY'|'LA'|'ME'|'MD'|'MA'|'MI'|'MN'|'MS'|'MO'|'MT'|'NE'|'NV'|'NH'|'NJ'|'NM'|'NY'|'NC'|'ND'|'OH'|'OK'|'OR'|'PA'|'RI'|'SC'|'SD'|'TN'|'TX'|'UT'|'VT'|'VA'|'WA'|'WV'|'WI'|'WY';
export type TripJurisdiction = 'OR'|'WA'|'US';
export type DeparturePort = Readonly<{state:PortState;name:string}>;
export type PriceBasis = 'per_person' | 'per_boat';
export type FeeBasis = PriceBasis | 'per_fish' | 'per_pound';
export type Money<Basis extends FeeBasis = FeeBasis> = Readonly<{cents:number;basis:Basis}>;
export type ServiceStatus = 'included' | 'extra' | 'unavailable' | 'unsure';
export type FishService = Readonly<{status:ServiceStatus;fee?:Money}>;
export type LimitAnswer = 'yes' | 'no' | 'unsure' | 'not_applicable';
export type TripFeatures = Readonly<{
  boat?:Equipment;
  boatLengthFt?:number;
  beginnerFriendly?:boolean;
  onboardRestroom?:boolean;
  /** An empty array is a clear marker only on guide draft writes. */
  electronicsIds?:readonly string[];
  rods?:readonly Equipment[];
  reels?:readonly Equipment[];
  ports?:readonly DeparturePort[];
  filleting?:FishService;
  bagging?:FishService;
  price?:Money<PriceBasis>;
  limitReached?:LimitAnswer;
  /** Angler-reported options keyed to the public search taxonomy. */
  methodIds?:readonly string[];
  gearIds?:readonly string[];
  fishedMonth?:number;
  /** An empty array is a clear marker only on guide draft writes. */
  unavailableGearIds?:readonly string[];
}>;
export type GuideTripFeaturesDraft = Omit<TripFeatures,'beginnerFriendly'|'onboardRestroom'> & Readonly<{
  /** An explicit Skip clears the previously saved answer on owner_save. */
  beginnerFriendly?:boolean|null;
  onboardRestroom?:boolean|null;
}>;
export const maxTripElectronics:number;
export function validBoatLengthFt(value:unknown):value is number;
export function validTripFeatureName(value:unknown):value is string;
export function validEquipmentTrip(value:unknown):value is EquipmentTrip;
export const usPortStates:readonly PortState[];
export function tripPortStates(tripJurisdiction?:TripJurisdiction):readonly PortState[];
export function validTripFeatures(value:unknown,role:TripFeatureRole,selectedGearIds?:readonly string[],tripJurisdiction?:TripJurisdiction):value is TripFeatures;
export function validGuideTripFeaturesDraft(value:unknown,selectedGearIds?:readonly string[],tripJurisdiction?:TripJurisdiction):value is GuideTripFeaturesDraft;
