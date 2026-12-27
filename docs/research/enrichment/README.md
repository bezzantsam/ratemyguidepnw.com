# Listing enrichment proposals

Offline research for thin Rate Your Guide listings. Output is a reviewable proposal only.

- Does not write to the production database, run migrations, or deploy.
- Does not modify `lib/` listing snapshots, Batch 13 files, Stripe, auth, or middleware.
- `publication_approved` stays false on every artifact.
- Unverified fields stay null. Every filled field needs confidence `0-1` and at least one source URL.

## Commands

```sh
python3 -m scripts.enrich baseline --write
python3 -m scripts.enrich select --state WA --limit 25
python3 -m scripts.enrich ingest --research docs/research/enrichment/research/batch-001.json
python3 -m scripts.enrich status
python3 -m scripts.enrich --check
python3 -m unittest tests.test_enrich_harness -v
```

Resume skips IDs already listed in `checkpoint.json`.

The ranked website-prospect list is written to `docs/research/enrichment/private/website-prospects.json`. That directory is gitignored and must not be committed.
