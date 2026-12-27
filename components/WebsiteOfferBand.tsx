import WebsiteOfferLink from './WebsiteOfferLink';

/** Patch 71: the homepage band for guides, below Browse by place. */
export default function WebsiteOfferBand(){
  return <aside className="website-offer-band" aria-label="For guides">
    <p>Run a guide business? We’ll build your website.</p>
    <WebsiteOfferLink from="home" className="website-offer-button">See how it works</WebsiteOfferLink>
  </aside>;
}
