import {FOUNDING_PREMIUM_OFFER} from '@/lib/guide-premium/founding-offer.mjs';

export default function FoundingCaptainOffer() {
  return <p>Founding captains pay <strong>{FOUNDING_PREMIUM_OFFER.priceLabel}</strong> per verified listing.
    {' '}Your subscription renews automatically unless you cancel in Manage billing before your next renewal.</p>;
}

type FoundingBenefits = {repliesEnabled:boolean; searchEnabled:boolean};

export function FoundingCaptainBenefits({repliesEnabled, searchEnabled}: FoundingBenefits) {
  return <ul className="founding-benefits">
    <li><strong>Send anglers straight to your booking page.</strong> Add a “Book a trip” button and your website link. Anglers go directly to your booking page. Rate Your Guide charges no booking fee or commission.</li>
    {searchEnabled && <li><strong>Get found for the trips you run.</strong> We’ll give your listing priority placement labeled Sponsored when an angler searches for a species or gear that matches your trips. Name searches keep their usual order.</li>}
    {repliesEnabled && <li><strong>Reply publicly as the captain.</strong> Thank an angler or tell your side of a trip. Your reply appears alongside their review.</li>}
  </ul>;
}

export function FoundingCaptainClaimDetails(props:FoundingBenefits) {
  return <details className="founding-claim-details">
    <summary>What does Founding Captain Premium include?</summary>
    <FoundingCaptainOffer/>
    <FoundingCaptainBenefits {...props}/>
    <p>Once we verify your claim, you can subscribe from this profile.</p>
  </details>;
}
