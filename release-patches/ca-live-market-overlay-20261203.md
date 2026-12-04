# California live market overlay — source handoff

Status: scoped, non-executable overlay specification. This file does not claim that the public repository's `main` branch can reproduce the live deployment.

## Base provenance

- Current deployment identified by inventory: `dpl_CPa1H1PmwcNqam7JgqRJjfXmjdZt`.
- Production source archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`.
- Archive source commit: `6fb33dffb4dd87c880b7a37f032eb97b5863200e`.
- Archive source tree: `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- The separately preserved prior live overlay includes a build script that runs six release-dependency tests and inserts the existing River Wild equipment row.
- GitHub API could not resolve the source commit as a repository ref; fetching `package.json` at that SHA returned 404. The branch containing this handoff is based on repository `main` and is not a deployment base.

## Scoped public-facing overlay

Files intended for an exact-source integration:

- `app/page.tsx`: region-neutral home title/hero; explicitly scope directory search to Oregon and Washington; link to live market pages.
- `app/guides/page.tsx`: generic directory eyebrow/title; retain the actual `directoryEntries.length` Oregon and Washington count; add live-market discovery link.
- `app/layout.tsx`: top navigation links to live-market pages.
- `app/california/page.tsx`: four factual cards only:
  - Tomahawk Sportfishing — Tomahawk vessel, Fisherman's Landing.
  - Excel Long Range Sportfishing — Fisherman's Landing; `excelsportfishing.com`.
  - American Angler Sportfishing — Point Loma Sportfishing; `americananglersportfishing.com`.
  - Vagabond Sportfishing — Point Loma Sportfishing; `vagabondsportfishing.com`.
  - Leave unspecified vessel and species fields blank.
- `app/sitemap.ts`: include canonical `/california` in the production-only sitemap.
- California page metadata: self-canonical and index/follow. Preserve the global noindex and other existing controls.

No research receipts, contact details, prices, reviews, private source evidence, archive contents, or credentials belong in this public patch handoff. This document records scope and provenance only; it does not contain an executable source diff or validate the page implementation.
