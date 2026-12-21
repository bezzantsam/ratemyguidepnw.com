'use client';
// Patch 25b: the rating tile of each card on a national state page, the same tile a search card shows (GuideSearchRating):
// "4.6 / 5, 12 reviews", "No reviews yet", or "Rating unavailable" when the read fails. One instance per page, so the cards'
// server markup and flight data do not grow: it finds the cards by their profile links once the page is in the browser, puts a
// tile box at the top of each card as it nears the screen, and reads the ratings in batches (lib/state-page-ratings.ts).
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import GuideSearchRating from './GuideSearchRating';
import {fetchPublicGuideRatings, guideRatingKey, subscribeToGuideRatingChanges, type GuideRatingSummary} from '@/lib/public-guide-ratings';
import {cardRatingId, createRatingBatcher} from '@/lib/state-page-ratings';

type Tile = Readonly<{box: HTMLElement; loading: boolean; summary?: GuideRatingSummary}>;

export default function StateCardRatings({slug}: {slug: string}) {
  const [tiles, setTiles] = useState<ReadonlyMap<string, Tile>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    const shown = new Map<string, Tile>();
    const update = (id: string, tile: Tile) => { shown.set(id, tile); if (!controller.signal.aborted) setTiles(new Map(shown)); };
    const batcher = createRatingBatcher(
      async ids => {
        const summaries = await fetchPublicGuideRatings(ids.map(sourceId => ({jurisdiction: 'US' as const, sourceId})), controller.signal);
        return new Map(ids.flatMap(id => { const summary = summaries.get(guideRatingKey({jurisdiction: 'US', sourceId: id})); return summary ? [[id, summary] as const] : []; }));
      },
      (id, summary) => { const tile = shown.get(id); if (tile) update(id, {box: tile.box, loading: false, summary}); },
    );
    const cards = new Map<Element, string>();
    for (const link of document.querySelectorAll('main article.directory-panel > h3 > a[href]')) {
      const id = cardRatingId(slug, link.getAttribute('href'));
      const card = link.closest('article');
      if (id && card) cards.set(card, id);
    }
    const show = (card: Element) => {
      const id = cards.get(card);
      if (!id || shown.has(id)) return;
      const box = document.createElement('div');
      box.className = 'state-card-rating';
      card.prepend(box);
      update(id, {box, loading: true});
      batcher.request([id]);
    };
    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) { observer?.unobserve(entry.target); show(entry.target); }
      }, {rootMargin: '600px 0px'});
      for (const card of cards.keys()) observer.observe(card);
    } else for (const card of cards.keys()) show(card);
    const stop = subscribeToGuideRatingChanges(key => batcher.refresh([...shown.keys()].filter(id => key === '*' || key === guideRatingKey({jurisdiction: 'US', sourceId: id}))));
    return () => {
      controller.abort(); observer?.disconnect(); stop();
      for (const tile of shown.values()) tile.box.remove();
    };
  }, [slug]);
  return <>{[...tiles].map(([id, tile]) => createPortal(<GuideSearchRating summary={tile.summary} loading={tile.loading} />, tile.box, id))}</>;
}
