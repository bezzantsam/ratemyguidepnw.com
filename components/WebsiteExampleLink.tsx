import {GUIDE_SITE_EXAMPLE_URL} from '@/lib/website-plans/plans.mjs';

/** The example business is made up, and the line beside the link says so. */
export default function WebsiteExampleLink() {
  return <p><a className="website-example-link" href={GUIDE_SITE_EXAMPLE_URL} target="_blank" rel="noopener noreferrer">See an example site<span className="sr-only"> (opens in a new tab)</span></a>{' '}
    <span className="website-plan-note">It’s for a made-up guide business.</span></p>;
}
