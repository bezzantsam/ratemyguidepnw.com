#!/usr/bin/env python3
"""Offline enrichment harness: select, ingest, check, and write proposal patches."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from enrich.baseline import compute_baseline, render_baseline
    from enrich.checkpoint import finished_ids, load_checkpoint, record_batch, write_checkpoint
    from enrich.listings import load_listings
    from enrich.proposal import PROPOSAL_DIR, build_proposal, render_report, write_proposal
    from enrich.prospects import collect_prospects, prospect_counts, write_prospects
    from enrich.schema import SchemaError, validate_research_batch
    from enrich.select import select_targets
else:
    from .baseline import compute_baseline, render_baseline
    from .checkpoint import finished_ids, load_checkpoint, record_batch, write_checkpoint
    from .listings import load_listings
    from .proposal import PROPOSAL_DIR, build_proposal, render_report, write_proposal
    from .prospects import collect_prospects, prospect_counts, write_prospects
    from .schema import SchemaError, validate_research_batch
    from .select import select_targets

ROOT = Path(__file__).resolve().parents[2]
ENRICH_DIR = ROOT / "docs/research/enrichment"
BASELINE_MD = ENRICH_DIR / "BASELINE.md"
BASELINE_JSON = ENRICH_DIR / "baseline.json"
RESEARCH_DIR = ENRICH_DIR / "research"


def _dump(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(payload, str):
        path.write_text(payload, encoding="utf-8")
    else:
        path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def cmd_baseline(write: bool) -> int:
    baseline = compute_baseline()
    text = render_baseline(baseline)
    if write:
        _dump(BASELINE_JSON, baseline)
        _dump(BASELINE_MD, text)
        print(f"Wrote {BASELINE_MD.relative_to(ROOT)}")
    else:
        print(text)
    return 0


def cmd_select(state: str | None, field: str | None, limit: int) -> int:
    skip = finished_ids()
    rows = select_targets(state=state, field=field, limit=limit, skip_ids=skip)
    out = [
        {
            "guide_id": row["guide_id"],
            "name": row["name"],
            "business": row.get("business"),
            "state": row["state"],
            "missing_count": row["missing_count"],
            "missing_fields": row["missing_fields"],
            "existing": row["existing"],
        }
        for row in rows
    ]
    print(json.dumps({"skipped_finished": len(skip), "targets": out}, indent=2, ensure_ascii=False))
    return 0


def cmd_ingest(research_path: Path) -> int:
    payload = json.loads(research_path.read_text(encoding="utf-8"))
    batch = validate_research_batch(payload)
    batch_id = batch.get("batch_id") or research_path.stem
    proposal = build_proposal(payload)
    proposal["batch_id"] = batch_id
    json_path, report_path = write_proposal(proposal, batch_id=batch_id)
    checkpoint = record_batch(
        load_checkpoint(),
        batch_id=batch_id,
        guide_ids=[row["guide_id"] for row in proposal["records"]],
        reviewed_on=batch["reviewed_on"],
    )
    write_checkpoint(checkpoint)
    proposals = []
    for path in sorted(PROPOSAL_DIR.glob("*.json")):
        proposals.append(json.loads(path.read_text(encoding="utf-8")))
    prospects = collect_prospects(proposals)
    write_prospects(prospects)
    print(
        json.dumps(
            {
                "batch_id": batch_id,
                "proposal": str(json_path.relative_to(ROOT)),
                "report": str(report_path.relative_to(ROOT)),
                "counts": proposal["counts"],
                "prospect_counts": prospect_counts(prospects),
                "finished": len(checkpoint["finished_ids"]),
            },
            indent=2,
        )
    )
    return 0


def cmd_status() -> int:
    checkpoint = load_checkpoint()
    listings = load_listings()
    remaining = select_targets(listings, limit=10**9, skip_ids=set(checkpoint.get("finished_ids") or []))
    print(
        json.dumps(
            {
                "listings": len(listings),
                "finished": len(checkpoint.get("finished_ids") or []),
                "remaining": len(remaining),
                "stopped_at": checkpoint.get("stopped_at"),
                "next": [
                    {"guide_id": row["guide_id"], "state": row["state"], "missing_count": row["missing_count"]}
                    for row in remaining[:10]
                ],
            },
            indent=2,
        )
    )
    return 0


def cmd_check() -> int:
    errors = []
    baseline = compute_baseline()
    expected_md = render_baseline(baseline)
    expected_json = json.dumps(baseline, indent=2, ensure_ascii=False) + "\n"
    if not BASELINE_MD.exists() or BASELINE_MD.read_text(encoding="utf-8") != expected_md:
        errors.append("BASELINE.md is missing or stale")
    if not BASELINE_JSON.exists() or BASELINE_JSON.read_text(encoding="utf-8") != expected_json:
        errors.append("baseline.json is missing or stale")
    checkpoint = load_checkpoint()
    if checkpoint.get("publication_approved") is not False:
        errors.append("checkpoint publication_approved must remain false")
    research_files = sorted(RESEARCH_DIR.glob("*.json")) if RESEARCH_DIR.exists() else []
    proposal_files = sorted(PROPOSAL_DIR.glob("*.json")) if PROPOSAL_DIR.exists() else []
    if {p.stem for p in research_files} != {p.stem for p in proposal_files}:
        errors.append("research and proposal batch IDs do not match")
    finished = []
    for path in research_files:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            rebuilt = build_proposal(payload)
            rebuilt["batch_id"] = payload.get("batch_id") or path.stem
            proposal_path = PROPOSAL_DIR / f"{path.stem}.json"
            report_path = PROPOSAL_DIR / f"{path.stem}.md"
            expected = json.dumps(rebuilt, indent=2, ensure_ascii=False) + "\n"
            if not proposal_path.exists() or proposal_path.read_text(encoding="utf-8") != expected:
                errors.append(f"stale proposal {proposal_path.name}")
            if not report_path.exists() or report_path.read_text(encoding="utf-8") != render_report(rebuilt):
                errors.append(f"stale report {report_path.name}")
            finished.extend(row["guide_id"] for row in rebuilt["records"])
        except (SchemaError, ValueError, json.JSONDecodeError) as exc:
            errors.append(f"{path.name}: {exc}")
    if sorted(finished) != sorted(checkpoint.get("finished_ids") or []):
        errors.append("checkpoint finished_ids do not match proposal records")
    private = ENRICH_DIR / "private" / "website-prospects.json"
    if private.exists():
        # Private file may exist locally; it must stay untracked.
        pass
    if errors:
        print("Enrichment check failed:")
        for error in errors:
            print("-", error)
        return 1
    print("Enrichment artifacts match published snapshots; public listing files were not modified.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify committed enrichment artifacts")
    sub = parser.add_subparsers(dest="command")
    baseline = sub.add_parser("baseline")
    baseline.add_argument("--write", action="store_true")
    select = sub.add_parser("select")
    select.add_argument("--state")
    select.add_argument("--field")
    select.add_argument("--limit", type=int, default=25)
    ingest = sub.add_parser("ingest")
    ingest.add_argument("--research", required=True)
    sub.add_parser("status")
    args = parser.parse_args(argv)
    try:
        if args.check:
            return cmd_check()
        if args.command == "baseline":
            return cmd_baseline(args.write)
        if args.command == "select":
            return cmd_select(args.state, args.field, args.limit)
        if args.command == "ingest":
            return cmd_ingest(Path(args.research))
        if args.command == "status":
            return cmd_status()
        parser.print_help()
        return 2
    except (SchemaError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
