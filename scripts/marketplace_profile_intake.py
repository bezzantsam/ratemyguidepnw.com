#!/usr/bin/env python3
"""Offline marketplace profile intake for Rate Your Guide.

Reads local Grok Bot CSV exports / reviewed ledgers of public commercial
fishing-guide listings and classifies rows into platform_active vs
platform_review. Nationwide is the default; --accepted-states is an optional
filter. An active individual profile on a configured major fishing platform is
sufficient evidence of an active guide (evidence_class=platform_active).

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
VERIFIED_INPUT_CLASSES = frozenset({'platform_active', 'already_known'})
HELD_INPUT_CLASSES = frozenset({'held', 'identity_hold', 'identity_mismatch', 'mismatch'})

# Column aliases for Grok Bot / guide-lead / reviewed-ledger CSV conventions.
NAME_COLUMNS = ('business_name', 'guide_name')
URL_COLUMNS = ('profile_url', 'evidence_url')
SERVICE_COLUMNS = ('fishing_service', 'service', 'service_type')
STATE_COLUMNS = ('state', 'departure', 'departure_state', 'listed_state')
MARKET_COLUMNS = ('market', 'listed_market')
LOCALITY_COLUMNS = ('locality', 'city', 'departure_locality')
FACT_COLUMNS = ('observed_fact', 'observation', 'fact')
DATE_COLUMNS = ('checked_on', 'checked_date', 'reviewed_on')
WEBSITE_COLUMNS = ('website', 'owner_website', 'standalone_website')
PRICE_COLUMNS = ('visible_price', 'price')
BOOKING_COLUMNS = ('instant_booking', 'booking_calendar', 'instant_booking_calendar')
STATUS_COLUMNS = ('listing_status', 'status', 'closure_status')
PLATFORM_COLUMNS = ('platform',)
EVIDENCE_CLASS_COLUMNS = ('evidence_class',)
SOURCE_DATASET_COLUMNS = ('source_dataset', 'dataset')
SOURCE_ROW_COLUMNS = ('source_row',)

TRACKING_QUERY_PREFIXES = ('utm_',)
TRACKING_QUERY_KEYS = frozenset({
    'fbclid', 'gclid', 'gbraid', 'wbraid', 'mc_cid', 'mc_eid', 'msclkid',
    'ref', 'ref_src', 'source', 'campaign', 'affiliate',
})

# USPS codes / names for all 50 states plus DC. Values are canonical full names.
STATE_ALIASES = {
    'al': 'alabama', 'alabama': 'alabama',
    'ak': 'alaska', 'alaska': 'alaska',
    'az': 'arizona', 'arizona': 'arizona',
    'ar': 'arkansas', 'arkansas': 'arkansas',
    'ca': 'california', 'california': 'california',
    'co': 'colorado', 'colorado': 'colorado',
    'ct': 'connecticut', 'connecticut': 'connecticut',
    'de': 'delaware', 'delaware': 'delaware',
    'dc': 'district of columbia', 'district of columbia': 'district of columbia',
    'fl': 'florida', 'florida': 'florida',
    'ga': 'georgia', 'georgia': 'georgia',
    'hi': 'hawaii', 'hawaii': 'hawaii',
    'id': 'idaho', 'idaho': 'idaho',
    'il': 'illinois', 'illinois': 'illinois',
    'in': 'indiana', 'indiana': 'indiana',
    'ia': 'iowa', 'iowa': 'iowa',
    'ks': 'kansas', 'kansas': 'kansas',
    'ky': 'kentucky', 'kentucky': 'kentucky',
    'la': 'louisiana', 'louisiana': 'louisiana',
    'me': 'maine', 'maine': 'maine',
    'md': 'maryland', 'maryland': 'maryland',
    'ma': 'massachusetts', 'massachusetts': 'massachusetts',
    'mi': 'michigan', 'michigan': 'michigan',
    'mn': 'minnesota', 'minnesota': 'minnesota',
    'ms': 'mississippi', 'mississippi': 'mississippi',
    'mo': 'missouri', 'missouri': 'missouri',
    'mt': 'montana', 'montana': 'montana',
    'ne': 'nebraska', 'nebraska': 'nebraska',
    'nv': 'nevada', 'nevada': 'nevada',
    'nh': 'new hampshire', 'new hampshire': 'new hampshire',
    'nj': 'new jersey', 'new jersey': 'new jersey',
    'nm': 'new mexico', 'new mexico': 'new mexico',
    'ny': 'new york', 'new york': 'new york',
    'nc': 'north carolina', 'north carolina': 'north carolina',
    'nd': 'north dakota', 'north dakota': 'north dakota',
    'oh': 'ohio', 'ohio': 'ohio',
    'ok': 'oklahoma', 'oklahoma': 'oklahoma',
    'or': 'oregon', 'oregon': 'oregon',
    'pa': 'pennsylvania', 'pennsylvania': 'pennsylvania',
    'ri': 'rhode island', 'rhode island': 'rhode island',
    'sc': 'south carolina', 'south carolina': 'south carolina',
    'sd': 'south dakota', 'south dakota': 'south dakota',
    'tn': 'tennessee', 'tennessee': 'tennessee',
    'tx': 'texas', 'texas': 'texas',
    'ut': 'utah', 'utah': 'utah',
    'vt': 'vermont', 'vermont': 'vermont',
    'va': 'virginia', 'virginia': 'virginia',
    'wa': 'washington', 'washington': 'washington',
    'wv': 'west virginia', 'west virginia': 'west virginia',
    'wi': 'wisconsin', 'wisconsin': 'wisconsin',
    'wy': 'wyoming', 'wyoming': 'wyoming',
}

# Full state names used when scanning trailing ", State" forms.
FULL_STATE_NAMES = sorted(
    {name for name in STATE_ALIASES.values()},
    key=len,
    reverse=True,
)

DEFAULT_PLATFORMS = (
    {
        'domain': 'captainexperiences.com',
        'profiles': (
            {
                # /guides/{slug} and /index.php/guides/{slug} share one namespace.
                'path_regex': (
                    r'^/(?:index\.php/)?guides/'
                    r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)$'
                ),
                'namespace': 'guide',
            },
            {
                # Named trip pages are a separate profile-key namespace.
                'path_regex': (
                    r'^/trip/(?P<id>[0-9]+)/'
                    r'(?P<slug>[A-Za-z0-9][A-Za-z0-9_-]*)$'
                ),
                'namespace': 'trip',
            },
        ),
    },
    {
        'domain': 'fishingbooker.com',
        'profiles': (
            {
                'path_regex': r'^/charters/view/(?P<id>[0-9]+)$',
                'namespace': 'charter',
            },
        ),
    },
    {
        # Pilot AnyCreek guide pages use /{slug}, e.g. /sandflyguideservice.
        'domain': 'anycreek.com',
        'profiles': (
            {
                'path_regex': r'^/(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)$',
                'namespace': 'guide',
            },
        ),
        'generic_slugs': frozenset({
            'search', 'city', 'cities', 'guides', 'guide', 'index', 'login',
            'signup', 'about', 'help', 'blog', 'trips', 'trip', 'explore',
        }),
    },
    {
        # Guidesly guide slug is the stable ID; optional /{trip-slug} stays same key.
        'domain': 'guidesly.com',
        'profiles': (
            {
                'path_regex': (
                    r'^/book-a-guide/guide-details/'
                    r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)'
                    r'(?:/[A-Za-z0-9][A-Za-z0-9_-]*)?$'
                ),
                'namespace': 'guide',
            },
        ),
    },
    {
        # Chartrr stable ID is the opaque listing-id suffix after the final '-'.
        'domain': 'chartrr.com',
        'profiles': (
            {
                'path_regex': (
                    r'^/charter/(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-)'
                    r'(?P<id>[A-Za-z0-9]{16,})$'
                ),
                'namespace': 'charter',
            },
        ),
    },
    {
        # Guidefitter stable ID is the leading numeric hunt id.
        'domain': 'guidefitter.com',
        'profiles': (
            {
                'path_regex': (
                    r'^/hunt/(?P<id>[0-9]+)-'
                    r'(?P<slug>[A-Za-z0-9][A-Za-z0-9_-]*)$'
                ),
                'namespace': 'hunt',
            },
        ),
    },
)

GENERIC_PATH_PREFIXES = (
    '/search', '/city/', '/cities/', '/explore', '/login', '/signup',
    '/book-a-guide/search', '/book-a-guide/city',
    '/charters/search', '/charter/search', '/hunt/search', '/hunts',
)

ACTIVE_FIELDS = (
    'source_dataset', 'source_row', 'state', 'market', 'locality', 'business_name',
    'platform', 'profile_url', 'profile_key', 'fishing_service', 'observed_fact',
    'checked_on', 'evidence_class', 'known_status', 'website', 'visible_price',
    'instant_booking', 'roster_match', 'input_file',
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
    'halibut', 'sturgeon', 'bottomfish', 'tuna', 'fly fishing', 'inshore',
    'offshore', 'redfish', 'snook', 'tarpon', 'flounder',
)


class IntakeError(ValueError):
    """Deterministic validation failure for local intake inputs."""


def normalize_text(value: str) -> str:
    value = unicodedata.normalize('NFKC', value or '').casefold()
    return ' '.join(value.split())


def alnum_key(value: str) -> str:
    return ''.join(ch for ch in normalize_text(value) if ch.isalnum())


def normalize_state_token(value: str) -> str:
    """Map an exact state name/code token to its canonical full name, else ''."""
    text = normalize_text(value)
    return STATE_ALIASES.get(text, '')


def explicit_state(value: str) -> str:
    """Return a state only when the text explicitly names one.

    Whole values like "FL" / "Oregon" count. Trailing locality forms like
    "Astoria, OR" or "Ilwaco WA" count. Place-name markets such as
    "Florida Keys" or "Tampa Bay and Sarasota" do not.
    """
    text = normalize_text(value)
    if not text:
        return ''
    whole = normalize_state_token(text)
    if whole:
        return whole

    # "City, ST" / "City, State Name"
    if ',' in text:
        tail = text.rsplit(',', 1)[-1].strip()
        trailing = normalize_state_token(tail)
        if trailing:
            return trailing
        for name in FULL_STATE_NAMES:
            if tail == name:
                return name

    # "City ST" where ST is a 2-letter code, or "City StateName"
    parts = text.split()
    if len(parts) >= 2:
        last = parts[-1]
        if len(last) == 2:
            trailing = normalize_state_token(last)
            if trailing:
                return trailing
        # Multi-word state names as the trailing phrase only.
        for name in FULL_STATE_NAMES:
            if ' ' in name and text.endswith(name) and text != name:
                prefix = text[: -len(name)].rstrip()
                if prefix:
                    return name
        trailing = normalize_state_token(last)
        # Accept trailing full single-token state names ("Portland Oregon").
        if trailing and len(last) > 2:
            return trailing
    return ''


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


def compile_platform(item: dict) -> dict:
    domain = str(item.get('domain', '')).strip().casefold()
    if not domain:
        raise IntakeError('invalid_platforms_file')
    profiles = []
    raw_profiles = item.get('profiles')
    if raw_profiles is None:
        # Backward-compatible single-pattern objects.
        pattern = str(item.get('path_regex') or item.get('path_pattern') or '').strip()
        namespace = str(item.get('namespace') or 'guide').strip() or 'guide'
        raw_profiles = [{'path_regex': pattern, 'namespace': namespace}]
    if not isinstance(raw_profiles, (list, tuple)) or not raw_profiles:
        raise IntakeError('invalid_platforms_file')
    for entry in raw_profiles:
        if not isinstance(entry, dict):
            raise IntakeError('invalid_platforms_file')
        pattern = str(entry.get('path_regex') or entry.get('path_pattern') or '').strip()
        namespace = str(entry.get('namespace') or 'guide').strip() or 'guide'
        if not pattern:
            raise IntakeError('invalid_platforms_file')
        # Only treat {slug}/{id} as path templates; leave raw regex quantifiers alone.
        if '{slug}' in pattern or '{id}' in pattern:
            pattern = re.escape(pattern)
            pattern = pattern.replace(r'\{slug\}', r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)')
            pattern = pattern.replace(r'\{id\}', r'(?P<id>[A-Za-z0-9][A-Za-z0-9_-]*)')
            pattern = f'^{pattern}$'
        profiles.append({
            'path_regex': re.compile(pattern, re.I),
            'namespace': namespace,
        })
    generic = item.get('generic_slugs') or ()
    return {
        'domain': domain,
        'profiles': profiles,
        'generic_slugs': frozenset(str(s).casefold() for s in generic),
    }


def load_platforms(path: Path | None) -> list[dict]:
    if path is None:
        return [compile_platform(item) for item in DEFAULT_PLATFORMS]
    try:
        payload = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise IntakeError('invalid_platforms_file') from exc
    if not isinstance(payload, list) or not payload:
        raise IntakeError('invalid_platforms_file')
    return [compile_platform(item) for item in payload]


def is_generic_platform_path(path: str, platform: dict) -> bool:
    lowered = path.casefold()
    for prefix in GENERIC_PATH_PREFIXES:
        exact = prefix.rstrip('/')
        if lowered == exact or lowered.startswith(prefix):
            return True
    # Exact aggregate roots that must not swallow individual child routes.
    if lowered in {'/charters', '/charter', '/hunt', '/book-a-guide'}:
        return True
    slug = lowered[1:] if lowered.startswith('/') else lowered
    if '/' not in slug and slug in platform.get('generic_slugs', ()):
        return True
    first = slug.split('/', 1)[0]
    if first in platform.get('generic_slugs', ()):
        return True
    return False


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
        if is_generic_platform_path(path, platform):
            return {
                'kind': 'generic_search',
                'domain': domain,
                'profile_key': f'{domain}|path:{path.casefold()}',
                'exact_url': exact,
                'normalized_url': normalized,
            }
        for profile in platform['profiles']:
            match = profile['path_regex'].match(path)
            if not match:
                continue
            namespace = profile['namespace']
            groups = match.groupdict()
            profile_id = groups.get('id') or match.group(1)
            slug = groups.get('slug')
            # Captain Experiences trip pages keep id/slug; other platforms use
            # the dedicated stable id group only (guide slug, listing id, etc.).
            if namespace == 'trip' and slug:
                key_id = f'{profile_id.casefold()}/{slug.casefold()}'
            else:
                key_id = profile_id.casefold()
            return {
                'kind': 'individual_profile',
                'domain': domain,
                'namespace': namespace,
                'profile_id': key_id,
                'profile_key': f'{domain}|{namespace}|{key_id}',
                'exact_url': exact,
                'normalized_url': normalized,
            }
        # Same platform domain but not an individual profile path.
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
        if mentions_any(service or fact, FISHING_MARKERS) and 'tour only' not in normalize_text(service):
            if 'tour only' not in normalize_text(fact):
                return False
        return True
    return False


def is_fishing_offer(text: str) -> bool:
    if not text.strip():
        return False
    if is_tour_only(text, '', ''):
        return False
    return mentions_any(text, FISHING_MARKERS)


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
        cleaned['__file_row'] = str(index)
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
    state_key = explicit_state(state) or normalize_state_token(normalize_text(state))
    same_state = []
    other_state = []
    for entry in roster:
        if alnum_key(entry['business_name']) != name_key:
            continue
        entry_state = explicit_state(entry['state']) or normalize_state_token(normalize_text(entry['state']))
        if entry_state == state_key:
            same_state.append(entry['business_name'])
        else:
            other_state.append(f"{entry['business_name']} ({entry['state']})")
    if len(same_state) > 1:
        return '', ['identity_collision']
    if same_state and other_state:
        return '', ['identity_collision']
    if same_state:
        return same_state[0], []
    if other_state:
        return '', ['identity_collision']
    return '', []


def resolve_fishing_service(service: str, fact: str, input_class: str) -> str:
    """Use structured service when present; else observed offer for verified rows."""
    if service.strip():
        return service.strip()
    if input_class in VERIFIED_INPUT_CLASSES and fact.strip():
        return fact.strip()
    return ''


def extract_record(row: dict[str, str], platforms: list[dict]) -> dict:
    name = first_present(row, NAME_COLUMNS)
    url = first_present(row, URL_COLUMNS)
    structured_service = first_present(row, SERVICE_COLUMNS)
    state = first_present(row, STATE_COLUMNS)
    market = first_present(row, MARKET_COLUMNS)
    locality = first_present(row, LOCALITY_COLUMNS)
    fact = first_present(row, FACT_COLUMNS)
    checked = parse_checked_date(first_present(row, DATE_COLUMNS))
    website = first_present(row, WEBSITE_COLUMNS)
    price = first_present(row, PRICE_COLUMNS)
    booking = first_present(row, BOOKING_COLUMNS)
    status = first_present(row, STATUS_COLUMNS)
    platform_name = first_present(row, PLATFORM_COLUMNS)
    input_class = normalize_text(first_present(row, EVIDENCE_CLASS_COLUMNS))
    source_dataset = first_present(row, SOURCE_DATASET_COLUMNS)
    supplied_source_row = first_present(row, SOURCE_ROW_COLUMNS)
    profile = classify_profile_url(url, platforms)
    service = resolve_fishing_service(structured_service, fact, input_class)
    state_key = explicit_state(state)
    market_state = explicit_state(market)
    return {
        'source_dataset': source_dataset,
        'source_row': supplied_source_row or row['__file_row'],
        'business_name': name,
        'platform': platform_name or profile.get('domain', ''),
        'profile_url': profile['exact_url'] or url,
        'profile_key': profile.get('profile_key', ''),
        'profile_kind': profile['kind'],
        'fishing_service': service,
        'structured_fishing_service': structured_service,
        'state': state,
        'state_key': state_key,
        'market': market,
        'market_state': market_state,
        'locality': locality,
        'observed_fact': fact,
        'checked_on': checked,
        'input_evidence_class': input_class,
        # Preserve distinct platform_active evidence class on accepted outputs.
        'evidence_class': EVIDENCE_CLASS,
        # Preserve explicit already_known from the ledger even when roster names alias.
        'known_status': 'already_known' if input_class == 'already_known' else '',
        'website': website,
        'visible_price': price,
        'instant_booking': booking,
        'listing_status': status,
        'input_file': row['__input_file'],
    }


def review_reasons(record: dict, accepted_states: set[str] | None,
                   roster: list[dict[str, str]]) -> tuple[list[str], str]:
    reasons: list[str] = []

    input_class = record['input_evidence_class']
    if input_class in HELD_INPUT_CLASSES:
        reasons.append('held')
    if input_class in {'identity_mismatch', 'mismatch'}:
        reasons.append('identity_mismatch')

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

    offer = record['fishing_service']
    if not offer:
        reasons.append('missing_fishing_service')
    elif is_tour_only(offer, record['listing_status'], record['observed_fact']):
        reasons.append('tour_only')
    elif not is_fishing_offer(offer):
        reasons.append('non_fishing')

    if not record['state']:
        reasons.append('missing_state_or_departure')
    if not record['market']:
        reasons.append('missing_market')
    if not record['locality']:
        reasons.append('missing_locality')
    if not record['observed_fact']:
        reasons.append('missing_observed_fact')
    if not record['checked_on']:
        reasons.append('missing_checked_date')
    if is_explicitly_closed(record['listing_status'], record['observed_fact']):
        reasons.append('explicit_closure')

    if accepted_states and record['state_key'] and record['state_key'] not in accepted_states:
        reasons.append('out_of_state')
    # Only compare when the market text itself explicitly names a state.
    if (record['state_key'] and record['market_state']
            and record['state_key'] != record['market_state']):
        reasons.append('state_mismatch')

    match_flag, roster_reasons = roster_matches(
        record['business_name'], record['state'], roster)
    # already_known from the ledger is authoritative even when the roster name
    # is only an alias and does not exact-match the listed business_name.
    if record.get('known_status') == 'already_known' and not match_flag:
        match_flag = 'already_known'
    reasons.extend(roster_reasons)
    return reasons, match_flag


def collapse_duplicates(active_candidates: list[dict]) -> tuple[list[dict], int]:
    """Deduplicate repeat exports / tracking variants by normalized profile key."""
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


def is_known_active(row: dict) -> bool:
    """Known same-state / ledger already_known rows must not look like new operators."""
    if row.get('known_status') == 'already_known':
        return True
    return bool(row.get('roster_match'))


def build_summary(*, input_rows: int, active: list[dict], review: list[dict],
                  duplicates_collapsed: int, input_files: list[str]) -> dict:
    active_count = len(active)
    review_count = len(review)
    known_matches = sum(1 for row in active if is_known_active(row))
    new_active = active_count - known_matches
    accounted = active_count + review_count + duplicates_collapsed
    return {
        'input_files': input_files,
        'input_rows': input_rows,
        'platform_active': active_count,
        'platform_active_new': new_active,
        'platform_active_known_roster_match': known_matches,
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
        ordered = list(dict.fromkeys(reasons))
        if ordered:
            row = dict(record)
            row['review_reason'] = '|'.join(ordered)
            review_rows.append(row)
        else:
            active_candidates.append(dict(record))

    active_rows, collapsed = collapse_duplicates(active_candidates)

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
        canonical = explicit_state(part) or normalize_state_token(normalize_text(part))
        if not canonical:
            raise IntakeError(f'unknown_state:{part}')
        states.add(canonical)
    if not states:
        raise IntakeError('empty_accepted_states')
    return states


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', nargs='+', type=Path,
                        help='One or more local Grok Bot CSV exports / reviewed ledgers')
    parser.add_argument('--output-dir', type=Path, required=True,
                        help='Directory for platform_active.csv, platform_review.csv, summary.json')
    parser.add_argument('--platforms', type=Path, default=None,
                        help='Optional JSON list of platform domain/profile rules')
    parser.add_argument('--roster', type=Path, default=None,
                        help='Optional existing roster CSV/JSON for same-state business flags')
    parser.add_argument('--accepted-states', default=None,
                        help='Optional comma-separated state filter (nationwide when omitted)')
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        accepted = parse_states(args.accepted_states) if args.accepted_states else None
        summary = process(
            args.inputs,
            args.output_dir,
            platforms_path=args.platforms,
            roster_path=args.roster,
            accepted_states=accepted,
        )
    except IntakeError as exc:
        print(json.dumps({'status': 'error', 'reason': str(exc)}), file=sys.stderr)
        return 1
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
