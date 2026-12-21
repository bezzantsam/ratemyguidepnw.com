// Server component. The only thing a page needs to render to get the panel.
//
// Feature flag: returns null unless GUIDE_FINDER_ENABLED is on, so with the
// flag off nothing is rendered and no Guide Finder JavaScript or CSS is sent.
// The flag is a server environment variable (not NEXT_PUBLIC_): on a statically
// rendered page it is read when the page is built, so changing it takes a new
// deployment, like every Vercel environment variable.
import type { Env } from '../lib/guide-finder/config';
import { guideFinderEnabled } from '../lib/guide-finder/config';
import GuideFinder from './GuideFinder';

export interface GuideFinderMountProps {
  /** Test seam. Defaults to the server environment. */
  env?: Env;
}

export default function GuideFinderMount({ env = process.env }: GuideFinderMountProps) {
  if (!guideFinderEnabled(env)) return null;
  return <GuideFinder />;
}
