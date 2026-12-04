# California live market overlay — source handoff

Status: exact overlay-derived patch, reproduced from the inventory agent's full unified diff and SHA-1 checked against the seven Vercel source-file IDs supplied for the deployed overlay. The Vercel file-content API truncated its base64 responses, so this is not an independent re-download of those source files. This branch is based on repository `main`; it is not a deployment base.

## Base provenance

- Production source archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`.
- Archive source commit: `6fb33dffb4dd87c880b7a37f032eb97b5863200e`.
- Archive source tree: `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- The deployed source input is the exact archive plus the overlay described here. Its preserved build wrapper runs six release-dependency tests and inserts the existing River Wild equipment row; preserve it when reproducing the deployment.
- GitHub API could not resolve the archived source commit as a repository ref; fetching `package.json` at that SHA returned 404. Do not treat repository `main` as the deployment source.

## Patch and hash reconciliation

Apply [the patch file](https://github.com/bezzantsam/ratemyguidepnw.com/blob/codex/ca-live-market-overlay-20261203/release-patches/ca-live-market-overlay-20261203.patch) at the root of the exact archived source tree. A read-only `patch --dry-run -p1` succeeded for all six changed paths.

The resulting file SHA-1s match the Vercel file IDs supplied for the deployed overlay:

- `app/page.tsx` — `a079381c77a8dc118f84a48b37d5e73360e573ef`
- `app/guides/page.tsx` — `e4fe5ab92b614950ffb0c5786d82ceddcea8d903`
- `app/layout.tsx` — `f6497126f9f78b2de0ce757bfc4009e591824dbf`
- `app/california/page.tsx` — `2c01212178b616398cdf30b05c07c5b7bd18f21f`
- `app/sitemap.ts` — `7099a1e3d6d6abfefba0264e2f8d1aae57a80178` (unchanged from the archive; the sitemap maps the shared allowlist)
- `lib/canonical-share.ts` — `9b2897904589cc7a6e1a1d47d81ab32f511cef8f`
- `tests/public-indexing.test.mjs` — `ecd1f89baf95271fca0aef6802098f2d5d03bb32`

The middleware uses `isSearchPagePath` and emits `X-Robots-Tag: noindex, nofollow` outside `PUBLIC_PAGES`. The patch allows only canonical `/california`; query variants and preview/non-apex requests remain noindex, and preview robots policy remains disallow-all.

## Public-facing scope

- Home and directory copy identify current Oregon/Washington search scope and link to San Diego charters.
- The California page contains four departure listings: Tomahawk Sportfishing / Tomahawk / Fisherman's Landing; Excel Long Range Sportfishing / Fisherman's Landing; American Angler Sportfishing / Point Loma Sportfishing; Vagabond Sportfishing / Point Loma Sportfishing. Unspecified vessel and species fields remain blank.
- Canonical California metadata is added, and the shared public-page allowlist enables the canonical route. No sitemap source change is needed.

No research receipts, contact details, prices, reviews, private source evidence, archive contents, or credentials are included. No build or test suite was run; the dry run checks patch applicability only.
