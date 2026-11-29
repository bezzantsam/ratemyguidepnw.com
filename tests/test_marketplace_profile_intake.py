#!/usr/bin/env python3
"""Focused offline tests for marketplace profile intake."""
from __future__ import annotations

import csv
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import marketplace_profile_intake as intake

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / 'scripts' / 'marketplace_profile_intake.py'

LEGACY_HEADERS = [
    'business_name', 'profile_url', 'fishing_service', 'state', 'listed_market',
    'locality', 'observed_fact', 'checked_date', 'website', 'visible_price',
    'instant_booking', 'listing_status',
]

LEDGER_HEADERS = [
    'source_dataset', 'source_row', 'state', 'market', 'locality', 'business_name',
    'platform', 'profile_url', 'evidence_class', 'observed_fact', 'checked_on',
]


def write_csv(path: Path, rows: list[dict], fieldnames: list[str]) -> None:
    with path.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator='\n')
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, '') for field in fieldnames})


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding='utf-8', newline='') as handle:
        return list(csv.DictReader(handle))


class MarketplaceProfileIntakeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.output = self.root / 'out'
        self.input_path = self.root / 'leads.csv'

    def run_intake(self, rows: list[dict], *, headers: list[str] | None = None,
                   roster: list[dict] | None = None,
                   platforms: list[dict] | None = None,
                   accepted_states: str | None = None) -> dict:
        write_csv(self.input_path, rows, headers or LEGACY_HEADERS)
        kwargs = {
            'input_paths': [self.input_path],
            'output_dir': self.output,
            'accepted_states': (
                intake.parse_states(accepted_states) if accepted_states else None
            ),
        }
        if roster is not None:
            roster_path = self.root / 'roster.csv'
            write_csv(roster_path, roster, ['business_name', 'state'])
            kwargs['roster_path'] = roster_path
        if platforms is not None:
            platforms_path = self.root / 'platforms.json'
            platforms_path.write_text(json.dumps(platforms), encoding='utf-8')
            kwargs['platforms_path'] = platforms_path
        return intake.process(**kwargs)

    def valid(self, **overrides) -> dict:
        row = {
            'business_name': 'Synthetic Tide Hook Outfitters',
            'profile_url': 'https://captainexperiences.com/guides/synthetic-tide-hook',
            'fishing_service': 'Salmon and steelhead fishing charter',
            'state': 'Oregon',
            'listed_market': 'Oregon',
            'locality': 'Astoria',
            'observed_fact': 'Individual guide profile lists salmon trips from Astoria.',
            'checked_date': '2026-11-20',
            'website': '',
            'visible_price': '',
            'instant_booking': '',
            'listing_status': 'active',
        }
        row.update(overrides)
        return row

    def ledger(self, **overrides) -> dict:
        row = {
            'source_dataset': 'grok-marketplace-pilot',
            'source_row': '1001',
            'state': 'FL',
            'market': 'Florida Keys',
            'locality': 'Islamorada',
            'business_name': 'Synthetic Keys Charters',
            'platform': 'Captain Experiences',
            'profile_url': 'https://captainexperiences.com/guides/synthetic-keys-charters',
            'evidence_class': 'platform_active',
            'observed_fact': 'Inshore fishing charter for redfish and snook.',
            'checked_on': '2026-11-21',
        }
        row.update(overrides)
        return row

    def test_valid_profile_without_owner_site_is_platform_active(self):
        summary = self.run_intake([self.valid()])
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(summary['platform_active_new'], 1)
        self.assertEqual(summary['platform_active_known_roster_match'], 0)
        self.assertTrue(summary['totals_reconcile'])
        self.assertEqual(active[0]['evidence_class'], 'platform_active')
        self.assertEqual(active[0]['locality'], 'Astoria')
        self.assertEqual(active[0]['website'], '')

    def test_nationwide_default_accepts_fl_ga_sc_and_or_wa(self):
        rows = [
            self.ledger(source_row='1', state='FL', market='Florida Keys',
                        locality='Key West',
                        business_name='FL Synthetic One',
                        profile_url='https://captainexperiences.com/guides/fl-synthetic-one'),
            self.ledger(source_row='2', state='GA', market='Georgia coast',
                        locality='Brunswick',
                        business_name='GA Synthetic Two',
                        profile_url='https://fishingbooker.com/charters/view/900101',
                        platform='FishingBooker',
                        observed_fact='Nearshore fishing charter for drum and trout.'),
            self.ledger(source_row='3', state='SC', market='South Carolina',
                        locality='Charleston',
                        business_name='SC Synthetic Three',
                        profile_url='https://anycreek.com/sc-synthetic-three',
                        platform='AnyCreek',
                        observed_fact='Inshore fishing trips for redfish.'),
            self.ledger(source_row='4', state='OR', market='Oregon',
                        locality='Astoria',
                        business_name='OR Synthetic Four',
                        profile_url='https://captainexperiences.com/guides/or-synthetic-four',
                        observed_fact='Columbia River salmon fishing charter.'),
            self.ledger(source_row='5', state='WA', market='Washington',
                        locality='Westport',
                        business_name='WA Synthetic Five',
                        profile_url='https://fishingbooker.com/charters/view/900105',
                        platform='FishingBooker',
                        observed_fact='Bottomfish and salmon fishing charter.'),
        ]
        summary = self.run_intake(rows, headers=LEDGER_HEADERS)
        self.assertEqual(summary['platform_active'], 5)
        self.assertEqual(summary['platform_review'], 0)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual({row['state'] for row in active}, {'FL', 'GA', 'SC', 'OR', 'WA'})
        self.assertEqual([row['source_row'] for row in active], ['1', '2', '3', '4', '5'])

    def test_florida_named_market_is_not_a_state_mismatch(self):
        rows = [
            self.ledger(market='Florida Keys', state='FL'),
            self.ledger(
                source_row='1002',
                business_name='Synthetic Tampa Bay Guide',
                market='Tampa Bay and Sarasota',
                locality='Tampa',
                profile_url='https://captainexperiences.com/guides/synthetic-tampa-bay',
                observed_fact='Bay fishing charter for snook and redfish.',
            ),
        ]
        summary = self.run_intake(rows, headers=LEDGER_HEADERS)
        self.assertEqual(summary['platform_active'], 2)
        self.assertEqual(summary['platform_review'], 0)

    def test_optional_accepted_states_filter_still_works(self):
        summary = self.run_intake(
            [self.ledger(state='FL', market='Florida')],
            headers=LEDGER_HEADERS,
            accepted_states='Oregon,Washington',
        )
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 0)
        self.assertIn('out_of_state', review[0]['review_reason'])

    def test_held_identity_mismatch_stays_in_review(self):
        summary = self.run_intake([self.ledger(
            evidence_class='held',
            observed_fact='Identity mismatch against roster alias; hold for review.',
            business_name='Synthetic Held Guide',
            profile_url='https://captainexperiences.com/guides/synthetic-held-guide',
        )], headers=LEDGER_HEADERS)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 0)
        self.assertEqual(summary['platform_review'], 1)
        self.assertIn('held', review[0]['review_reason'])

    def test_ledger_uses_observed_offer_when_service_field_missing(self):
        summary = self.run_intake([self.ledger(
            evidence_class='platform_active',
            observed_fact='Named commercial fishing charter for tarpon.',
        )], headers=LEDGER_HEADERS)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertIn('fishing', active[0]['fishing_service'].casefold())
        self.assertEqual(active[0]['locality'], 'Islamorada')
        self.assertEqual(active[0]['source_row'], '1001')

    def test_non_fishing_closure_and_generic_search_stay_in_review(self):
        rows = [
            self.ledger(
                source_row='10',
                business_name='Synthetic Photo Workshop',
                profile_url='https://captainexperiences.com/guides/synthetic-photo',
                observed_fact='Kayak rental and photography workshop',
            ),
            self.ledger(
                source_row='11',
                business_name='Synthetic Closed Keys',
                profile_url='https://captainexperiences.com/guides/synthetic-closed-keys',
                observed_fact='Profile banner says permanently closed.',
            ),
            self.ledger(
                source_row='12',
                business_name='Synthetic Search Aggregate',
                profile_url='https://captainexperiences.com/search?q=florida+keys',
                observed_fact='Fishing guide search results page.',
            ),
            self.ledger(
                source_row='13',
                business_name='Synthetic City Route',
                profile_url='https://guidesly.com/book-a-guide/city/miami',
                platform='Guidesly',
                observed_fact='City aggregate fishing listings.',
            ),
        ]
        summary = self.run_intake(rows, headers=LEDGER_HEADERS)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_review'], 4)
        by_name = {row['business_name']: row['review_reason'] for row in review}
        self.assertIn('non_fishing', by_name['Synthetic Photo Workshop'])
        self.assertIn('explicit_closure', by_name['Synthetic Closed Keys'])
        self.assertIn('generic_search_url', by_name['Synthetic Search Aggregate'])
        self.assertIn('generic_search_url', by_name['Synthetic City Route'])

    def test_missing_locality_is_reviewed_for_marketplace_profiles(self):
        summary = self.run_intake([self.ledger(locality='')], headers=LEDGER_HEADERS)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 0)
        self.assertIn('missing_locality', review[0]['review_reason'])

    def test_captain_experiences_index_php_and_trip_namespaces(self):
        rows = [
            self.ledger(
                source_row='20',
                profile_url='https://captainexperiences.com/index.php/guides/synthetic-keys-charters',
            ),
            self.ledger(
                source_row='21',
                business_name='Synthetic Trip Listing',
                profile_url='https://captainexperiences.com/trip/55/sunset-snook',
                observed_fact='Named fishing trip for snook.',
            ),
        ]
        # First row should collapse with the same guide slug as /guides/...
        rows_with_dup = [
            self.ledger(
                source_row='19',
                profile_url='https://captainexperiences.com/guides/synthetic-keys-charters',
            ),
            *rows,
        ]
        summary = self.run_intake(rows_with_dup, headers=LEDGER_HEADERS)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 2)
        self.assertEqual(summary['duplicates_collapsed'], 1)
        keys = {row['profile_key'] for row in active}
        self.assertIn('captainexperiences.com|guide|synthetic-keys-charters', keys)
        self.assertIn('captainexperiences.com|trip|55/sunset-snook', keys)

    def test_anycreek_and_three_remaining_marketplace_defaults(self):
        rows = [
            self.ledger(
                source_row='30',
                platform='AnyCreek',
                business_name='Sandfly Guide Service',
                profile_url='https://anycreek.com/sandflyguideservice',
                state='GA',
                market='Georgia coast',
                locality='Savannah',
                observed_fact='Inshore fishing charter near Savannah.',
            ),
            self.ledger(
                source_row='31',
                platform='Guidesly',
                business_name="Grant's Outdoor Adventures",
                profile_url='https://guidesly.com/book-a-guide/guide-details/grants-outdoor-adventures',
                state='GA',
                market='Georgia',
                locality='Brunswick',
                observed_fact='Named commercial fishing charter.',
            ),
            self.ledger(
                source_row='32',
                platform='Guidesly',
                business_name="Grant's Outdoor Adventures Trip",
                profile_url=(
                    'https://guidesly.com/book-a-guide/guide-details/'
                    'grants-outdoor-adventures/half-day-inshore'
                ),
                state='GA',
                market='Georgia',
                locality='Brunswick',
                observed_fact='Named commercial fishing charter trip page.',
            ),
            self.ledger(
                source_row='33',
                platform='Chartrr',
                business_name='Aquatic Escapes',
                profile_url=(
                    'https://chartrr.com/charter/'
                    'aquatic-escapes-jd7436a3fh8mjqbfg0fjc5e5q985bqjp'
                ),
                state='FL',
                market='Tampa Bay and Sarasota',
                locality='Sarasota',
                observed_fact='Inshore fishing charter on Chartrr.',
            ),
            self.ledger(
                source_row='34',
                platform='Guidefitter',
                business_name='Synthetic Guidefitter Fishing',
                profile_url='https://guidefitter.com/hunt/19495-fishing-trips',
                state='SC',
                market='South Carolina',
                locality='Beaufort',
                observed_fact='Guided fishing trips listed on Guidefitter.',
            ),
        ]
        summary = self.run_intake(rows, headers=LEDGER_HEADERS)
        active = read_csv(self.output / 'platform_active.csv')
        # Guidesly guide + optional trip-slug share one stable guide-slug key.
        self.assertEqual(summary['platform_active'], 4)
        self.assertEqual(summary['duplicates_collapsed'], 1)
        keys = {row['profile_key'] for row in active}
        self.assertEqual(keys, {
            'anycreek.com|guide|sandflyguideservice',
            'guidesly.com|guide|grants-outdoor-adventures',
            'chartrr.com|charter|jd7436a3fh8mjqbfg0fjc5e5q985bqjp',
            'guidefitter.com|hunt|19495',
        })

    def test_already_known_alias_counts_separate_from_new_operators(self):
        # 5 live profiles: 3 new platform_active + 2 already_known with roster aliases.
        rows = [
            self.ledger(source_row='41', evidence_class='platform_active',
                        business_name='New Operator A',
                        profile_url='https://captainexperiences.com/guides/new-operator-a'),
            self.ledger(source_row='42', evidence_class='platform_active',
                        business_name='New Operator B',
                        profile_url='https://captainexperiences.com/guides/new-operator-b'),
            self.ledger(source_row='43', evidence_class='platform_active',
                        business_name='New Operator C',
                        profile_url='https://fishingbooker.com/charters/view/900143',
                        platform='FishingBooker'),
            self.ledger(
                source_row='44',
                evidence_class='already_known',
                business_name="Grant's Outdoor Adventures",
                profile_url='https://guidesly.com/book-a-guide/guide-details/grants-outdoor-adventures',
                platform='Guidesly',
                state='GA',
                market='Georgia',
                locality='Brunswick',
                observed_fact='Named commercial fishing charter.',
            ),
            self.ledger(
                source_row='45',
                evidence_class='already_known',
                business_name='Aquatic Escapes Charters',
                profile_url=(
                    'https://chartrr.com/charter/'
                    'aquatic-escapes-jd7436a3fh8mjqbfg0fjc5e5q985bqjp'
                ),
                platform='Chartrr',
                state='FL',
                market='Tampa Bay and Sarasota',
                locality='Sarasota',
                observed_fact='Inshore fishing charter on Chartrr.',
            ),
        ]
        # Roster uses name aliases that do not exact-match the ledger business_name.
        roster = [
            {'business_name': 'Grants Outdoor Adventures LLC', 'state': 'GA'},
            {'business_name': 'Aquatic Escapes LLC', 'state': 'FL'},
        ]
        summary = self.run_intake(rows, headers=LEDGER_HEADERS, roster=roster)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 5)
        self.assertEqual(summary['platform_active_new'], 3)
        self.assertEqual(summary['platform_active_known_roster_match'], 2)
        known = [row for row in active if row['known_status'] == 'already_known']
        self.assertEqual(len(known), 2)
        self.assertTrue(all(row['evidence_class'] == 'platform_active' for row in active))
        self.assertTrue(all(row['roster_match'] == 'already_known' for row in known))

    def test_guide_lead_column_aliases_are_accepted(self):
        fields = [
            'guide_name', 'evidence_url', 'fishing_service', 'departure',
            'listed_market', 'locality', 'observed_fact', 'checked_on',
        ]
        rows = [{
            'guide_name': 'Alias Creek Guides',
            'evidence_url': 'https://fishingbooker.com/charters/view/900001',
            'fishing_service': 'Salmon fishing charter',
            'departure': 'Oregon',
            'listed_market': 'Oregon',
            'locality': 'Newport',
            'observed_fact': 'Alias lead with fishing offer.',
            'checked_on': '2026-11-20',
        }]
        summary = self.run_intake(rows, headers=fields)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(active[0]['business_name'], 'Alias Creek Guides')

    def test_tracking_variants_dedupe_and_totals_reconcile(self):
        rows = [
            self.valid(
                profile_url='https://captainexperiences.com/guides/synthetic-tide-hook?utm_source=grok',
            ),
            self.valid(
                profile_url='https://www.captainexperiences.com/guides/synthetic-tide-hook/',
                observed_fact='Repeat export with trailing slash and www host.',
            ),
            self.valid(
                business_name='Other Active Guide',
                profile_url='https://fishingbooker.com/charters/view/900010',
                state='Washington',
                listed_market='Washington',
                locality='Westport',
                observed_fact='Second distinct profile.',
            ),
        ]
        summary = self.run_intake(rows)
        self.assertEqual(summary['input_rows'], 3)
        self.assertEqual(summary['platform_active'], 2)
        self.assertEqual(summary['duplicates_collapsed'], 1)
        self.assertTrue(summary['totals_reconcile'])

    def test_ambiguous_same_state_identities_keep_both_rows_in_review(self):
        rows = [
            self.valid(
                business_name='River Twin Guides',
                profile_url='https://captainexperiences.com/guides/river-twin-a',
            ),
            self.valid(
                business_name='River Twin Guides',
                profile_url='https://fishingbooker.com/charters/view/900020',
                observed_fact='Second marketplace profile for the same listed name and state.',
            ),
        ]
        summary = self.run_intake(rows)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_review'], 2)
        self.assertTrue(all('identity_collision' in row['review_reason'] for row in review))

    def test_repeated_execution_is_deterministic(self):
        rows = [
            self.ledger(),
            self.ledger(
                source_row='1002',
                profile_url='https://captainexperiences.com/guides/synthetic-keys-charters?utm_medium=repeat',
            ),
            self.ledger(
                source_row='1003',
                business_name='Synthetic Search Lead',
                profile_url='https://fishingbooker.com/charters?location=florida',
                observed_fact='Fishing search aggregate.',
            ),
        ]
        first = self.run_intake(rows, headers=LEDGER_HEADERS)
        first_active = (self.output / 'platform_active.csv').read_text(encoding='utf-8')
        first_review = (self.output / 'platform_review.csv').read_text(encoding='utf-8')
        first_summary = (self.output / 'summary.json').read_text(encoding='utf-8')
        second = self.run_intake(rows, headers=LEDGER_HEADERS)
        self.assertEqual(first, second)
        self.assertEqual(first_active, (self.output / 'platform_active.csv').read_text(encoding='utf-8'))
        self.assertEqual(first_review, (self.output / 'platform_review.csv').read_text(encoding='utf-8'))
        self.assertEqual(first_summary, (self.output / 'summary.json').read_text(encoding='utf-8'))

    def test_cli_nationwide_default_writes_outputs(self):
        write_csv(self.input_path, [self.ledger(
            state='SC',
            market='South Carolina',
            locality='Charleston',
            profile_url='https://guidefitter.com/hunt/19495-fishing-trips',
            platform='Guidefitter',
            observed_fact='Guided fishing trips listed on Guidefitter.',
        )], LEDGER_HEADERS)
        result = subprocess.run(
            ['python3', str(SCRIPT), str(self.input_path), '--output-dir', str(self.output)],
            capture_output=True, text=True, check=False, cwd=str(REPO),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(summary['platform_active_new'], 1)
        self.assertTrue(summary['totals_reconcile'])
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(active[0]['profile_key'], 'guidefitter.com|hunt|19495')
        self.assertEqual(active[0]['evidence_class'], 'platform_active')


if __name__ == '__main__':
    unittest.main()
