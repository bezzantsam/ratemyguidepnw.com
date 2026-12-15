// Patch 25b: the published rating of each card on a national state page (/texas, /alaska, ...). Pure (no DOM, no React);
// components/StateCardRatings.tsx runs it in the browser and tests/state-page-ratings.test.mjs checks it.
// The cards are read the way the search cards read theirs (lib/public-guide-ratings.ts fetchPublicGuideRatings, the
// public_review_summaries batch of /api/launch, at most 30 cards a request). A page holds up to 727 cards, so a card is asked
// for only when it comes near the screen, and every card that does so in the same moment shares one request.
import type {GuideRatingSummary} from './public-guide-ratings';

export const RATINGS_PER_REQUEST = 30;
const cardId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The national card id (the review identity's sourceId) of a state-page card, read from its profile link /<slug>/<id>.
 * A card held back for owner review has no link (components/StatePage.tsx), so it has no rating to show: null.
 */
export function cardRatingId(slug: string, href: string | null | undefined): string | null {
  if (!href?.startsWith(`/${slug}/`)) return null;
  const id = href.slice(slug.length + 2);
  return id.length <= 100 && cardId.test(id) ? id : null;
}

export type RatingLoad = (ids: string[]) => Promise<ReadonlyMap<string, GuideRatingSummary>>;
/** undefined summary = the request failed or the card is not summarised: the card shows "Rating unavailable", as a search card does. */
export type RatingResult = (id: string, summary: GuideRatingSummary | undefined) => void;

/**
 * Collects the ids asked for in one moment (`schedule`, a zero timeout by default) and loads them in requests of at most 30.
 * An id is loaded once; `refresh` loads ids again (a moderation change broadcast by lib/public-guide-ratings.ts).
 */
export function createRatingBatcher(load: RatingLoad, onResult: RatingResult, schedule: (flush: () => void) => void = flush => { setTimeout(flush, 0); }) {
  const asked = new Set<string>();
  // A moderation refresh supersedes only the affected cards, even in a shared batch.
  const latest = new Map<string, string[]>();
  let queue: string[] = [];
  const flush = () => {
    const ids = queue;
    queue = [];
    for (let at = 0; at < ids.length; at += RATINGS_PER_REQUEST) {
      const chunk = ids.slice(at, at + RATINGS_PER_REQUEST);
      for (const id of chunk) latest.set(id, chunk);
      const complete = (summaries?: ReadonlyMap<string, GuideRatingSummary>) => {
        for (const id of chunk) {
          if (latest.get(id) !== chunk) continue;
          latest.delete(id);
          onResult(id, summaries?.get(id));
        }
      };
      load(chunk).then(complete, () => complete());
    }
  };
  const enqueue = (ids: readonly string[]) => {
    const fresh = ids.filter(id => !queue.includes(id));
    if (!fresh.length) return;
    // The old response is stale as soon as the refresh is requested.
    for (const id of fresh) latest.delete(id);
    if (!queue.length) schedule(flush);
    queue.push(...fresh);
  };
  return {
    request(ids: readonly string[]) {
      const fresh = [...new Set(ids)].filter(id => !asked.has(id));
      for (const id of fresh) asked.add(id);
      enqueue(fresh);
    },
    refresh(ids: readonly string[]) { enqueue([...new Set(ids)].filter(id => asked.has(id))); },
  };
}
