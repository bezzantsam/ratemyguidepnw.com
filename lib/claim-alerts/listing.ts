import {oregonGuides,guideSlug} from '../registry';
import {washingtonGuide} from '../washington';
import {washingtonCatalogModerationName} from '../wa-listed-review-version';
import {nationalProfilePaths} from '../national-profiles/profile-paths';

type ClaimAlertJob = {guide?: unknown; listing?: {jurisdiction?: unknown; source?: unknown; version?: unknown} | null};

/** Public name and profile path of the listing named in a leased claim alert (patch 31). */
export function claimAlertListing(job: ClaimAlertJob): {name?: string; path?: string} {
  const l = job.listing, source = typeof l?.source === 'string' ? l.source : '';
  if (!source) return {};
  if (l?.jurisdiction === 'OR') {
    const guide = oregonGuides.find(g => g.registration === source);
    return guide ? {name: guide.publicName ?? guide.name, path: '/guides/' + guideSlug(guide)} : {};
  }
  if (l?.jurisdiction === 'US') {
    const path = nationalProfilePaths().get(source);
    return path ? {path} : {};
  }
  if (l?.jurisdiction === 'WA' && /^wa-[0-9]{3,9}$/.test(source)) {
    const name = typeof l.version === 'string' ? washingtonCatalogModerationName(source, l.version) : undefined;
    return {name: name ?? washingtonGuide(source)?.name, path: '/washington/' + source};
  }
  return {};
}
