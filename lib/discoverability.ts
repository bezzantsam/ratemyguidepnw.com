import type { Metadata } from 'next';
import { PUBLIC_ORIGIN } from './canonical-share';
import { directoryEntries } from './directory';

export const publicDirectoryPages = ['/', '/about', '/guides', '/guides/verification', '/washington'] as const;
export const browseableProfilePaths = new Set(
  directoryEntries.filter(guide => !guide.testFixture).map(guide => guide.href),
);

const indexingEnabled =
  process.env.VERCEL_ENV === 'production' && process.env.RMG_PUBLIC_INDEXING_ENABLED === 'true';
export const publicRobots = { index: indexingEnabled, follow: indexingEnabled };

export function directoryPageMetadata(path: (typeof publicDirectoryPages)[number]): Metadata {
  return {
    alternates: { canonical: PUBLIC_ORIGIN + path },
    robots: publicRobots,
  };
}
