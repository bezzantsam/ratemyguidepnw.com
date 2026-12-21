export type PremiumOwner = {
  active: boolean;
  checkoutAvailable: boolean;
  canManageBilling: boolean;
  bookingUrl: string | null;
};
export function validBookingUrl(value: unknown): value is string;
export function readPremiumOwner(value: unknown): PremiumOwner | null;
export type PremiumLinks = {bookingUrl:string|null;websiteUrl:string|null};
export type OwnerLinks = PremiumOwner & PremiumLinks & {repliesEnabled:boolean;searchEnabled:boolean};
export function readOwnerLinks(value:unknown): OwnerLinks|null;
export function publicLinks(value:unknown): PremiumLinks;
