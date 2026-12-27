"""Compute listing completeness by state from published snapshots."""
from __future__ import annotations

from collections import defaultdict

from .listings import load_listings, missing_fields
from .schema import FIELDS, STATE_ORDER


def compute_baseline(listings: list[dict] | None = None) -> dict:
    rows = listings if listings is not None else load_listings()
    by_state: dict[str, dict] = {}
    totals = {field: 0 for field in FIELDS}
    for listing in rows:
        state = listing["state"]
        bucket = by_state.setdefault(
            state,
            {
                "state": state,
                "state_name": listing["state_name"],
                "listings": 0,
                "held": 0,
                "missing": {field: 0 for field in FIELDS},
            },
        )
        bucket["listings"] += 1
        if listing.get("held"):
            bucket["held"] += 1
        for field in missing_fields(listing):
            bucket["missing"][field] += 1
            totals[field] += 1
    states = []
    for state, bucket in by_state.items():
        n = bucket["listings"] or 1
        bucket["missing_pct"] = {field: round(100.0 * bucket["missing"][field] / n, 1) for field in FIELDS}
        states.append(bucket)
    states.sort(key=lambda row: (STATE_ORDER.index(row["state"]) if row["state"] in STATE_ORDER else 99, row["state"]))
    total_listings = len(rows)
    return {
        "schema_version": 1,
        "publication_approved": False,
        "listing_count": total_listings,
        "fields": list(FIELDS),
        "missing_totals": totals,
        "missing_pct_totals": {
            field: round(100.0 * totals[field] / (total_listings or 1), 1) for field in FIELDS
        },
        "states": states,
        "notes": [
            "Counts use published repository snapshots only; no database was queried.",
            "Washington and Oregon directory rows are separate from the 48-state national profile files.",
            "Phone and description are unpublished on current listings, so those fields start fully missing.",
            "Public-page claims and approved attributes count as existing species, waters, and trip types.",
            "Oregon registry websites count as existing website values even when the stored value lacks a scheme.",
            "National profile locations count as ports or towns; location text that names a waterbody also counts as waters.",
        ],
    }


def render_baseline(baseline: dict) -> str:
    lines = [
        "# Listing enrichment baseline",
        "",
        "Read-only completeness snapshot of published listing files. This is not a publication approval and does not change the live directory.",
        "",
        f"Listings counted: **{baseline['listing_count']}**.",
        "",
        "## Totals",
        "",
        "| Field | Missing | Percent missing |",
        "| --- | ---: | ---: |",
    ]
    for field in FIELDS:
        lines.append(
            f"| `{field}` | {baseline['missing_totals'][field]} | {baseline['missing_pct_totals'][field]}% |"
        )
    lines += [
        "",
        "## By state",
        "",
        "| State | Listings | website | phone | species | waters | locations | trip types | description |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in baseline["states"]:
        pct = row["missing_pct"]
        lines.append(
            "| {state} | {n} | {website}% | {phone}% | {species}% | {waters}% | {locations}% | {trips}% | {description}% |".format(
                state=row["state"],
                n=row["listings"],
                website=pct["website"],
                phone=pct["phone"],
                species=pct["advertised_species"],
                waters=pct["advertised_waters"],
                locations=pct["advertised_locations"],
                trips=pct["advertised_trip_types"],
                description=pct["description"],
            )
        )
    lines += ["", "## Notes", ""]
    for note in baseline["notes"]:
        lines.append(f"- {note}")
    lines.append("")
    return "\n".join(lines)
