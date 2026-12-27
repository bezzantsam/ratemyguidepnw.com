"""Build unpublished proposal patches from reviewed research batches."""
from __future__ import annotations

import json
from pathlib import Path

from .listings import listings_by_id, load_listings
from .review import review_record
from .schema import FIELDS, validate_research_batch

ROOT = Path(__file__).resolve().parents[2]
ENRICH_DIR = ROOT / "docs/research/enrichment"
PROPOSAL_DIR = ENRICH_DIR / "proposals"


def build_proposal(research_payload: dict, listings: list[dict] | None = None) -> dict:
    batch = validate_research_batch(research_payload)
    index = listings_by_id(listings if listings is not None else load_listings())
    records = []
    unknown = []
    for research in batch["records"]:
        listing = index.get(research["guide_id"])
        if listing is None:
            unknown.append(research["guide_id"])
            continue
        reviewed = review_record(listing, research)
        additions = []
        conflicts = []
        unchanged = []
        for field in reviewed["fields"]:
            item = {
                "field": field["field"],
                "classification": field["classification"],
                "value": field.get("proposed"),
                "existing": field.get("existing"),
                "confidence": field.get("confidence"),
                "sources": field.get("sources") or [],
                "reason": field["reason"],
                "publication_approved": False,
            }
            if field["classification"] == "fill_empty":
                additions.append(item)
            elif field["classification"] == "conflicts_existing":
                conflicts.append(item)
            else:
                unchanged.append(item)
        records.append(
            {
                "guide_id": listing["guide_id"],
                "name": listing["name"],
                "business": listing.get("business"),
                "state": listing["state"],
                "publication_approved": False,
                "web_presence": research["web_presence"],
                "web_presence_sources": research["web_presence_sources"],
                "before": listing["existing"],
                "proposed_additions": additions,
                "conflicts": conflicts,
                "unchanged": unchanged,
                "notes": research.get("notes") or [],
            }
        )
    if unknown:
        raise ValueError("Unknown guide IDs: " + ", ".join(unknown))
    counts = {
        "records": len(records),
        "proposed_additions": sum(len(r["proposed_additions"]) for r in records),
        "conflicts": sum(len(r["conflicts"]) for r in records),
        "unchanged": sum(len(r["unchanged"]) for r in records),
        "fields_filled": {
            field: sum(
                1
                for record in records
                for item in record["proposed_additions"]
                if item["field"] == field
            )
            for field in FIELDS
        },
    }
    return {
        "schema_version": 1,
        "reviewed_on": batch["reviewed_on"],
        "batch_id": batch.get("batch_id"),
        "publication_approved": False,
        "records": records,
        "counts": counts,
        "limitations": [
            "Review proposal only; no publication authorization or live database mapping.",
            "Unverified fields remain null.",
            "Business offerings do not establish individual expertise or current license status.",
            "Descriptions are original summaries of cited public pages, not copied marketing copy.",
        ],
    }


def render_report(proposal: dict) -> str:
    counts = proposal["counts"]
    lines = [
        f"# Enrichment proposal {proposal.get('batch_id') or ''}".rstrip(),
        "",
        "Review-only snapshot. `publication_approved` is false for the batch and every record.",
        "",
        (
            f"Counts: {counts['records']} records; {counts['proposed_additions']} proposed additions; "
            f"{counts['conflicts']} conflicts; {counts['unchanged']} unchanged fields."
        ),
        "",
    ]
    for record in proposal["records"]:
        lines += [
            f"## {record['guide_id']} — {record['name']}",
            "",
            f"State: {record['state']}; web presence: `{record['web_presence']}`; publication approved: false.",
            "",
        ]
        for label, key in (
            ("Proposed additions", "proposed_additions"),
            ("Conflicts", "conflicts"),
            ("Unchanged", "unchanged"),
        ):
            lines.append(f"{label}:")
            if not record[key]:
                lines.append("- None.")
            for item in record[key]:
                source = (item.get("sources") or [{}])[0]
                url = source.get("url", "no new source")
                value = item.get("value")
                lines.append(
                    f"- `{item['field']}`: {json.dumps(value, ensure_ascii=False)} — {item['classification']} — {url}"
                )
            lines.append("")
        for note in record.get("notes") or []:
            lines.append(f"- Note: {note}")
        if record.get("notes"):
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def write_proposal(proposal: dict, *, batch_id: str, directory: Path | None = None) -> tuple[Path, Path]:
    directory = directory or PROPOSAL_DIR
    directory.mkdir(parents=True, exist_ok=True)
    json_path = directory / f"{batch_id}.json"
    report_path = directory / f"{batch_id}.md"
    json_path.write_text(json.dumps(proposal, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    report_path.write_text(render_report(proposal), encoding="utf-8")
    return json_path, report_path
