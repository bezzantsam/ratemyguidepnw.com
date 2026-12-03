export type PublicCoverageEntry = {
  id: string;
  sourceState?: string;
  publicVisible?: boolean;
  previewOnly?: boolean;
  testFixture?: boolean;
  publicationStatus?: string;
};

export type PublicStateCoverage = {
  state: string;
  profileCount: number;
};

/**
 * Count public directory profile IDs by the state of their source record.
 * Do not use affiliation badges: one identity can have multiple state labels,
 * and those links are not evidence that the record's source is from each state.
 */
export function summarizePublicSourceCoverage(entries: readonly PublicCoverageEntry[]) {
  const byState = new Map<string, Set<string>>();
  const visibleIds = new Set<string>();

  for (const entry of entries) {
    if (
      entry.publicVisible !== true ||
      entry.previewOnly === true ||
      entry.testFixture === true ||
      (entry.publicationStatus !== undefined && entry.publicationStatus !== 'published')
    ) {
      continue;
    }

    const id = entry.id.trim();
    const state = entry.sourceState?.trim();
    if (!id || !state) continue;

    visibleIds.add(id);
    const ids = byState.get(state) ?? new Set<string>();
    ids.add(id);
    byState.set(state, ids);
  }

  const states: PublicStateCoverage[] = [...byState.entries()]
    .map(([state, ids]) => ({ state, profileCount: ids.size }))
    .sort((a, b) => a.state.localeCompare(b.state));

  return { visibleProfileCount: visibleIds.size, states };
}
