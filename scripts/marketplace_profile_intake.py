#!/usr/bin/env python3
"""Offline marketplace profile intake for Rate Your Guide.

Reads local Grok Bot CSV exports of public commercial fishing-guide listings
and classifies rows into platform_active vs platform_review. An active individual
profile on a configured major fishing platform is sufficient evidence of an
active guide (evidence_class=platform_active). Owner websites, visible prices,
and instant booking calendars are optional.

This utility is offline-only: no network scraping, deployments, database writes,
or production data changes.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

EVIDENCE_CLASS = 'platform_active'

# Column aliases for Grok Bot / guide-lead CSV conventions.
NAME_COLUMNS = ('business_name', 'guide_name')
URL_COLUMNS = ('profile_url', 'evidence_url')
SERVICE_COLUMNS = ('fishing_service', 'service', 'service_type')
STATE_COLUMNS = ('state', 'departure', 'departure_state', 'listed_state')
MARKET_COLUMNS = ('listed_market', 'market')
FACT_COLUMNS = ('observed_fact', 'observation', 'fact')
DATE_COLUMNS = ('checked_date', 'checked_on', 'reviewed_on')
WEBSITE_COLUMNS = ('website', 'owner_website', 'standalone_website')
PRICE_COLUMNS = ('visible_price', 'price')
BOOKING_COLUMNS = ('instant_booking', 'booking_calendar', 'instant_booking_calendar')
STATUS_COLUMNS = ('listing_status', 'status', 'closure_status')

TRACKING_QUERY_PREFIXES = ('utm_',)
TRACKING_QUERY_KEYS = frozenset({
    'fbclid', 'gclid', 'gbraid', 'wbraid', 'mc_cid', 'mc_eid', 'msclkid',
    'ref', 'ref_src', 'source', 'campaign', 'affiliate',
})

DEFAULT_PLATFORMS = (
    {
        'domain': 'captainexperiences.com',
        'path_regex': r'^/guides/(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)$',
    },
    {
        'domain': 'fishingbooker.com',
        'path_regex': r'^/charters/view/(?P<id>[0-9]+)$',
    },
)

ACTIVE_FIELDS = (
    'business_name', 'profile_url', 'profile_key', 'fishing_service', 'state',
    'listed_market', 'observed_fact', 'checked_date', 'evidence_class',
    'website', 'visible_price', 'instant_booking', 'roster_match',
    'source_row', 'input_file',
)

REVIEW_FIELDS = ACTIVE_FIELDS + ('review_reason',)

CLOSURE_MARKERS = (
    'permanently closed', 'closed permanently', 'no longer operating',
    'out of business', 'shut down', 'ceased operations', 'listing closed',
    'closed',
)
TOUR_ONLY_MARKERS = (
    'tour only', 'tours only', 'sightseeing only', 'whale watching only',
    'sightseeing', 'city tour', 'non-fishing tour',
)
FISHING_MARKERS = (
    'fish', 'fishing', 'charter', 'angling', 'salmon', 'steelhead',
    'halibut', 'sturgeon', 'bottomfish', 'tuna', 'fly fishing',
)


class IntakeError(ValueError):
    """Deterministic validation failure for local intake inputs."""


def normalize_text(value: str) -> str:
    value = unicodedata.normalize('NFKC', value or '').casefold()
    return ' '.join(value.split())


def alnum_key(value: str) -> str:
    return ''.join(ch for ch in normalize_text(value) if ch.isalnum())


def normalize_state(value: str) -> str:
    text = normalize_text(value)
    aliases = {
        'or': 'oregon', 'oregon': 'oregon',
        'wa': 'washington', 'washington': 'washington',
        'ca': 'california', 'california': 'california',
        'ak': 'alaska', 'alaska': 'alaska',
        'id': 'idaho', 'idaho': 'idaho',
        'mt': 'montana', 'montana': 'montana',
    }
    if text in aliases:
        return aliases[text]
    # "Astoria, OR" / "Ilwaco WA" style departures: take the trailing state token.
    tokens = re.split(r'[\s,|/]+', text)
    for token in reversed(tokens):
        if token in aliases:
            return aliases[token]
    return text


def first_present(row: dict[str, str], columns: tuple[str, ...]) -> str:
    for column in columns:
        if column in row and row[column].strip():
            return row[column].strip()
    return ''


def parse_checked_date(value: str) -> str:
    if not value:
        return ''
    try:
        parsed = date.fromisoformat(value.strip())
    except ValueError as exc:
        raise IntakeError(f'invalid_checked_date:{value}') from exc
    if value.strip() != parsed.isoformat():
        raise IntakeError(f'invalid_checked_date:{value}')
    return parsed.isoformat()


def strip_tracking(query: str) -> str:
    kept = []
    for key, val in parse_qsl(query, keep_blank_values=True):
        lower = key.casefold()
        if lower in TRACKING_QUERY_KEYS or any(lower.startswith(p) for p in TRACKING_QUERY_PREFIXES):
            continue
        kept.append((key, val))
    return urlencode(kept)


def load_platforms(path: Path | None) -> list[dict]:
    if path is None:
        return [dict(item, path_regex=re.compile(item['path_regex'], re.I))
                for item in DEFAULT_PLATFORMS]
    try:
        payload = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise IntakeError('invalid_platforms_file') from exc
    if not isinstance(payload, list) or not payload:
        raise IntakeError('invalid_platforms_file')
    platforms = []
    for item in payload:
        if not isinstance(item, dict):
            raise IntakeError('invalid_platforms_file')
        domain = str(item.get('domain', '')).strip().casefold()
        pattern = str(item.get('path_regex') or item.get('path_pattern') or '').strip()
        if not domain or not pattern:
            raise IntakeError('invalid_platforms_file')
        # Allow simple "{slug}" / "{id}" templates as well as raw regex.
        if '{' in pattern:
            pattern = re.escape(pattern)
            pattern = pattern.replace(r'\{slug\}', r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)')
            pattern = pattern.replace(r'\{id\}', r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)')
            pattern = f'^{pattern}$'
        platforms.append({
            'domain': domain,
            'path_regex': re.compile(pattern, re.I),
        })
    return platforms


def classify_profile_url(raw_url: str, platforms: list[dict]) -> dict:
    """Return profile matching metadata for an exact source URL."""
    exact = (raw_url or '').strip()
    if not exact:
        return {'kind': 'missing_url', 'profile_key': '', 'exact_url': ''}
    parts = urlsplit(exact)
    if parts.scheme not in ('http', 'https') or not parts.netloc:
        return {'kind': 'invalid_url', 'profile_key': '', 'exact_url': exact}
    host = parts.hostname.casefold() if parts.hostname else ''
    if host.startswith('www.'):
        host = host[4:]
    path = parts.path or '/'
    if path != '/' and path.endswith('/'):
        path = path[:-1]
    clean_query = strip_tracking(parts.query)
    normalized = urlunsplit((parts.scheme.casefold(), host, path, clean_query, ''))

    for platform in platforms:
        domain = platform['domain']
        if host != domain and not host.endswith('.' + domain):
            continue
        match = platform['path_regex'].match(path)
        if match:
            profile_id = match.groupdict().get('id') or match.group(1)
            return {
                'kind': 'individual_profile',
                'domain': domain,
                'profile_id': profile_id.casefold(),
                'profile_key': f'{domain}|{profile_id.casefold()}',
                'exact_url': exact,
                'normalized_url': normalized,
            }
        # Same platform domain but not an individual profile path → search/list/generic.
        return {
            'kind': 'generic_search',
            'domain': domain,
            'profile_key': f'{domain}|path:{path.casefold()}',
            'exact_url': exact,
            'normalized_url': normalized,
        }
    return {
        'kind': 'non_platform',
        'profile_key': f'other|{host}|{path.casefold()}',
        'exact_url': exact,
        'normalized_url': normalized,
    }


def mentions_any(text: str, markers: tuple[str, ...]) -> bool:
    hay = normalize_text(text)
    return any(marker in hay for marker in markers)


def is_tour_only(service: str, status: str, fact: str) -> bool:
    blob = ' '.join((service, status, fact))
    if mentions_any(blob, TOUR_ONLY_MARKERS):
        # Explicit fishing mention wins over a generic tour word in notes.
        if mentions_any(service, FISHING_MARKERS) and 'tour only' not in normalize_text(service):
            return False
        return True
    return False


def is_fishing_service(service: str) -> bool:
    if not service.strip():
        return False
    if is_tour_only(service, '', ''):
        return False
    return mentions_any(service, FISHING_MARKERS)


def is_explicitly_closed(status: str, fact: str) -> bool:
    blob = normalize_text(' '.join((status, fact)))
    if not blob:
        return False
    for marker in CLOSURE_MARKERS:
        if marker == 'closed':
            if re.search(r'(?<!\w)closed(?!\w)', blob):
                return True
            continue
        if marker in blob:
            return True
    return False


def market_state(listed_market: str) -> str:
    return normalize_state(listed_market) if listed_market.strip() else ''


def load_csv_rows(path: Path) -> list[dict[str, str]]:
    try:
        raw = path.read_text(encoding='utf-8-sig')
    except OSError as exc:
        raise IntakeError(f'unreadable_input:{path}') from exc
    if not raw.strip():
        raise IntakeError(f'empty_input:{path}')
    reader = csv.DictReader(raw.splitlines())
    if not reader.fieldnames:
        raise IntakeError(f'missing_header:{path}')
    rows = []
    for index, row in enumerate(reader, start=2):
        cleaned = {((k or '').strip()): (v or '').strip() for k, v in row.items() if k is not None}
        cleaned['__source_row'] = str(index)
        cleaned['__input_file'] = path.name
        rows.append(cleaned)
    return rows


def load_roster(path: Path | None) -> list[dict[str, str]]:
    if path is None:
        return []
    try:
        text = path.read_text(encoding='utf-8-sig')
    except OSError as exc:
        raise IntakeError('unreadable_roster') from exc
    if path.suffix.casefold() == '.json':
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise IntakeError('invalid_roster') from exc
        if not isinstance(payload, list):
            raise IntakeError('invalid_roster')
        roster = []
        for item in payload:
            if not isinstance(item, dict):
                raise IntakeError('invalid_roster')
            name = str(item.get('business_name') or item.get('guide_name') or item.get('name') or '').strip()
            state = str(item.get('state') or item.get('departure') or '').strip()
            if name and state:
                roster.append({'business_name': name, 'state': state})
        return roster
    reader = csv.DictReader(text.splitlines())
    roster = []
    for row in reader:
        cleaned = {((k or '').strip()): (v or '').strip() for k, v in row.items() if k is not None}
        name = first_present(cleaned, NAME_COLUMNS + ('name',))
        state = first_present(cleaned, STATE_COLUMNS)
        if name and state:
            roster.append({'business_name': name, 'state': state})
    return roster


def roster_matches(name: str, state: str, roster: list[dict[str, str]]) -> tuple[str, list[str]]:
    """Return (flag, review_reasons) for optional roster comparisons."""
    if not roster or not name or not state:
        return '', []
    name_key = alnum_key(name)
    state_key = normalize_state(state)
    same_state = []
    other_state = []
    for entry in roster:
        if alnum_key(entry['business_name']) != name_key:
            continue
        if normalize_state(entry['state']) == state_key:
            same_state.append(entry['business_name'])
        else:
            other_state.append(f"{entry['business_name']} ({entry['state']})")
    if len(same_state) > 1:
        return '', ['identity_collision']
    if same_state and other_state:
        # Same name exists in-state and elsewhere: keep for review.
        return '', ['identity_collision']
    if same_state:
        return same_state[0], []
    if other_state:
        # Name-only cross-state hit is not an automatic match.
        return '', ['identity_collision']
    return '', []


def extract_record(row: dict[str, str], platforms: list[dict]) -> dict:
    name = first_present(row, NAME_COLUMNS)
    url = first_present(row, URL_COLUMNS)
    service = first_present(row, SERVICE_COLUMNS)
    state = first_present(row, STATE_COLUMNS)
    market = first_present(row, MARKET_COLUMNS)
    fact = first_present(row, FACT_COLUMNS)
    checked = parse_checked_date(first_present(row, DATE_COLUMNS))
    website = first_present(row, WEBSITE_COLUMNS)
    price = first_present(row, PRICE_COLUMNS)
    booking = first_present(row, BOOKING_COLUMNS)
    status = first_present(row, STATUS_COLUMNS)
    profile = classify_profile_url(url, platforms)
    return {
        'business_name': name,
        'profile_url': profile['exact_url'] or url,
        'profile_key': profile.get('profile_key', ''),
        'profile_kind': profile['kind'],
        'fishing_service': service,
        'state': state,
        'state_key': normalize_state(state) if state else '',
        'listed_market': market,
        'market_state': market_state(market),
        'observed_fact': fact,
        'checked_date': checked,
        'evidence_class': EVIDENCE_CLASS,
        'website': website,
        'visible_price': price,
        'instant_booking': booking,
        'listing_status': status,
        'source_row': row['__source_row'],
        'input_file': row['__input_file'],
    }


def review_reasons(record: dict, accepted_states: set[str], roster: list[dict[str, str]]) -> tuple[list[str], str]:
    reasons: list[str] = []
    roster_match = ''

    if not record['business_name']:
        reasons.append('missing_name')
    if record['profile_kind'] == 'missing_url':
        reasons.append('missing_url')
    elif record['profile_kind'] == 'invalid_url':
        reasons.append('invalid_url')
    elif record['profile_kind'] == 'generic_search':
        reasons.append('generic_search_url')
    elif record['profile_kind'] == 'non_platform':
        reasons.append('non_platform_url')
    if not record['fishing_service']:
        reasons.append('missing_fishing_service')
    elif is_tour_only(record['fishing_service'], record['listing_status'], record['observed_fact']):
        reasons.append('tour_only')
    elif not is_fishing_service(record['fishing_service']):
        reasons.append('non_fishing')
    if not record['state']:
        reasons.append('missing_state_or_departure')
    if not record['listed_market']:
        reasons.append('missing_listed_market')
    if not record['observed_fact']:
        reasons.append('missing_observed_fact')
    if not record['checked_date']:
        reasons.append('missing_checked_date')
    if is_explicitly_closed(record['listing_status'], record['observed_fact']):
        reasons.append('explicit_closure')

    if record['state_key'] and accepted_states and record['state_key'] not in accepted_states:
        reasons.append('out_of_state')
    if (record['state_key'] and record['market_state']
            and record['state_key'] != record['market_state']):
        reasons.append('state_mismatch')

    match_flag, roster_reasons = roster_matches(
        record['business_name'], record['state'], roster)
    roster_match = match_flag
    reasons.extend(roster_reasons)
    return reasons, roster_match


def collapse_duplicates(active_candidates: list[dict]) -> tuple[list[dict], int]:
    """Deduplicate repeat exports / tracking variants by normalized profile key.

    Deterministic: first-seen row wins; later exact-profile repeats are collapsed.
    """
    chosen: dict[str, dict] = {}
    order: list[str] = []
    collapsed = 0
    for row in active_candidates:
        key = row['profile_key']
        if key in chosen:
            collapsed += 1
            continue
        chosen[key] = row
        order.append(key)
    return [chosen[key] for key in order], collapsed


def detect_intake_collisions(records: list[dict]) -> set[int]:
    """Flag ambiguous identities: same name+state with distinct profile keys."""
    groups: dict[tuple[str, str], list[int]] = defaultdict(list)
    for index, record in enumerate(records):
        name_key = alnum_key(record['business_name'])
        state_key = record['state_key']
        if not name_key or not state_key:
            continue
        groups[(name_key, state_key)].append(index)
    collision_indexes: set[int] = set()
    for indexes in groups.values():
        keys = {records[i]['profile_key'] for i in indexes if records[i]['profile_key']}
        if len(keys) > 1:
            collision_indexes.update(indexes)
    return collision_indexes


def project(row: dict, fields: tuple[str, ...]) -> dict[str, str]:
    return {field: str(row.get(field, '') or '') for field in fields}


def write_csv(path: Path, fields: tuple[str, ...], rows: list[dict]) -> None:
    with path.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(fields), lineterminator='\n')
        writer.writeheader()
        for row in rows:
            writer.writerow(project(row, fields))


def build_summary(*, input_rows: int, active: list[dict], review: list[dict],
                  duplicates_collapsed: int, input_files: list[str]) -> dict:
    active_count = len(active)
    review_count = len(review)
    accounted = active_count + review_count + duplicates_collapsed
    return {
        'input_files': input_files,
        'input_rows': input_rows,
        'platform_active': active_count,
        'platform_review': review_count,
        'duplicates_collapsed': duplicates_collapsed,
        'accounted_rows': accounted,
        'totals_reconcile': accounted == input_rows,
        'evidence_class': EVIDENCE_CLASS,
        'review_reason_counts': dict(sorted(Counter(
            row['review_reason'] for row in review
        ).items())),
    }


def process(input_paths: list[Path], output_dir: Path, *,
            platforms_path: Path | None = None,
            roster_path: Path | None = None,
            accepted_states: set[str] | None = None) -> dict:
    platforms = load_platforms(platforms_path)
    roster = load_roster(roster_path)
    if accepted_states is None:
        accepted_states = {'oregon', 'washington'}

    raw_rows: list[dict[str, str]] = []
    for path in input_paths:
        raw_rows.extend(load_csv_rows(path))

    records = [extract_record(row, platforms) for row in raw_rows]
    collision_indexes = detect_intake_collisions(records)

    active_candidates: list[dict] = []
    review_rows: list[dict] = []

    for index, record in enumerate(records):
        reasons, roster_match = review_reasons(record, accepted_states, roster)
        record['roster_match'] = roster_match
        if index in collision_indexes:
            reasons.append('identity_collision')
        # Preserve order and uniqueness of reasons.
        ordered = list(dict.fromkeys(reasons))
        if ordered:
            row = dict(record)
            row['review_reason'] = '|'.join(ordered)
            review_rows.append(row)
        else:
            active_candidates.append(dict(record))

    active_rows, collapsed = collapse_duplicates(active_candidates)
    # Dedupe collapses only active candidates; review rows keep every ambiguous source.

    output_dir.mkdir(parents=True, exist_ok=True)
    write_csv(output_dir / 'platform_active.csv', ACTIVE_FIELDS, active_rows)
    write_csv(output_dir / 'platform_review.csv', REVIEW_FIELDS, review_rows)
    summary = build_summary(
        input_rows=len(raw_rows),
        active=active_rows,
        review=review_rows,
        duplicates_collapsed=collapsed,
        input_files=[path.name for path in input_paths],
    )
    (output_dir / 'summary.json').write_text(
        json.dumps(summary, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    return summary


def parse_states(value: str) -> set[str]:
    states = set()
    for part in value.split(','):
        part = part.strip()
        if not part:
            continue
        states.add(normalize_state(part))
    if not states:
        raise IntakeError('empty_accepted_states')
    return states


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', nargs='+', type=Path,
                        help='One or more local Grok Bot CSV exports')
    parser.add_argument('--output-dir', type=Path, required=True,
                        help='Directory for platform_active.csv, platform_review.csv, summary.json')
    parser.add_argument('--platforms', type=Path, default=None,
                        help='Optional JSON list of {domain, path_regex|path_pattern} platform rules')
    parser.add_argument('--roster', type=Path, default=None,
                        help='Optional existing roster CSV/JSON for same-state business flags')
    parser.add_argument('--accepted-states', default='Oregon,Washington',
                        help='Comma-separated states accepted as in-market (default: Oregon,Washington)')
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        summary = process(
            args.inputs,
            args.output_dir,
            platforms_path=args.platforms,
            roster_path=args.roster,
            accepted_states=parse_states(args.accepted_states),
        )
    except IntakeError as exc:
        print(json.dumps({'status': 'error', 'reason': str(exc)}), file=sys.stderr)
        return 1
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
