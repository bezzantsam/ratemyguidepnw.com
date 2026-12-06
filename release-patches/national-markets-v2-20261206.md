# National overlay v2: reproducible patch set

These three public-facing patches are the reviewed v2 overlay. They contain application/catalog/test code only; the source archive, release CSVs, evidence notes, and private research are not included.

## Base and order

- Source archive SHA-256: `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3` (`01-source.tgz`; source commit/tree `6fb33dffb4dd87c880b7a37f032eb97b5863200e` / `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`).
- Reconstruct California from the archive using the existing release patches in order: `ca-live-market-overlay-20261203.patch`, repaired `ca-public-catalog-20261204.patch`, then `ca-public-catalog-fill-20261204.patch`.
- Apply this set from the reconstructed source root with `patch -p1`, in order: `national-overlay-v2-20261206-01-markets.patch`, `national-overlay-v2-20261206-02-wiring.patch`, `national-overlay-v2-20261206-03-california.patch`.
- The California patch replaces the three hand-maintained California files with the generated 142-card catalog. It follows the v2 01/02 patches and preserves the 47 verified existing cards plus 95 additions.

## Patch identities

- `01-markets.patch`: SHA-256 `792ba3dc2f18740c51553d55253be2a2dd73cf222a37e129f563edeb652e27f9`.
- `02-wiring.patch`: regenerated from the exact source tree to include the verified public-indexing test loader fix; SHA-256 `73c867b39a55aec743157d993b8d7596739e81ecfb120989aa3a42230498498f`.
- `03-california.patch`: regenerated from the exact pre/post California intermediate trees; SHA-256 `00a4e6c02af674a728719a9105d959b7e9726b425b669cf8aeaa458cfdd09027`. The regenerated diff applies cleanly and yields the uploaded California file IDs listed below.

The wiring patch loads the real `lib/markets.ts` with its real canonical-share dependency and adds only the explicit `@/lib/markets` entry to the existing strict loader allowlist. The loader still rejects unexpected dependencies.

## Vercel preview reproduction

The final source-file preview was `dpl_BUg7oRVnygxcFfsPsYd8qZN26s3R` (`https://ratemyguidepnw-e14ahbma7-bezzantsams-projects.vercel.app`), READY with `target: null` and no aliases. It used source uploads at the project root: `package.json`, `source.tgz`, and `overlay/...` (Vercel's file-list API displays these under `src/`). The root entrypoint was `.`.

The per-deployment settings were:

```json
{
  "installCommand": "tar -xzf source.tgz -C . && sh overlay/scripts/prepare-overlay.sh && npm ci --no-audit --no-fund",
  "buildCommand": "bash scripts/build-production.sh",
  "nodeVersion": "22.x"
}
```

The upload `package.json` is the small root wrapper with `engines.node` set to `22.x`; the actual app package and `vercel.json` are inside `source.tgz`. The `vercel.json` install command inside the archive is not available to Vercel until extraction, so the per-deployment install/build commands above are required. The project-level Node metadata remains `26.x`; it was not changed. Build logs confirm `RYG_BUILD_NODE=v22.23.5`.

Uploaded source UIDs match the local build inputs: archive `2325602fd3d647a719e74604320a40117200963f`; root package `c83fecb7f9f7986b321114658ba3b8bc1082fe16`; prepared wrapper `prepare-overlay.sh` `71083923e86d9e5bcd5302150b0fbcee3bb7eafc`; build wrapper `build-production.sh` `79997771e9fabaa6cc5d892d2a0f099b94f7a5a9`; patched indexing test `fa314361cfca75509d6101d8584a5583b9fb2ef7`. The corresponding wrapper/test SHA-256s are recorded below and reproduce those Vercel file UIDs.

The v2 local validation ran Node `v22.23.5`, all 278 suite tests, typecheck, and the Next build. The Vercel preview is READY. Independent rendered QA passed: all 48 market routes have the expected card counts, unique headings, canonical/meta tags, and no transaction or contact controls; 3,013 cards were counted. Preview robots/sitemap behavior and protected review gates matched expectations. An offline same-deployment mobile replay of `/` and `/states` at 360×900 and 320×800 found no horizontal overflow or navigation overlap; all five navigation links and the brand fit. External assets were omitted, so the hero image was not verified. No production deployment or alias change was made.

## Reproducible wrapper delta

Apply the following unified diff to the exact California wrapper inputs identified above. It updates `overlay/scripts/prepare-overlay.sh` to copy all 48 state-market catalogs/pages/tests and `/states`, and updates `overlay/scripts/build-production.sh` to log and enforce Node 22 and run the 48 catalog tests, states index test, and cross-market consistency test. These are the exact uploaded wrapper files whose Vercel UIDs are listed above.

```diff
diff --git a/overlay/scripts/build-production.sh b/overlay/scripts/build-production.sh
index 81a03c2..22327b8 100644
--- a/overlay/scripts/build-production.sh
+++ b/overlay/scripts/build-production.sh
@@ -1,10 +1,11 @@
 #!/bin/sh
 set -eu
+node -e 'const actual=process.version; console.log("RYG_BUILD_NODE="+actual); if (process.versions.node.split(".")[0] !== "22") process.exit(1)'
 npm run test:dependencies
 npm run test:intel
 npm run test:mvp
 npm run test:launch
-node --test tests/california-public-catalog.test.mjs
+node --test tests/*-public-catalog.test.mjs tests/states-index.test.mjs tests/markets-consistency.test.mjs
 npm run typecheck
 node -e 'const p="./lib/trip-features/equipment.json",d=require(p);d.boat.splice(10,0,{brand:"River Wild",models:[],aliases:["River Wild Boats"],source:"https://www.riverwildboats.com/"});require("fs").writeFileSync(p,JSON.stringify(d))'
 npm run build
diff --git a/overlay/scripts/prepare-overlay.sh b/overlay/scripts/prepare-overlay.sh
index e81ac84..c62faab 100644
--- a/overlay/scripts/prepare-overlay.sh
+++ b/overlay/scripts/prepare-overlay.sh
@@ -1,13 +1,21 @@
 #!/bin/sh
 set -eu
-mkdir -p app/california scripts tests
+MARKETS="alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada new-hampshire new-jersey new-mexico new-york north-carolina north-dakota ohio oklahoma pennsylvania rhode-island south-carolina south-dakota tennessee texas utah vermont virginia west-virginia wisconsin wyoming"
+mkdir -p app/states lib scripts tests
+for market in $MARKETS; do
+  mkdir -p "app/$market"
+  cp "overlay/app/$market/page.tsx" "app/$market/page.tsx"
+  cp "overlay/app/$market/catalog.ts" "app/$market/catalog.ts"
+  cp "overlay/tests/$market-public-catalog.test.mjs" "tests/$market-public-catalog.test.mjs"
+done
+cp overlay/app/states/page.tsx app/states/page.tsx
+cp overlay/lib/markets.ts lib/markets.ts
+cp overlay/tests/states-index.test.mjs tests/states-index.test.mjs
+cp overlay/tests/markets-consistency.test.mjs tests/markets-consistency.test.mjs
 cp overlay/app/page.tsx app/page.tsx
 cp overlay/app/layout.tsx app/layout.tsx
 cp overlay/app/guides/page.tsx app/guides/page.tsx
 cp overlay/app/sitemap.ts app/sitemap.ts
-cp overlay/app/california/page.tsx app/california/page.tsx
-cp overlay/app/california/catalog.ts app/california/catalog.ts
 cp overlay/lib/canonical-share.ts lib/canonical-share.ts
 cp overlay/tests/public-indexing.test.mjs tests/public-indexing.test.mjs
-cp overlay/tests/california-public-catalog.test.mjs tests/california-public-catalog.test.mjs
 cp overlay/scripts/build-production.sh scripts/build-production.sh
```

Wrapper SHA-256s: `prepare-overlay.sh` `3cec4aa6a28e351f7a6827745ea089434338186893b4c3cbff68aabc6bf9c1bd`; `build-production.sh` `53d2a9c166bd4c862039118c3954685542c5479d16e0b8d925fbaef688a9e54a`. The public-indexing test SHA-256 is `d2f64854fa165b29bf84e5a6a4ab9e8983af3a51f961717b5dcf5d651e545803`.

### Uploaded source fingerprint check

The candidate upload includes the expected source-derived file IDs for the changed routes and test inputs: home `0ba2d8548a7038efaebc54aed754d4e5fdfc6aa8`; layout `ac2bf181338dc3234d34465f48f08e624254b729`; guides `116060de08c109806c27c3a4e1a90d131e190729`; canonical-share `de69eb8f036b35defdf274981f3a5d79ab1531b7`; public-indexing test `fa314361cfca75509d6101d8584a5583b9fb2ef7`; California catalog/page/test `b3324a695746c752aca765248f49f62200eca16d` / `1cb396b950d0e199768b18942c207f1b0b164faf` / `e1877eec13577939b5ef3bbfbcbd363b6fc534fc`. The wrapper delta embedded above has SHA-256 `020719891df86c28208cb148abaebe75aa4c5e0b32d5f667040cdb0f57723815`.


## Initial preview failure and correction

The earlier candidate `dpl_4NaDaLFNyQBWkp7k8pZLSUGCVy1m` failed before route generation with `missing_pages_app`. Its uploaded package/archive were the same as the successful build inputs, but Vercel ran the default `npm run vercel-build` / `next build` path and did not extract the archive or run the overlay preparation/build wrappers. The source root therefore had no `app/` directory. The corrected candidate passed the explicit per-deployment install/build commands recorded above, retained entrypoint `.`, and logged Node `v22.23.5`. This was corrected per-deployment configuration; project settings were not changed.
