# Rate Your Guide

**Live at [rateyourguide.com](https://rateyourguide.com).** An independent directory of 9,000+ fishing guide and charter listings across all 50 states, with angler reviews and an AI assistant that answers questions from the published listings.

Built with Next.js (App Router), React, TypeScript and PostgreSQL (Supabase), and hosted on Vercel.

## What it does

- **Search and browse** by state, area, water, species or guide name.
- **Guide profiles** that link to the source behind each listing.
- **Angler reviews** in a public feed and on guide profiles.
- **Listing claims.** Guides can ask to claim their free listing, and each request is reviewed before it is approved.
- **Guide Finder**, an AI assistant that takes plain-language questions.

Listings come from public sources. They are not live license checks, endorsements or proof of availability.

## How the AI assistant works

The code is in `lib/guide-finder/`, and the API route is `app/api/guide-finder/`.

1. **Search runs first.** Ordinary code searches the listings and gives the model the matching rows.
2. **The model answers or refines.** It can call search tools for a limited number of rounds, and the answer streams to the browser.
3. **Code builds every listing card.** The model can only cite rows retrieved for that question.
4. **An output guard checks the text.** It removes links, contact details, prices and citations that do not match a retrieved listing.
5. **Limits are enforced on the server.** There are per-visitor and site-wide rate limits, daily and monthly spending limits, and a kill switch. When the model is unavailable or a limit is reached, visitors get plain search instead.

The evaluation questions are in `eval/guide-finder/`, including a 300-question set. Defects found by that evaluation have regression tests in `tests/guide-finder/eval-fixes.test.ts`.

## Run it locally

Use **Node 22.x** (see `.nvmrc`).

```sh
npm run verify:dependencies
npm ci --no-audit --no-fund
npm run dev
```

The AI assistant, sign-in, reviews and claims need server settings that are not in this repository. The assistant is off by default. Never commit credentials here.

## Tests

```sh
npm run check              # dependency, data, directory and launch tests, type check, production build
npm run test:guide-finder  # AI assistant tests
npm run test:isolation     # browser test isolation
```

GitHub Actions runs the site build workflow on pull requests and on pushes to `main`.

## Project layout

| Path | Contents |
| --- | --- |
| `app/` | Pages and API routes |
| `components/` | Interface components |
| `lib/` | Search, listings, assistant and shared logic |
| `data/` | Public-source listing and research data |
| `eval/` | AI assistant evaluation questions |
| `tests/` | Automated tests |
| `docs/` | Design notes, data contracts and QA records |

## Releases

Pushing to `main` does not deploy the site. Production releases are packaged, checked and approved separately. Some documents in `docs/` describe earlier stages of the project.

## Fishery research

The `/intel` pages, their public-source data and their checks are a separate Chinook salmon research project kept in this repository. See `docs/chinook-intel-integration.md` and `docs/chinook-2026-source-audit.md`.
