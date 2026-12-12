import {attributesFor} from '../guide-attributes-server';
import {guideTagsFor} from '../directory-guide-tags';
import {guideSearchTerms} from '../guide-enrichment';
import {oregonGuides} from '../registry';
import {washingtonGuides} from '../washington';
import {reconciledWashingtonCaptains} from '../washington-reconciled';
import {nationalProfilesByIds} from '../national-profiles/search-server';
import {washingtonReviewVersion} from '../wa-listed-review-version';

type Listing = {state: string; source: string; version?: string; kind?: string};
const fold = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'')
  .replace(/\b(?:jr|sr|ii|iii|iv)\.?$/,'').replace(/[^\p{L}\p{N}]/gu,'');

function directoryRecord(source: Listing) {
  if (!source || typeof source.source !== 'string') return null;
  if (source.state === 'OR' && !source.version) {
    const matches = oregonGuides.filter(g => g.registration === source.source && g.sourceStatus === 'ACTIVE');
    return matches.length === 1 ? matches[0] : null;
  }
  // Patch 23b: a national card (state US) is identified by its card id alone; its person is the captain when named.
  if (source.state === 'US' && !source.version && !source.kind) {
    const matches = nationalProfilesByIds([source.source]);
    return matches.length === 1 ? {name: matches[0].captain ?? matches[0].name, business: matches[0].name} : null;
  }
  if (source.state !== 'WA') return null;
  const validVersion = source.kind === 'prospective'
    ? !source.version && source.source === process.env.RMG_WA_REVIEW_PILOT_SOURCE_ID
    : !!source.version && washingtonReviewVersion(source.source,'catalog') === source.version;
  if (!validVersion) return null;
  const matches = washingtonGuides.filter(g => g.id === source.source);
  return matches.length === 1 ? matches[0] : null;
}

function resolve(source: Listing) {
  const guide = directoryRecord(source);
  if (!guide || /[()&/]|\band\b/i.test(guide.name) || guide.name.trim().split(/\s+/).length < 2) return null;
  // Search evidence can veto a possible self-match. It never establishes ownership.
  const names = [guide.name, ...guideSearchTerms(source.source),
    ...guideTagsFor({id:source.source, name:guide.name, business:guide.business}).filter(t => t.kind==='search_alias').map(t => t.value),
    ...attributesFor(source.source).filter(a=>a.kind==='person_name').map(a=>a.value)];
  const pointers = reconciledWashingtonCaptains.filter(c => c.oregonRegistration === source.source ||
    (source.state === 'WA' && (fold(c.name) === fold(guide.name) ||
      c.washingtonSources.some(s => guide.business && fold(s.business) === fold(guide.business)))));
  const keys = new Set([...names.map(fold), ...pointers.map(p => p.id)].filter(Boolean));
  return keys;
}

export function distinctAlertListings(authors: Listing[], target: Listing): boolean {
  const selected = resolve(target);
  return !!selected && Array.isArray(authors) && authors.length > 0 && authors.every(a => {
    const owned = resolve(a);
    return !!owned && !Array.from(owned).some(key => selected.has(key));
  });
}
