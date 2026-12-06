# National markets v4: reproducible release patch set

This note describes the six public-safe patches in this directory and the private input required to reconstruct the complete v4 candidate. The private input is intentionally not part of this repository. These artifacts are not a source archive and do not claim that the repository's `main` branch is the deployed application base.

## Source base and application order

- Base source archive: `01-source.tgz`, SHA-256 `4e97dd736065e5d7026953c47f31077b37cd18ea184b84dfa17c72e8d828abe3`; source commit `6fb33dffb4dd87c880b7a37f032eb97b5863200e`, tree `c0062e0196438a8ed8ef956a028b9d3947d8e1a5`.
- Reconstruct the existing California overlay from that archive using, in order: `ca-live-market-overlay-20261203.patch`, `ca-public-catalog-20261204.patch`, and `ca-public-catalog-fill-20261204.patch`.
- Apply the national patches from the reconstructed source root with `patch -p1`, in this order: `national-markets-v4-20261206-01-markets.patch`, `...-02-wiring.patch`, `...-03-california.patch`.
- The complete candidate then requires the owner-authorized, private index patch described below, followed by `...-06-guide-finder.patch`, `...-06b-guide-finder-tests.patch`, and `...-07-guide-finder-home.patch`. Patch 05 is withheld from this public repository because it contains private per-guide research classifications. Its expected SHA-256 is `24ee17feb008b93424454d692b53c6ea85539b13e9cb15b125e598b437ee20e6`. Obtain that exact patch through the separately authorized private channel; do not substitute a public or modified copy. Without it, the six public patches alone cannot produce the complete Guide Finder candidate.

## Public patch identities

| Patch | SHA-256 |
| --- | --- |
| `national-markets-v4-20261206-01-markets.patch` | `13170c71d707ebafde786b723d51f11b060ec2370ee37ed01bda63577b291a50` |
| `national-markets-v4-20261206-02-wiring.patch` | `cfd194595d3ddb7796e848a86695cf6858569a0093003958a2dfa92914ef802a` |
| `national-markets-v4-20261206-03-california.patch` | `9674fb87e99f8a22d5493541c218bb754b2934962f559564b2f1230d8945877f` |
| `national-markets-v4-20261206-06-guide-finder.patch` | `1e0ec7e19c8746c5a797f2da790c99f39bbe7b2a46eab2e1da085b68a5cef2c3` |
| `national-markets-v4-20261206-06b-guide-finder-tests.patch` | `b32d05bdd1b134a6d6eb6da536af4ca273f523e72302b416b264cf6093b14771` |
| `national-markets-v4-20261206-07-guide-finder-home.patch` | `0886537658efaf5ee4741929260dea369c24cec16057bac70b5f5fbcbb7e4e7c` |

The patches add 48 state market pages/catalogs, a state index, the generated California catalog, and a default-off server-backed Guide Finder. The Guide Finder result mapper returns only the public card fields required by the UI; the internal source index remains server-side. Its home panel is absent when the feature flag is unset, and its two routes return 404 when disabled.

## Reproducible build wrapper

The source-derived candidate uses the root upload wrapper with Node 22.x. Per-deployment install/build inputs that reproduced the application build were:

```sh
tar -xzf source.tgz -C . && sh overlay/scripts/prepare-overlay.sh && npm ci --no-audit --no-fund
bash scripts/build-production.sh
```

The root `package.json` upload declares `engines.node` as `22.x`. The project-level Node metadata was not changed. Build logs for the successful candidate reported Node `v22.23.5`.

The prepared `overlay/scripts/prepare-overlay.sh` must:

1. Copy the 48 market route, catalog, and per-market test files, plus `/states`, `lib/markets.ts`, and the market registry/consistency/link-destination tests.
2. Copy the v4 replacements for the home page, layout, `/guides`, canonical-share allowlist, public-indexing test, and generated California page/catalog/test.
3. Copy the Guide Finder page/API, UI components, server modules, and focused tests from patches 06 and 06b.
4. Copy the home mount and corresponding indexing-test allowlist change from patch 07.
5. Copy the exact private index from patch 05 only in the private build input. It is not embedded in these public patches or this note.

The prepared `overlay/scripts/build-production.sh` must log and enforce Node major version 22, retain the existing dependency/intel/MVP/launch checks and build-time River Wild insertion, run the 48 catalog tests plus state-index, consistency, and link-destination tests, then typecheck and build. The separate Guide Finder runner uses `guide-finder/check/run.sh`; the market glob does not run those TypeScript tests. No `app/states/layout.tsx` is part of the overlay.

The v4 wrapper is reconstructed from the existing California wrapper patch plus the v4 instructions above; the wrapper files are not represented as an additional patch in this release set. The prepared wrapper files used for the source-derived candidate had SHA-256 `prepare-overlay.sh` `73687a4d78504d769ba0f723a1b238fabd2a7440dbe4dbdbea789be399298851` and `build-production.sh` `4f8b97f1c64a32f756e16f3922679d7e89e8030fbe330b5374a253d7b324b7fb`. Final source-derived build inputs should be hash-checked against the v4 candidate receipts before use.

## Validation and factual limits

The v4 artifact manifest records 48 markets, 3,610 cards, 4,030 links, and zero transaction/contact-destination guard matches. The v4 local preparation reported 102 market/index/link tests, 41 generator tests, and 68 Guide Finder tests passing. These checks do not establish operator authority, commercial clearance, traffic, or revenue.

The flag-off source-derived preview was `dpl_D4gNqv6VEcjFyyRHHGnKdPRL1NwT`, [https://ratemyguidepnw-q427al481-bezzantsams-projects.vercel.app](https://ratemyguidepnw-q427al481-bezzantsams-projects.vercel.app). It was READY with `target: null` and no aliases. Independent rendered QA passed all 48 market routes: 3,610/3,610 cards and 4,030/4,030 card-link occurrences matched; seven additional home/guide links also passed the transaction-destination check. With the Guide Finder flag unset, `GET /guide-finder` and `POST /api/guide-finder` returned 404. Guide Finder local tests passed 68/68. No production promotion, alias assignment, or project-setting change occurred. The candidate is the QA preview; any automatic Git branch preview is a separate deployment and was not included in this QA.

For the default-off A build, a read-only audit of the completed local Next output found no internal source-classification data in 114 static JavaScript chunks (1,615,683 bytes), 69 prerendered HTML files (10,863,277 bytes), or 69 RSC files (6,500,660 bytes). With the feature flag unset, the home prerender contains no Guide Finder panel. A local Node 22.23.5 server returned 404 for `GET /guide-finder` and `POST /api/guide-finder`; both responses had no internal index strings. These checks are local outputs, not browser QA of a hosted A deployment.

B remains local-only in this package. The authenticated deployment connector available for the check did not expose per-deployment build/runtime environment fields, and no Vercel CLI was available locally. No project environment setting was changed and no real salt or provider key was used. Local search harness results used a synthetic test-only salt with network egress stubbed: the five requested searches returned deterministic top-three cards; a nonsense query returned no match; provider/model/fetch call counts were zero; and a local two-request limit returned `200, 200, 429`. These checks do not establish hosted flag behavior, model quality, external link liveness, or provider cost.

A privacy scan of the six public patch sources found no private research content. Patch 05 and its per-guide research classifications remain private and are not present in this release branch.
