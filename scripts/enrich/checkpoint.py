"""Checkpoint helpers so a later run can skip finished listing IDs."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHECKPOINT = ROOT / "docs/research/enrichment/checkpoint.json"


def empty_checkpoint() -> dict:
    return {
        "schema_version": 1,
        "publication_approved": False,
        "finished_ids": [],
        "batches": [],
        "stopped_at": None,
    }


def load_checkpoint(path: Path | None = None) -> dict:
    path = path or CHECKPOINT
    if not path.exists():
        return empty_checkpoint()
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("publication_approved") is not False:
        raise ValueError("Checkpoint publication_approved must remain false")
    data.setdefault("finished_ids", [])
    data.setdefault("batches", [])
    return data


def finished_ids(path: Path | None = None) -> set[str]:
    return set(load_checkpoint(path).get("finished_ids") or [])


def record_batch(checkpoint: dict, *, batch_id: str, guide_ids: list[str], reviewed_on: str) -> dict:
    finished = list(dict.fromkeys([*(checkpoint.get("finished_ids") or []), *guide_ids]))
    batches = [row for row in checkpoint.get("batches") or [] if row.get("batch_id") != batch_id]
    batches.append({"batch_id": batch_id, "reviewed_on": reviewed_on, "guide_ids": guide_ids, "count": len(guide_ids)})
    return {
        "schema_version": 1,
        "publication_approved": False,
        "finished_ids": finished,
        "batches": batches,
        "stopped_at": guide_ids[-1] if guide_ids else checkpoint.get("stopped_at"),
    }


def write_checkpoint(checkpoint: dict, path: Path | None = None) -> None:
    path = path or CHECKPOINT
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(checkpoint, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
