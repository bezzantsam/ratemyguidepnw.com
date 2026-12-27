"""Load published listing snapshots without writing to app data or a database."""
from __future__ import annotations

import json
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WATER_HINTS = (
    "river",
    "lake",
    "bay",
    "sound",
    "creek",
    "reservoir",
    "harbor",
    "harbour",
    "strait",
    "inlet",
    "channel",
    "delta",
    "slough",
    "fork",
    "ocean",
    "gulf",
    "sea",
    "lagoon",
    "pond",
    "brook",
    "stream",
    "falls",
    "narrows",
    "passage",
    "canal",
    "fjord",
    "arm",
)


def _read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _norm_key_part(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).strip().lower().split())


def washington_source_key(row: dict) -> str:
    return json.dumps(
        [_norm_key_part(row["name"]), _norm_key_part(row.get("business") or ""), _norm_key_part(row["source"])],
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _looks_like_water(value: str) -> bool:
    lowered = value.casefold()
    return any(hint in lowered for hint in WATER_HINTS)


def _empty_existing() -> dict:
    return {
        "website": None,
        "phone": None,
        "advertised_species": [],
        "advertised_waters": [],
        "advertised_locations": [],
        "advertised_trip_types": [],
        "description": None,
    }


def _add_unique(target: list[str], values) -> None:
    seen = {item.casefold() for item in target}
    for value in values or []:
        if isinstance(value, str) and value.strip() and value.casefold() not in seen:
            target.append(value.strip())
            seen.add(value.casefold())


def load_listings(root: Path | None = None) -> list[dict]:
    root = root or ROOT
    claims = {row["guide_id"]: row for row in _read(root / "lib/guide-public-page-claims.json")}
    attrs_by: dict[str, list] = {}
    for row in _read(root / "lib/approved-guide-attributes.json"):
        attrs_by.setdefault(row["guide_id"], []).append(row)
    enrichment = _read(root / "lib/guide-enrichment.json")
    holds = {row["guide_id"] for row in _read(root / "lib/guide-evidence-holds.json")["held_guides"]}
    listings: list[dict] = []

    raw_wa = _read(root / "lib/washington-raw.json")
    wa_ids = _read(root / "lib/washington-stable-ids.json")
    held_wa_keys = {
        '["daniel benowitz","phd guide service","wsga"]',
        '["jeffrey keightley sr.","astoria fishing","wsga"]',
        '["marc bush","twisted waters guide service","wsga"]',
        '["nicholas ney","neys fishing adventures","wsga"]',
        '["tony fisher","fishers catch outfitters","wsga/local"]',
    }
    for row in raw_wa:
        key = washington_source_key(row)
        guide_id = wa_ids.get(key)
        if not guide_id or key in held_wa_keys:
            continue
        existing = _empty_existing()
        if row.get("notes"):
            _add_unique(existing["advertised_locations"], [row["notes"]])
        claim = claims.get(guide_id)
        if claim:
            _add_unique(existing["advertised_species"], claim.get("species"))
            _add_unique(existing["advertised_waters"], claim.get("waters"))
        for attr in attrs_by.get(guide_id, []):
            if attr.get("kind") == "species":
                _add_unique(existing["advertised_species"], [attr["value"]])
            elif attr.get("kind") == "trip_type":
                _add_unique(existing["advertised_trip_types"], [attr["value"]])
            water = (attr.get("relationship") or {}).get("waterway")
            if water:
                _add_unique(existing["advertised_waters"], [water])
        listings.append(
            {
                "guide_id": guide_id,
                "name": row["name"],
                "business": row.get("business"),
                "state": "WA",
                "state_name": "Washington",
                "source": row.get("source"),
                "held": guide_id in holds,
                "existing": existing,
            }
        )

    for row in _read(root / "lib/oregon-guides.json"):
        guide_id = row["registration"]
        existing = _empty_existing()
        website = row.get("website")
        if isinstance(website, str) and website.strip():
            existing["website"] = website.strip()
        claim = claims.get(guide_id)
        if claim:
            _add_unique(existing["advertised_species"], claim.get("species"))
            _add_unique(existing["advertised_waters"], claim.get("waters"))
        extra = enrichment.get(guide_id) or {}
        _add_unique(existing["advertised_waters"], [w.get("name") for w in extra.get("advertisedWaters") or []])
        details = extra.get("listingDetails") or {}
        for trip in details.get("trips") or []:
            facts = trip.get("facts") or {}
            _add_unique(existing["advertised_waters"], facts.get("waters"))
            _add_unique(existing["advertised_locations"], facts.get("departurePorts"))
        for attr in attrs_by.get(guide_id, []):
            if attr.get("kind") == "species":
                _add_unique(existing["advertised_species"], [attr["value"]])
            elif attr.get("kind") == "trip_type":
                _add_unique(existing["advertised_trip_types"], [attr["value"]])
            water = (attr.get("relationship") or {}).get("waterway")
            if water:
                _add_unique(existing["advertised_waters"], [water])
        listings.append(
            {
                "guide_id": guide_id,
                "name": row["name"],
                "business": row.get("business"),
                "state": "OR",
                "state_name": "Oregon",
                "source": "Oregon registry",
                "held": guide_id in holds,
                "existing": existing,
                "areas": row.get("areas") or [],
            }
        )

    data_dir = root / "lib/national-profiles/data"
    for path in sorted(data_dir.glob("*.json")):
        payload = _read(path)
        state_name = payload["state"]
        abbr = _state_abbr(state_name, payload.get("slug") or path.stem)
        if abbr in {"WA", "OR"}:
            continue
        for profile in payload["profiles"]:
            existing = _empty_existing()
            official = next((s.get("url") for s in profile.get("sources") or [] if s.get("kind") == "official"), None)
            if official:
                existing["website"] = official
            _add_unique(existing["advertised_species"], profile.get("species"))
            locations = [loc.get("value") for loc in profile.get("locations") or [] if loc.get("value")]
            _add_unique(existing["advertised_locations"], locations)
            _add_unique(existing["advertised_waters"], [value for value in locations if _looks_like_water(value)])
            listings.append(
                {
                    "guide_id": profile["id"],
                    "name": profile["name"],
                    "business": profile["name"],
                    "state": abbr,
                    "state_name": state_name,
                    "source": "national profile",
                    "held": profile["id"] in holds,
                    "existing": existing,
                    "sources": profile.get("sources") or [],
                    "thin": bool(profile.get("thin")),
                }
            )
    return listings


STATE_ABBR = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
    "colorado": "CO", "connecticut": "CT", "delaware": "DE", "florida": "FL", "georgia": "GA",
    "hawaii": "HI", "idaho": "ID", "illinois": "IL", "indiana": "IN", "iowa": "IA",
    "kansas": "KS", "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
    "massachusetts": "MA", "michigan": "MI", "minnesota": "MN", "mississippi": "MS",
    "missouri": "MO", "montana": "MT", "nebraska": "NE", "nevada": "NV", "new hampshire": "NH",
    "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC",
    "north dakota": "ND", "ohio": "OH", "oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA",
    "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", "tennessee": "TN",
    "texas": "TX", "utah": "UT", "vermont": "VT", "virginia": "VA", "washington": "WA",
    "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
}


def _state_abbr(state_name: str, slug: str) -> str:
    return STATE_ABBR.get(state_name.casefold()) or STATE_ABBR.get(slug.replace("-", " ")) or slug.upper()[:2]


def missing_fields(listing: dict) -> list[str]:
    existing = listing["existing"]
    missing = []
    if not existing.get("website"):
        missing.append("website")
    if not existing.get("phone"):
        missing.append("phone")
    if not existing.get("advertised_species"):
        missing.append("advertised_species")
    if not existing.get("advertised_waters"):
        missing.append("advertised_waters")
    if not existing.get("advertised_locations"):
        missing.append("advertised_locations")
    if not existing.get("advertised_trip_types"):
        missing.append("advertised_trip_types")
    if not existing.get("description"):
        missing.append("description")
    return missing


def listings_by_id(listings: list[dict] | None = None) -> dict[str, dict]:
    rows = listings if listings is not None else load_listings()
    return {row["guide_id"]: row for row in rows}
