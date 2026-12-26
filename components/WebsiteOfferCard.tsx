import WebsiteOfferLink from './WebsiteOfferLink';

/** Patch 71: the website offer as a bordered card, under "Find my listing" and after a claim is sent. */
export default function WebsiteOfferCard({from}:{from:'for-guides'|'claim'}){
  return <aside className="website-offer-card" aria-label="Guide websites">
    <p>No website yet? We’ll build you one.</p>
    <WebsiteOfferLink from={from} className="website-offer-button">See guide websites</WebsiteOfferLink>
  </aside>;
}
