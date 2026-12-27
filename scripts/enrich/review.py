"""Classify researched fields against the current published listing snapshot."""
from __future__ import annotations

from .schema import FIELDS, LIST_FIELDS, REVIEW_CLASSES, norm


def _as_list(value) -> list[str]:
    if value in (None, "", []):
        return []
    if isinstance(value, list):
        return [str(v) for v in value if str(v).strip()]
    return [str(value)]


def classify_field(field: str, existing_value, proposed_claim) -> dict:
    existing_list = _as_list(existing_value)
    if proposed_claim is None:
        return {
            "field": field,
            "classification": "unchanged",
            "existing": existing_value if existing_value not in ("", []) else None,
            "proposed": None,
            "reason": "No verified value proposed.",
        }
    proposed_value = proposed_claim["value"]
    proposed_list = _as_list(proposed_value)
    existing_keys = {norm(v) for v in existing_list}
    proposed_keys = {norm(v) for v in proposed_list}
    if not existing_list:
        classification = "fill_empty"
        reason = "Published listing has no value for this field."
    elif field in LIST_FIELDS:
        if proposed_keys <= existing_keys:
            classification = "unchanged"
            reason = "Proposed values are already present on the listing."
        elif existing_keys <= proposed_keys:
            classification = "fill_empty"
            reason = "Proposed list keeps existing values and adds verified values."
        else:
            classification = "conflicts_existing"
            reason = "Proposed list does not match the published values."
    elif existing_keys == proposed_keys:
        classification = "unchanged"
        reason = "Proposed value matches the published listing."
    else:
        classification = "conflicts_existing"
        reason = "Proposed value differs from the published listing."
    if classification not in REVIEW_CLASSES:
        raise ValueError(classification)
    return {
        "field": field,
        "classification": classification,
        "existing": existing_value if existing_value not in ("", []) else None,
        "proposed": proposed_value,
        "confidence": proposed_claim.get("confidence"),
        "sources": proposed_claim.get("sources"),
        "reason": reason,
    }


def review_record(listing: dict, research: dict) -> dict:
    fields = []
    for field in FIELDS:
        fields.append(classify_field(field, listing["existing"].get(field), research["fields"].get(field)))
    return {
        "guide_id": listing["guide_id"],
        "name": listing["name"],
        "business": listing.get("business"),
        "state": listing["state"],
        "publication_approved": False,
        "web_presence": research["web_presence"],
        "web_presence_sources": research["web_presence_sources"],
        "fields": fields,
        "notes": research.get("notes") or [],
        "counts": {
            "fill_empty": sum(1 for item in fields if item["classification"] == "fill_empty"),
            "conflicts_existing": sum(1 for item in fields if item["classification"] == "conflicts_existing"),
            "unchanged": sum(1 for item in fields if item["classification"] == "unchanged"),
        },
    }
