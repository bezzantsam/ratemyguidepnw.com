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

HEADERS = [
    'business_name', 'profile_url', 'fishing_service', 'state', 'listed_market',
    'observed_fact', 'checked_date', 'website', 'visible_price', 'instant_booking',
    'listing_status',
]


def write_csv(path: Path, rows: list[dict], fieldnames: list[str] | None = None) -> None:
    fields = fieldnames or HEADERS
    with path.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator='\n')
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, '') for field in fields})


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

    def run_intake(self, rows: list[dict], *, roster: list[dict] | None = None,
                   aliases: bool = False, platforms: list[dict] | None = None,
                   accepted_states: str = 'Oregon,Washington') -> dict:
        if aliases:
            fields = [
                'guide_name', 'evidence_url', 'fishing_service', 'departure',
                'listed_market', 'observed_fact', 'checked_on', 'website',
                'visible_price', 'instant_booking', 'listing_status',
            ]
            mapped = []
            for row in rows:
                mapped.append({
                    'guide_name': row.get('business_name', row.get('guide_name', '')),
                    'evidence_url': row.get('profile_url', row.get('evidence_url', '')),
                    'fishing_service': row.get('fishing_service', ''),
                    'departure': row.get('state', row.get('departure', '')),
                    'listed_market': row.get('listed_market', ''),
                    'observed_fact': row.get('observed_fact', ''),
                    'checked_on': row.get('checked_date', row.get('checked_on', '')),
                    'website': row.get('website', ''),
                    'visible_price': row.get('visible_price', ''),
                    'instant_booking': row.get('instant_booking', ''),
                    'listing_status': row.get('listing_status', ''),
                })
            write_csv(self.input_path, mapped, fields)
        else:
            write_csv(self.input_path, rows)

        kwargs = {
            'input_paths': [self.input_path],
            'output_dir': self.output,
            'accepted_states': intake.parse_states(accepted_states),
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
            'observed_fact': 'Individual guide profile lists salmon trips from Astoria.',
            'checked_date': '2026-11-20',
            'website': '',
            'visible_price': '',
            'instant_booking': '',
            'listing_status': 'active',
        }
        row.update(overrides)
        return row

    def test_valid_profile_without_owner_site_is_platform_active(self):
        summary = self.run_intake([self.valid()])
        active = read_csv(self.output / 'platform_active.csv')
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(summary['platform_review'], 0)
        self.assertTrue(summary['totals_reconcile'])
        self.assertEqual(len(active), 1)
        self.assertEqual(len(review), 0)
        self.assertEqual(active[0]['evidence_class'], 'platform_active')
        self.assertEqual(active[0]['website'], '')
        self.assertEqual(
            active[0]['profile_url'],
            'https://captainexperiences.com/guides/synthetic-tide-hook',
        )
        self.assertEqual(active[0]['observed_fact'],
                         'Individual guide profile lists salmon trips from Astoria.')
        self.assertEqual(active[0]['checked_date'], '2026-11-20')
        self.assertEqual(active[0]['listed_market'], 'Oregon')

    def test_guide_lead_column_aliases_are_accepted(self):
        summary = self.run_intake([self.valid(
            business_name='Alias Creek Guides',
            profile_url='https://fishingbooker.com/charters/view/900001',
        )], aliases=True)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(active[0]['business_name'], 'Alias Creek Guides')
        self.assertEqual(active[0]['profile_url'],
                         'https://fishingbooker.com/charters/view/900001')

    def test_generic_search_url_goes_to_review(self):
        summary = self.run_intake([self.valid(
            profile_url='https://captainexperiences.com/search?q=oregon+fishing',
        )])
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 0)
        self.assertEqual(summary['platform_review'], 1)
        self.assertIn('generic_search_url', review[0]['review_reason'])

    def test_non_fishing_and_tour_only_go_to_review(self):
        rows = [
            self.valid(
                business_name='Synthetic Harbor Rentals',
                profile_url='https://captainexperiences.com/guides/synthetic-harbor-rentals',
                fishing_service='Kayak rental and photography workshop',
            ),
            self.valid(
                business_name='Synthetic Whale Only',
                profile_url='https://captainexperiences.com/guides/synthetic-whale-only',
                fishing_service='Whale watching tour only',
            ),
        ]
        summary = self.run_intake(rows)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_review'], 2)
        reasons = {row['business_name']: row['review_reason'] for row in review}
        self.assertIn('non_fishing', reasons['Synthetic Harbor Rentals'])
        self.assertIn('tour_only', reasons['Synthetic Whale Only'])

    def test_closed_and_out_of_state_go_to_review(self):
        rows = [
            self.valid(
                business_name='Synthetic Closed Outfit',
                profile_url='https://captainexperiences.com/guides/synthetic-closed-outfit',
                listing_status='permanently closed',
                observed_fact='Profile banner says permanently closed.',
            ),
            self.valid(
                business_name='Synthetic Florida Charter',
                profile_url='https://fishingbooker.com/charters/view/900002',
                state='Florida',
                listed_market='Florida',
            ),
            self.valid(
                business_name='Synthetic Mismatch Guide',
                profile_url='https://captainexperiences.com/guides/synthetic-mismatch',
                state='Washington',
                listed_market='Oregon',
            ),
        ]
        summary = self.run_intake(rows)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_review'], 3)
        by_name = {row['business_name']: row['review_reason'] for row in review}
        self.assertIn('explicit_closure', by_name['Synthetic Closed Outfit'])
        self.assertIn('out_of_state', by_name['Synthetic Florida Charter'])
        self.assertIn('state_mismatch', by_name['Synthetic Mismatch Guide'])

    def test_tracking_variants_dedupe_and_totals_reconcile(self):
        rows = [
            self.valid(
                profile_url='https://captainexperiences.com/guides/synthetic-tide-hook?utm_source=grok&utm_campaign=export',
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
                observed_fact='Second distinct profile.',
            ),
        ]
        summary = self.run_intake(rows)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['input_rows'], 3)
        self.assertEqual(summary['platform_active'], 2)
        self.assertEqual(summary['duplicates_collapsed'], 1)
        self.assertEqual(summary['accounted_rows'], 3)
        self.assertTrue(summary['totals_reconcile'])
        self.assertEqual(len(active), 2)
        # Exact first-seen source URL is preserved, not the normalized form.
        self.assertIn('utm_source=grok', active[0]['profile_url'])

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
        self.assertEqual(summary['platform_active'], 0)
        self.assertEqual(summary['platform_review'], 2)
        self.assertEqual(len(review), 2)
        self.assertTrue(all('identity_collision' in row['review_reason'] for row in review))
        urls = {row['profile_url'] for row in review}
        self.assertEqual(urls, {
            'https://captainexperiences.com/guides/river-twin-a',
            'https://fishingbooker.com/charters/view/900020',
        })

    def test_roster_same_state_match_flags_without_forcing_review(self):
        roster = [{'business_name': 'Synthetic Tide Hook Outfitters', 'state': 'Oregon'}]
        summary = self.run_intake([self.valid()], roster=roster)
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(summary['platform_active'], 1)
        self.assertEqual(active[0]['roster_match'], 'Synthetic Tide Hook Outfitters')

    def test_roster_name_only_cross_state_stays_in_review(self):
        roster = [{'business_name': 'Synthetic Tide Hook Outfitters', 'state': 'Washington'}]
        summary = self.run_intake([self.valid()], roster=roster)
        review = read_csv(self.output / 'platform_review.csv')
        self.assertEqual(summary['platform_active'], 0)
        self.assertEqual(summary['platform_review'], 1)
        self.assertIn('identity_collision', review[0]['review_reason'])

    def test_configurable_platform_patterns(self):
        platforms = [{
            'domain': 'example-guides.test',
            'path_pattern': '/guides/{slug}',
        }]
        summary = self.run_intake([self.valid(
            profile_url='https://example-guides.test/guides/synthetic-custom',
        )], platforms=platforms)
        self.assertEqual(summary['platform_active'], 1)

    def test_repeated_execution_is_deterministic(self):
        rows = [
            self.valid(),
            self.valid(
                profile_url='https://captainexperiences.com/guides/synthetic-tide-hook?utm_medium=repeat',
            ),
            self.valid(
                business_name='Synthetic Search Lead',
                profile_url='https://fishingbooker.com/charters?location=oregon',
            ),
        ]
        first = self.run_intake(rows)
        first_active = (self.output / 'platform_active.csv').read_text(encoding='utf-8')
        first_review = (self.output / 'platform_review.csv').read_text(encoding='utf-8')
        first_summary = (self.output / 'summary.json').read_text(encoding='utf-8')
        second = self.run_intake(rows)
        self.assertEqual(first, second)
        self.assertEqual(first_active, (self.output / 'platform_active.csv').read_text(encoding='utf-8'))
        self.assertEqual(first_review, (self.output / 'platform_review.csv').read_text(encoding='utf-8'))
        self.assertEqual(first_summary, (self.output / 'summary.json').read_text(encoding='utf-8'))

    def test_cli_writes_outputs_and_prints_summary(self):
        write_csv(self.input_path, [self.valid(
            profile_url='https://fishingbooker.com/charters/view/900030',
            state='WA',
            listed_market='Washington',
            website='https://synthetic-owner.example/',
            visible_price='$350',
            instant_booking='yes',
        )])
        result = subprocess.run(
            [
                'python3', str(SCRIPT),
                str(self.input_path),
                '--output-dir', str(self.output),
            ],
            capture_output=True, text=True, check=False, cwd=str(REPO),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary['totals_reconcile'])
        self.assertEqual(summary['platform_active'], 1)
        self.assertTrue((self.output / 'platform_active.csv').is_file())
        self.assertTrue((self.output / 'platform_review.csv').is_file())
        self.assertTrue((self.output / 'summary.json').is_file())
        active = read_csv(self.output / 'platform_active.csv')
        self.assertEqual(active[0]['website'], 'https://synthetic-owner.example/')
        self.assertEqual(active[0]['visible_price'], '$350')
        self.assertEqual(active[0]['instant_booking'], 'yes')


if __name__ == '__main__':
    unittest.main()
