# California public catalog extraction — source patch

This is a second, additive patch after [the original verified live-market overlay](ca-live-market-overlay-20261203.patch). It separates the four reviewed San Diego display cards into a typed, route-local catalog consumed by the page renderer.

## Provenance

- Base archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`.
- Archive source commit/tree: `6fb33dffb4dd87c880b7a37f032eb97b5863200e` / `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- Apply the original overlay patch first, then [the catalog patch](ca-public-catalog-20261204.patch), each against the exact source archive.
- Apply [the companion Vercel wrapper patch](ca-public-catalog-wrapper-20261204.patch) to the source-input overlay tree. It copies the catalog and test into the extracted source tree and runs the new test in the production check sequence.
- This branch stores reproducible patches and provenance only. It is not the deployment source and contains no archive, private research, receipts, registry records, contact data, prices, reviews, or credentials.

## Change

- `app/california/catalog.ts` exports a readonly typed catalog with exactly four allowlisted card rows. The type restricts the homepage to HTTPS and permits only ID, operator display name, optional vessel, departure, and homepage. No species or registry/source fields are present.
- `app/california/page.tsx` renders that module instead of defining data inline.
- `tests/california-public-catalog.test.mjs` checks the exact record set and allowed fields, route rendering, and absence of extra cards or form actions.

The catalog contains the same reviewed facts as the public route: Tomahawk Sportfishing / Tomahawk / Fisherman’s Landing / official homepage; Excel Long Range Sportfishing / Fisherman’s Landing / official homepage; American Angler Sportfishing / Point Loma Sportfishing / official homepage; Vagabond Sportfishing / Point Loma Sportfishing / official homepage. Only Tomahawk has a vessel field; species remains absent.

## Validation

- Source checker applied the ordered archive patches in memory. The first patch reproduces the seven previously deployed source hashes; the catalog patch changes only the page, catalog module, and test. Vercel uploaded-file hashes for those new files match the archive-derived patch result.
- Vercel preview: deployment `dpl_49ixRiCUowc1jthCAm2shYooeaxN`, [preview URL](https://ratemyguidepnw-ej8s05pr1-bezzantsams-projects.vercel.app), source commit `76de0a52b69133a481a506e5a09f807c6c1f0907`. It was built from the exact archive SHA-256 above plus the verified prior overlay and this catalog/wrapper patch. Vercel reports `target: null` and no aliases.
- New regression: 2 passed, 0 failed. Baseline `test:launch`: 110 passed, 0 failed. The build script also completed its dependency, intel, and MVP test suites, typecheck, and Next.js 15.5.29 production build. Existing CSS autoprefixer warnings appeared; the build completed.
- No production alias or deployment was changed. Independent route-level preview QA is pending.

