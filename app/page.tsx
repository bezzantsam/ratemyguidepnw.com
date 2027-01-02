import {isProductionBuild, publicPageMetadata} from '@/lib/canonical-share';
import {premiumProfileControls} from '@/lib/guide-premium/profile-controls';
import GuideFinder from '@/components/GuideFinder';
import HomeWaters from '@/components/HomeWaters';
import WebsiteOfferBand from '@/components/WebsiteOfferBand';
import {homeConciergeAvailable} from '@/lib/guide-finder/config';
import styles from './home.module.css';

const homeMetadata = publicPageMetadata(
  '/', 'Rate Your Guide | Fishing guides and charters',
  'Search fishing guide listings and charter profiles across the US by species and place, and read angler reviews.',
);

// Decided when the page is built, so the page stays static and is served from the cache: only a production build carries the
// Search Console tag. Reading the request here would make every visit render on the server. Another host serving a production
// build shows the same public tag, and the middleware still marks that host noindex on every request.
export function generateMetadata() {
  const token = process.env.RMG_GOOGLE_SITE_VERIFICATION?.trim();
  if (!token || !isProductionBuild()) return homeMetadata;
  return {...homeMetadata, verification: {google: token}};
}

// Patch 21: rating comes first in the headline. Patch 46: the box is a plain search: one GET form to /search?q= (the national results page, which reads
// the words as species, place and name; an empty box lands on /search itself). Each result links to the profile and to its rating form.
// Patch 52: this box is the one way into rating (the separate "Write a Review" page is gone). The trust line sits right under the box. No script, no handler.
export default function Home() {
  const {searchEnabled: sponsoredSearchEnabled} = premiumProfileControls(true);
  return (
    <main className={`home-search ${styles.main}`}>
      <div className={`hero ${styles.hero}`}>
        {/* The owner's own photograph (Yaquina Bay Bridge, Newport): the hero is the first thing on the page, so it is not lazy. Patch 18: phones (<= 700 px) take only the 400x500 crop; wider screens choose 800 or 1600 px wide by the width the hero is shown at.
            Explicit width and height reserve the space; the overlay in theme.css keeps the text above 4.5:1. */}
        <picture>
          <source media="(max-width: 700px)" srcSet="/locations/yaquina-bridge-400x500.webp" width={400} height={500} />
          <img className="hero-photo" src="/locations/yaquina-bridge-800x450.webp" srcSet="/locations/yaquina-bridge-800x450.webp 800w, /locations/yaquina-bridge-1600x900.webp 1600w" sizes="(min-width: 1136px) 1080px, 100vw" width={1600} height={900} alt="Sunset under the Yaquina Bay Bridge, seen from the back of a fishing boat in Newport, Oregon" fetchPriority="high" decoding="async" />
        </picture>
        {homeConciergeAvailable(process.env) ? (
          <div className={styles.concierge}>
            <h1>Find your next fishing guide.</h1>
            <GuideFinder headingLevel="none" />
            <nav className={styles.conciergeLinks} aria-label="Other ways to find a fishing guide">
              <a href="/search">Search listings</a>
              <a href="/states">Browse by state</a>
            </nav>
          </div>
        ) : (
          <>
            <h1>Rate your fishing guide.</h1>
            <p className={styles.sub}>Your rating helps other anglers pick a guide.</p>
            <form className={styles.search} method="get" action="/search" role="search" aria-label="Search fishing guides">
              <label htmlFor="home-q" className={styles.hidden}>Guide name, river, town or fish</label>
              <input id="home-q" type="search" name="q" placeholder="Guide name, river, town or fish" maxLength={80} autoComplete="off" enterKeyHint="search" />
              <button type="submit">Search</button>
            </form>
          </>
        )}
        {/* Patch 46: the footer's "Independent by design" and the disclaimer, as one line under the box. */}
        <p className={styles.trust}>
          {['Independent by design', 'Ratings come from anglers', 'Listings come from public sources and are not live license checks',
            sponsoredSearchEnabled ? 'Sponsored results are labeled' : 'Guide rankings cannot be purchased'].join(' · ')}.
        </p>
      </div>
      {/* Patch 46: the most-listed states and fishing towns, from the published listings; with none, nothing renders.
          Patch 48: directly below the hero and the trust line; Dock Talk is no longer on the home page (it stays on /reviews). */}
      <HomeWaters />
      <WebsiteOfferBand />
    </main>
  );
}
