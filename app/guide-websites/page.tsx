import {publicPageMetadata} from '@/lib/canonical-share';
import AdVisit from '@/components/AdVisit';
import WebsitePlans from '@/components/WebsitePlans';

// Read on every visit: the founding offer must disappear as soon as its spots are gone.
export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return publicPageMetadata('/guide-websites', 'Websites for fishing guides | Rate Your Guide',
    'A professional website for your guide business. We build it, host it and keep it updated. No setup fee.');
}

export default function GuideWebsites() {
  return <main className="captain-entry guide-websites launch-controls">
    <h1>Get a website that books you direct.</h1>
    <p className="lead">We build it, host it and keep it updated. No setup fee.</p>
    <a className="website-offer-button" href="#website-request">Get my website</a>
    <WebsitePlans/>
    <AdVisit/>
  </main>;
}
