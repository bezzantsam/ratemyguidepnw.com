"""Field names, source types, and strict validation for enrichment proposals."""
from __future__ import annotations

from datetime import date
from urllib.parse import urlsplit

FIELDS = (
    "website",
    "phone",
    "advertised_species",
    "advertised_waters",
    "advertised_locations",
    "advertised_trip_types",
    "description",
)
LIST_FIELDS = {
    "advertised_species",
    "advertised_waters",
    "advertised_locations",
    "advertised_trip_types",
}
SCALAR_FIELDS = {"website", "phone", "description"}
WEB_PRESENCE = (
    "no_website",
    "social_only",
    "broken_or_dead",
    "http_or_dated",
    "solid_site",
)
SOURCE_TYPES = (
    "operator_site",
    "state_licensing",
    "official_business_listing",
    "industry_directory",
    "tourism_directory",
    "marketplace",
    "third_party_directory",
    "agency_directory",
)
REVIEW_CLASSES = ("fill_empty", "conflicts_existing", "unchanged")
PROSPECT_TIERS = ("no_website", "social_only", "broken_or_dead")
STATE_ORDER = (
    "WA",
    "OR",
    "ID",
    "AK",
    "CA",
    "MT",
)
HYPE_MARKERS = (
    "best",
    "world-class",
    "world class",
    "unforgettable",
    "amazing",
    "incredible",
    "premier",
    "top-rated",
    "top rated",
    "#1",
    "guarantee",
    "guaranteed",
)


class SchemaError(ValueError):
    """Raised when a research or proposal record fails validation."""


def norm(value: str) -> str:
    return " ".join(value.casefold().split())


def valid_http_url(value: object, *, https_only: bool = False) -> bool:
    if not isinstance(value, str) or not value.strip() or any(c.isspace() for c in value):
        return False
    try:
        parsed = urlsplit(value)
    except (TypeError, ValueError):
        return False
    if parsed.username or parsed.password or not parsed.hostname:
        return False
    if https_only:
        return parsed.scheme == "https"
    return parsed.scheme in {"http", "https"}


def valid_phone(value: object) -> bool:
    if not isinstance(value, str):
        return False
    digits = "".join(c for c in value if c.isdigit())
    return 10 <= len(digits) <= 15 and not any(c.isalpha() for c in value)


def sentence_count(text: str) -> int:
    parts = [p.strip() for p in text.replace("!", ".").replace("?", ".").split(".") if p.strip()]
    return len(parts)


def validate_source(source: object, *, field: str) -> dict:
    if not isinstance(source, dict):
        raise SchemaError(f"{field}: source must be an object")
    url = source.get("url")
    if not valid_http_url(url):
        raise SchemaError(f"{field}: source URL must be http(s) without credentials")
    source_type = source.get("source_type")
    if source_type not in SOURCE_TYPES:
        raise SchemaError(f"{field}: unsupported source_type {source_type!r}")
    locator = source.get("locator")
    if not isinstance(locator, str) or not locator.strip():
        raise SchemaError(f"{field}: source locator is required")
    reviewed_on = source.get("reviewed_on")
    try:
        date.fromisoformat(reviewed_on)
    except (TypeError, ValueError):
        raise SchemaError(f"{field}: source reviewed_on must be YYYY-MM-DD") from None
    return {
        "url": url,
        "source_type": source_type,
        "locator": locator.strip(),
        "reviewed_on": reviewed_on,
    }


def _validate_confidence(value: object, *, field: str) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise SchemaError(f"{field}: confidence must be a number from 0 to 1")
    confidence = float(value)
    if confidence < 0 or confidence > 1:
        raise SchemaError(f"{field}: confidence must be a number from 0 to 1")
    return confidence


def validate_field_claim(field: str, claim: object) -> dict | None:
    """Return a normalized claim, or None when the field is left unverified."""
    if field not in FIELDS:
        raise SchemaError(f"Unknown field {field}")
    if claim is None:
        return None
    if not isinstance(claim, dict):
        raise SchemaError(f"{field}: claim must be an object or null")
    if claim.get("value") in (None, "", []):
        return None
    confidence = _validate_confidence(claim.get("confidence"), field=field)
    sources = claim.get("sources")
    if not isinstance(sources, list) or not sources:
        raise SchemaError(f"{field}: at least one source URL is required")
    normalized_sources = [validate_source(item, field=field) for item in sources]
    value = claim["value"]
    if field in LIST_FIELDS:
        if not isinstance(value, list) or any(not isinstance(v, str) or not v.strip() for v in value):
            raise SchemaError(f"{field}: value must be a list of nonempty strings")
        cleaned = []
        seen = set()
        for item in value:
            key = norm(item)
            if key not in seen:
                cleaned.append(item.strip())
                seen.add(key)
        value = cleaned
    elif field == "website":
        if not valid_http_url(value):
            raise SchemaError("website: value must be an http(s) URL")
        value = value.strip()
    elif field == "phone":
        if not valid_phone(value):
            raise SchemaError("phone: value must be a verified phone number")
        value = value.strip()
    elif field == "description":
        if not isinstance(value, str) or not value.strip():
            raise SchemaError("description: value must be nonempty text")
        text = " ".join(value.split())
        count = sentence_count(text)
        if count < 2 or count > 3:
            raise SchemaError("description: must be 2-3 sentences")
        lowered = text.casefold()
        if any(marker in lowered for marker in HYPE_MARKERS):
            raise SchemaError("description: hype language is not allowed")
        if "http://" in lowered or "https://" in lowered or "@" in text:
            raise SchemaError("description: must not include URLs or emails")
        value = text
    return {
        "value": value,
        "confidence": confidence,
        "sources": normalized_sources,
    }


def validate_research_record(record: object) -> dict:
    if not isinstance(record, dict):
        raise SchemaError("Research record must be an object")
    guide_id = record.get("guide_id")
    if not isinstance(guide_id, str) or not guide_id.strip():
        raise SchemaError("guide_id is required")
    if record.get("publication_approved") is not False:
        raise SchemaError(f"{guide_id}: publication_approved must remain false")
    presence = record.get("web_presence")
    if presence not in WEB_PRESENCE:
        raise SchemaError(f"{guide_id}: web_presence must be one of {WEB_PRESENCE}")
    presence_sources = record.get("web_presence_sources")
    if not isinstance(presence_sources, list) or not presence_sources:
        raise SchemaError(f"{guide_id}: web_presence needs at least one source URL")
    normalized_presence_sources = [
        validate_source(item, field=f"{guide_id}.web_presence") for item in presence_sources
    ]
    fields_in = record.get("fields")
    if not isinstance(fields_in, dict):
        raise SchemaError(f"{guide_id}: fields object is required")
    unknown = set(fields_in) - set(FIELDS)
    if unknown:
        raise SchemaError(f"{guide_id}: unknown fields {sorted(unknown)}")
    fields = {field: validate_field_claim(field, fields_in.get(field)) for field in FIELDS}
    notes = record.get("notes") or []
    if not isinstance(notes, list) or any(not isinstance(n, str) for n in notes):
        raise SchemaError(f"{guide_id}: notes must be a list of strings")
    return {
        "guide_id": guide_id.strip(),
        "name": record.get("name"),
        "state": record.get("state"),
        "publication_approved": False,
        "web_presence": presence,
        "web_presence_sources": normalized_presence_sources,
        "fields": fields,
        "notes": notes,
        "research_status": record.get("research_status") or "reviewed",
    }


def validate_research_batch(payload: object) -> dict:
    if not isinstance(payload, dict):
        raise SchemaError("Research batch must be an object")
    if payload.get("schema_version") != 1:
        raise SchemaError("schema_version must be 1")
    if payload.get("publication_approved") is not False:
        raise SchemaError("Batch publication_approved must remain false")
    try:
        date.fromisoformat(payload.get("reviewed_on"))
    except (TypeError, ValueError):
        raise SchemaError("reviewed_on must be YYYY-MM-DD") from None
    records = payload.get("records")
    if not isinstance(records, list) or not records:
        raise SchemaError("records must be a nonempty list")
    seen = set()
    normalized = []
    for record in records:
        item = validate_research_record(record)
        if item["guide_id"] in seen:
            raise SchemaError(f"Duplicate guide_id {item['guide_id']}")
        seen.add(item["guide_id"])
        normalized.append(item)
    return {
        "schema_version": 1,
        "reviewed_on": payload["reviewed_on"],
        "publication_approved": False,
        "batch_id": payload.get("batch_id"),
        "records": normalized,
    }
