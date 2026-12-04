# California live market overlay — source handoff

Status: scoped, runnable overlay patch against the exact archived source, with no deploy or merge claim. This branch is based on repository `main`; it is not a deployment base.

## Base provenance

- Current deployment identified by inventory: `dpl_CPa1H1PmwcNqam7JgqRJjfXmjdZt`.
- Production source archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`.
- Archive source commit: `6fb33dffb4dd87c880b7a37f032eb97b5863200e`.
- Archive source tree: `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- The separately preserved prior live overlay includes a build script that runs six release-dependency tests and inserts the existing River Wild equipment row. Preserve that overlay when reproducing the live deployment.
- GitHub API could not resolve the archived source commit as a repository ref; fetching `package.json` at that SHA returned 404. The branch containing this handoff is based on `main`, which must not be treated as the deployment source.

## Patch

Apply [the patch file](https://github.com/bezzantsam/ratemyguidepnw.com/blob/codex/ca-live-market-overlay-20261203/release-patches/ca-live-market-overlay-20261203.patch) at the root of the exact archived source tree. A read-only dry run with `patch --dry-run -p1` against the extracted archive succeeded for all six changed paths.

The patch changes:

- `app/page.tsx`: region-neutral heading copy, explicit Oregon/Washington search scope, and live-market links.
- `app/guides/page.tsx`: generic directory copy; preserves the dynamic Oregon/Washington listing count and adds live-market links.
- `app/layout.tsx`: labels the Oregon/Washington directory and adds a San Diego charters link.
- `app/california/page.tsx`: adds four basic departure cards: Tomahawk Sportfishing / Tomahawk / Fisherman's Landing; Excel Long Range Sportfishing / Fisherman's Landing; American Angler Sportfishing / Point Loma Sportfishing; Vagabond Sportfishing / Point Loma Sportfishing. Unspecified vessel and species fields remain blank.
- `lib/canonical-share.ts`: adds only canonical `/california` to the public-page allowlist. Middleware uses `isSearchPagePath` to add `X-Robots-Tag: noindex, nofollow` outside that allowlist.
- `tests/public-indexing.test.mjs`: asserts production canonical-path eligibility, sitemap inclusion via the shared allowlist, preview/non-apex noindex, and query-variant noindex. The sitemap maps `PUBLIC_PAGES`; no separate sitemap URL is needed.

The California page uses a self-canonical and index/follow metadata. Preview robots policy remains disallow-all, query variants remain noindex, and the global noindex behavior for all other routes remains in place.

No research receipts, contact details, prices, reviews, private source evidence, archive contents, or credentials are included. The patch is scoped to public-facing code and deterministic indexing regressions; this handoff does not claim that the archived source has been fully reconstructed or deployed.
