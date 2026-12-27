"""Select enrichment targets by state priority and missing-field count."""
from __future__ import annotations

from .listings import load_listings, missing_fields
from .schema import STATE_ORDER


def state_rank(state: str) -> tuple[int, str]:
    if state in STATE_ORDER:
        return (STATE_ORDER.index(state), state)
    return (len(STATE_ORDER), state)


def select_targets(
    listings: list[dict] | None = None,
    *,
    state: str | None = None,
    field: str | None = None,
    limit: int = 25,
    skip_ids: set[str] | None = None,
    include_held: bool = False,
) -> list[dict]:
    rows = listings if listings is not None else load_listings()
    skip_ids = skip_ids or set()
    selected = []
    for listing in rows:
        if listing["guide_id"] in skip_ids:
            continue
        if listing.get("held") and not include_held:
            continue
        if state and listing["state"] != state.upper() and listing["state_name"].casefold() != state.casefold():
            continue
        missing = missing_fields(listing)
        if field and field not in missing:
            continue
        if not missing:
            continue
        selected.append({**listing, "missing_fields": missing, "missing_count": len(missing)})
    selected.sort(key=lambda row: (state_rank(row["state"]), -row["missing_count"], row["guide_id"]))
    return selected[:limit]
