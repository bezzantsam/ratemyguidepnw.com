# California public catalog extraction — source patch

This is a second, additive patch after [the original verified live-market overlay](ca-live-market-overlay-20261203.patch). It separates the four reviewed San Diego display cards into a typed, route-local catalog consumed by the page renderer.

## Provenance

- Base archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`.
- Archive source commit/tree: `6fb33dffb4dd87c880b7a37f032eb97b5863200e` / `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- Apply the original overlay patch first, then this patch, each from the archive root.
- This branch stores reproducible patches and provenance only. It is not the deployment source and contains no archive, private research, receipts, registry records, contact data, prices, reviews, or credentials.

## Change

- `app/california/catalog.ts` exports a readonly typed catalog with exactly four allowlisted card rows. The type restricts the homepage to HTTPS and permits only ID, operator display name, optional vessel, departure, and homepage. No species or registry/source fields are present.
- `app/california/page.tsx` renders that module instead of defining data inline.
- `tests/california-public-catalog.test.mjs` checks the exact record set and allowed fields, route rendering, and absence of extra cards or form actions.
- Apply [the companion Vercel wrapper patch](ca-public-catalog-wrapper-20261204.patch) to the source-input tree. It copies the catalog and test into the extracted source tree and runs the new test as part of the existing production build check sequence.

The catalog uses the same reviewed four facts as the live `/california` route: Tomahawk Sportfishing / Tomahawk / Fisherman’s Landing / official site; Excel Long Range Sportfishing / Fisherman’s Landing / official site; American Angler Sportfishing / Point Loma / official site; Vagabond Sportfishing / Point Loma / official site.

Validation status: the archive patch applies in memory. Wrapper patch application and runtime tests are in progress. No production alias or deployment changes were made.
