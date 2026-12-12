// Patch 43: the guide website preview (one page). Server-rendered, no client JavaScript: the look switcher is plain links
// and the booking form is a disabled sample. Everything shown comes from lib/site-preview/model.mjs; the preview banner
// is the only part that talks to the guide (offer, what to add, look switcher).
import styles from '@/app/site-preview/site-preview.module.css';
import {CLAIM_FIRST_CTA, CONTACT_PLACEHOLDER, PREVIEW_HEADLINE, PREVIEW_OFFER} from '@/lib/site-preview/model.mjs';
import type {SitePreviewModel} from '@/lib/site-preview/model.mjs';

function Stars({full, half, label}: {full: number; half: boolean; label: string}) {
  return <span className={styles.stars} role="img" aria-label={label}>
    {Array.from({length: 5}, (_, index) => <span key={index} aria-hidden="true"
      className={index < full ? styles.starOn : index === full && half ? styles.starHalf : styles.starOff}>★</span>)}
  </span>;
}

export default function SitePreview({model, websiteHref, claimHref}: {model: SitePreviewModel; websiteHref: string; claimHref?: string | null}) {
  const {title, person, tagline, location, hero, about, trips, fishing, boat, gallery, reviews} = model;
  const nav = [trips.length && ['#trips', 'Trips'], fishing && ['#fishing', 'Fishing'], reviews && ['#reviews', 'Reviews'], ['#contact', 'Contact']]
    .filter((item): item is [string, string] => Array.isArray(item));
  return <main className={`${styles.page} sp-look-${model.theme}`} data-look={model.theme}>
    <aside className={styles.banner} aria-labelledby="site-preview-banner">
      <div className={styles.bannerCopy}>
        <p id="site-preview-banner"><strong>{PREVIEW_HEADLINE}</strong> {PREVIEW_OFFER}</p>
        <p className={styles.bannerSmall}>Built from your Rate Your Guide listing. Nothing here is published until you say so.</p>
      </div>
      <div className={styles.bannerActions}>
        {/* Patch 44: an unclaimed listing claims first (free), then gets the site; a claimed one goes straight to the request. */}
        {claimHref ? <>
          <a className={styles.bannerCta} href={claimHref}>{CLAIM_FIRST_CTA}</a>
          <a className={styles.bannerLink} href={websiteHref}>Get this website</a>
        </> : <a className={styles.bannerCta} href={websiteHref}>Get this website</a>}
      </div>
      <nav className={styles.themes} aria-label="Preview look">
        <span>Look:</span>
        {model.themes.map(theme => <a key={theme.id} href={theme.href ?? '#'} aria-current={theme.current ? 'page' : undefined}>{theme.label}</a>)}
      </nav>
      {model.gaps.length > 0 && <details className={styles.gaps}>
        <summary>Fill in more of your site</summary>
        <ul>{model.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
      </details>}
    </aside>

    <div className={styles.site}>
      <header className={styles.siteHeader}>
        <a className={styles.brand} href="#top">{title}</a>
        <nav aria-label={`${title} sections`} className={styles.siteNav}>
          {nav.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
        </nav>
        <a className={styles.navCta} href="#book">Book a trip</a>
      </header>

      <section id="top" className={styles.hero + (hero ? ' ' + styles.heroPhoto : '')} aria-labelledby="site-title">
        {hero && <img className={styles.heroImage} src={hero.src} alt={hero.alt} fetchPriority="high" decoding="async"/>}
        <div className={styles.heroInner}>
          {location && <p className={styles.eyebrow}>{location}</p>}
          <h1 id="site-title">{title}</h1>
          <p className={styles.tagline}>{tagline}</p>
          {person && <p className={styles.person}>Your guide: {person}</p>}
          {reviews && <p className={styles.heroRating}>
            <Stars {...reviews.stars} label={`${reviews.stars.value} out of 5 stars`}/>
            {' '}<strong>{reviews.stars.value}</strong> · {reviews.count} {reviews.count === 1 ? 'review' : 'reviews'} on Rate Your Guide
          </p>}
          <p className={styles.heroActions}>
            <a className={styles.primary} href="#book">Book a trip</a>
            {trips.length > 0 && <a className={styles.secondary} href="#trips">See trips{trips.some(trip => trip.price) ? ' & rates' : ''}</a>}
          </p>
        </div>
      </section>

      {about && <section className={styles.section + ' ' + styles.about} aria-labelledby="site-about">
        {about.portrait && <img className={styles.portrait} src={about.portrait.src} alt={about.portrait.alt} loading="lazy" decoding="async"/>}
        <div>
          <h2 id="site-about">{person ? `Meet ${person}` : 'About us'}</h2>
          {about.note && <blockquote className={styles.note}><p>{about.note}</p></blockquote>}
          {about.experience.length > 0 && <p className={styles.lead}>{about.experience.map(item => item.charAt(0).toUpperCase() + item.slice(1)).join(' · ')}</p>}
          {about.tripStyles.length > 0 && <ul className={styles.chips} aria-label="How we fish">{about.tripStyles.map(item => <li key={item}>{item}</li>)}</ul>}
        </div>
      </section>}

      {trips.length > 0 && <section id="trips" className={styles.section} aria-labelledby="site-trips">
        <h2 id="site-trips">Trips{trips.some(trip => trip.price) ? ' & rates' : ''}</h2>
        <ul className={styles.tripGrid}>
          {trips.map(trip => <li key={trip.id} className={styles.tripCard}>
            <h3>{trip.title}</h3>
            {trip.place && <p className={styles.tripPlace}>{trip.place}</p>}
            {trip.price && <p className={styles.price}>{trip.price}</p>}
            {trip.meta.length > 0 && <p className={styles.tripMeta}>{trip.meta.join(' · ')}</p>}
            {trip.details.length > 0 && <dl>{trip.details.map(detail => <div key={detail.label}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}</dl>}
            <a className={styles.tripBook} href="#book">Request this trip</a>
          </li>)}
        </ul>
      </section>}

      {fishing && <section id="fishing" className={styles.section} aria-labelledby="site-fishing">
        <h2 id="site-fishing">What we fish</h2>
        <div className={styles.factGrid}>
          {fishing.species.length > 0 && <div><h3>Species</h3><ul className={styles.chips}>{fishing.species.map(item => <li key={item}>{item}</li>)}</ul></div>}
          {fishing.waters && <div><h3>{fishing.waters.label}</h3><ul className={styles.chips}>{fishing.waters.items.map(item => <li key={item}>{item}</li>)}</ul></div>}
          {fishing.season && <div><h3>Season</h3><p className={styles.season}>{fishing.season.charAt(0).toUpperCase() + fishing.season.slice(1)}</p></div>}
        </div>
      </section>}

      {boat.length > 0 && <section className={styles.section} aria-labelledby="site-boat">
        <h2 id="site-boat">Boat &amp; safety</h2>
        <dl className={styles.boatList}>
          {boat.map(entry => <div key={entry.label}><dt>{entry.label}</dt><dd>{entry.items.map(item => item.charAt(0).toUpperCase() + item.slice(1)).join(' · ')}</dd></div>)}
        </dl>
      </section>}

      {gallery.length > 0 && <section className={styles.section} aria-labelledby="site-gallery">
        <h2 id="site-gallery">On the water</h2>
        <ul className={styles.gallery}>{gallery.map(photo => <li key={photo.src}><img src={photo.src} alt={photo.alt} loading="lazy" decoding="async"/></li>)}</ul>
      </section>}

      {reviews && <section id="reviews" className={styles.section} aria-labelledby="site-reviews">
        <h2 id="site-reviews">What anglers say</h2>
        <p className={styles.reviewSummary}>
          <Stars {...reviews.stars} label={`Average ${reviews.stars.value} out of 5 stars`}/>{' '}
          <strong>{reviews.stars.value}</strong> average from {reviews.count} {reviews.count === 1 ? 'review' : 'reviews'} on Rate Your Guide
        </p>
        {reviews.quotes.length > 0 && <ul className={styles.quotes}>
          {reviews.quotes.map(quote => <li key={quote.id}>
            <figure>
              <Stars full={quote.quality} half={false} label={`${quote.quality} out of 5 stars`}/>
              <blockquote><p>{quote.text}</p></blockquote>
              <figcaption>Angler review on Rate Your Guide{quote.when ? ` · ${quote.when}` : ''}</figcaption>
            </figure>
          </li>)}
        </ul>}
        <p><a className={styles.textLink} href={model.profilePath}>Read every review on Rate Your Guide</a></p>
      </section>}

      <section id="book" className={styles.section + ' ' + styles.book} aria-labelledby="site-book">
        <h2 id="site-book">Book a trip</h2>
        <p id="site-book-note" className={styles.sample}>Sample booking request. On your live site, requests go straight to you.</p>
        <form className={styles.bookForm} aria-describedby="site-book-note" action="#book">
          <fieldset disabled>
            <legend className={styles.srOnly}>Trip request (sample, not sent)</legend>
            {model.bookTrips.length > 0 && <label>Trip<select defaultValue={model.bookTrips[0]}>{model.bookTrips.map(trip => <option key={trip}>{trip}</option>)}</select></label>}
            <label>Preferred date<input type="date"/></label>
            <label>Anglers<input type="number" min={1} max={20} defaultValue={2}/></label>
            <label>Your name<input type="text" autoComplete="off"/></label>
            <label className={styles.wide}>Message<textarea rows={3}/></label>
            <button type="submit">Send request</button>
          </fieldset>
        </form>
      </section>

      <section id="contact" className={styles.section + ' ' + styles.contact} aria-labelledby="site-contact">
        <h2 id="site-contact">Contact</h2>
        <p className={styles.placeholder}>{CONTACT_PLACEHOLDER}</p>
        {location && <p>{location}</p>}
      </section>

      <footer className={styles.siteFooter}>
        <p>© {title}</p>
        <p><a href={model.profilePath}>See {title} on Rate Your Guide</a></p>
      </footer>
    </div>
  </main>;
}
