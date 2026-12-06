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


## Corrected source-derived preview and shell parity

This validation supersedes the earlier preview reference above. The earlier dpl_49 candidate used the wrong baseline wrapper and is not used for shell-parity conclusions.

- Correct candidate: Vercel deployment `dpl_HZq6sjw6pb8SVtsCcAG9fSaFNGb9`, [protected preview](https://ratemyguidepnw-8x52dwj91-bezzantsams-projects.vercel.app). It is READY with `target: null` and no aliases. It was built from the exact archived source (same `source.tgz` SHA-1 as production dpl_Gbp3WkpoFGy8MCBovhkcHKQdnbiy) and current production overlay input hashes; only the catalog, catalog test, and wrapper additions differ.
- Build log receipts: dependency tests 17/17, intel tests 17/17, MVP tests 110/110, launch tests 34/34, catalog regression 2/2; typecheck succeeded; Next production build compiled and generated all 26 static pages. No build failure.
- Independent preview route QA passed: `/california` returns the four approved catalog records with the expected departure points and official homepage links; no registry-only rows or per-card claim/review/checkout actions.
- Shell comparison: live apex and the protected deployment hostname for production dpl_Gbp3WkpoFGy8MCBovhkcHKQdnbiy return identical production shell copy, while this no-alias preview has `For guides` and hides the claim CTA/pricing. This is an environment gate, not host routing or a static source mismatch: source input hashes for `app/layout.tsx` and `app/page.tsx` match the production inputs, and `claimAvailability().open` controls the header label and home CTA. `lib/guide-claims.ts` requires `RMG_CLAIMS_ENABLED=true` plus `NEXT_PUBLIC_RMG_CLAIMS_ENABLED=true` for Oregon, or `RMG_WA_CLAIMS_ENABLED=true` for Washington. Production-target deployment environment enables the claim surface; preview-target environment keeps it closed. The preview also has the expected noindex response. No code change is indicated.
- No production alias or deployment was changed.

## Patch-format repair

- The original catalog patch had an incorrect new-file hunk count (`+1,79` for a 78-line test file), which made patch parsers reject it. The replacement is a real unified diff generated between the exact post-live-market intermediate tree and that tree after applying the catalog changes.
- Reproduction base: archived source SHA-256 `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`; apply `ca-live-market-overlay-20261203.patch`, then this regenerated catalog patch. The archive and intermediate trees remained outside the Git branch.
- The regenerated diff applies cleanly with `patch -p1` to the intermediate tree and changes only `app/california/page.tsx`, `app/california/catalog.ts`, and `tests/california-public-catalog.test.mjs`. Its resulting SHA-1s match the source-file IDs in Vercel preview `dpl_HZq6sjw6pb8SVtsCcAG9fSaFNGb9`: `4a52b3427e6360450febda1fce6ece0e21295702`, `b2d2f06bdaff85b0cec69adcf7a14760b72e0277`, and `51b9832b3221fd751eb4f5b691e4a0a45b6bbfba`, respectively.
- No deployment, production alias, or production configuration was changed as part of this repair.
