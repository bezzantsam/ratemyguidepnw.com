// Preserve the author's stored wording. Brackets identify the preferred name supplied by the editor.
export function publicReviewText(sourceId, reviewId, body) {
  if (sourceId !== 'OG.0004049' || reviewId !== '87a0addc-68fa-41fe-96b9-a153e786aae5' || typeof body !== 'string') return body;
  return body.replaceAll('with Edwin now', 'with [EJ] now').replaceAll('with Edwin when in town', 'with [EJ] when in town');
}
