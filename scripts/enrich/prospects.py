"""Write a gitignored website-prospect list. Never commit names, phones, or URLs."""
from __future__ import annotations

import json
from pathlib import Path

from .schema import PROSPECT_TIERS

ROOT = Path(__file__).resolve().parents[2]
PRIVATE_DIR = ROOT / "docs/research/enrichment/private"
PROSPECTS_PATH = PRIVATE_DIR / "website-prospects.json"


def collect_prospects(proposals: list[dict]) -> list[dict]:
    rows = []
    seen = set()
    for proposal in proposals:
        for record in proposal.get("records") or []:
            presence = record.get("web_presence")
            if presence not in PROSPECT_TIERS:
                continue
            guide_id = record["guide_id"]
            if guide_id in seen:
                continue
            seen.add(guide_id)
            phone = None
            for item in (record.get("proposed_additions") or []) + (record.get("unchanged") or []):
                if item.get("field") == "phone" and item.get("value"):
                    phone = item["value"]
                    break
            if phone is None:
                phone = (record.get("before") or {}).get("phone")
            rows.append(
                {
                    "guide_id": guide_id,
                    "name": record.get("name"),
                    "state": record.get("state"),
                    "verified_phone": phone,
                    "url_status": presence,
                    "rank_tier": PROSPECT_TIERS.index(presence),
                }
            )
    rows.sort(key=lambda row: (row["rank_tier"], row["state"] or "", row["name"] or "", row["guide_id"]))
    for index, row in enumerate(rows, start=1):
        row["rank"] = index
        del row["rank_tier"]
    return rows


def prospect_counts(rows: list[dict]) -> dict:
    counts = {tier: 0 for tier in PROSPECT_TIERS}
    for row in rows:
        counts[row["url_status"]] = counts.get(row["url_status"], 0) + 1
    counts["total"] = len(rows)
    return counts


def write_prospects(rows: list[dict], path: Path | None = None) -> Path:
    path = path or PROSPECTS_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": 1,
        "publication_approved": False,
        "note": "Private ranked website-prospect list. Do not commit.",
        "counts": prospect_counts(rows),
        "records": rows,
    }
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path
