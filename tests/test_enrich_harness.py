import copy
import json
import tempfile
import unittest
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from enrich.baseline import compute_baseline, render_baseline
from enrich.checkpoint import empty_checkpoint, finished_ids, record_batch, write_checkpoint, load_checkpoint
from enrich.listings import load_listings, missing_fields, washington_source_key
from enrich.proposal import build_proposal
from enrich.prospects import collect_prospects, prospect_counts
from enrich.review import classify_field, review_record
from enrich.schema import SchemaError, validate_research_batch, validate_research_record
from enrich.select import select_targets
from enrich.__main__ import cmd_check


def source(url="https://example.test/guide"):
    return {
        "url": url,
        "source_type": "operator_site",
        "locator": "Home page lists the business name and trips.",
        "reviewed_on": "2026-12-27",
    }


def research_record(**overrides):
    record = {
        "guide_id": "wa-001",
        "name": "Aaron Berg",
        "state": "WA",
        "publication_approved": False,
        "web_presence": "solid_site",
        "web_presence_sources": [source("https://example.test/")],
        "fields": {
            "website": {
                "value": "https://example.test/",
                "confidence": 0.9,
                "sources": [source("https://example.test/")],
            },
            "phone": None,
            "advertised_species": {
                "value": ["Steelhead"],
                "confidence": 0.8,
                "sources": [source()],
            },
            "advertised_waters": None,
            "advertised_locations": None,
            "advertised_trip_types": None,
            "description": {
                "value": "Aaron Berg operates Bergsandsons Guided Fishing in Washington. Public pages describe guided steelhead trips.",
                "confidence": 0.7,
                "sources": [source()],
            },
        },
        "notes": ["Phone not published on the cited pages."],
    }
    record.update(overrides)
    return record


class EnrichHarnessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.listings = load_listings()
        cls.by_id = {row["guide_id"]: row for row in cls.listings}

    def test_loads_priority_states_and_stable_washington_ids(self):
        states = {row["state"] for row in self.listings}
        self.assertIn("WA", states)
        self.assertIn("OR", states)
        self.assertIn("ID", states)
        self.assertGreaterEqual(len(self.listings), 9000)
        self.assertIn("wa-001", self.by_id)
        self.assertEqual(self.by_id["wa-001"]["name"], "Aaron Berg")
        held = {
            washington_source_key(
                {"name": "Marc Bush", "business": "Twisted Waters Guide Service", "source": "WSGA"}
            )
        }
        self.assertTrue(held)
        self.assertFalse(any(row["name"] == "Marc Bush" and row["state"] == "WA" for row in self.listings))

    def test_selection_prefers_washington_and_most_missing_fields(self):
        targets = select_targets(self.listings, limit=25)
        self.assertEqual(len(targets), 25)
        self.assertTrue(all(row["state"] == "WA" for row in targets))
        counts = [row["missing_count"] for row in targets]
        self.assertEqual(counts, sorted(counts, reverse=True))
        skipped = select_targets(self.listings, limit=5, skip_ids={targets[0]["guide_id"]})
        self.assertNotEqual(skipped[0]["guide_id"], targets[0]["guide_id"])
        oregon = select_targets(self.listings, state="OR", field="website", limit=5)
        self.assertTrue(oregon)
        self.assertTrue(all("website" in row["missing_fields"] for row in oregon))

    def test_baseline_reports_missing_percentages(self):
        baseline = compute_baseline(self.listings)
        self.assertEqual(baseline["publication_approved"], False)
        self.assertEqual(baseline["listing_count"], len(self.listings))
        wa = next(row for row in baseline["states"] if row["state"] == "WA")
        self.assertEqual(wa["missing_pct"]["phone"], 100.0)
        self.assertEqual(wa["missing_pct"]["description"], 100.0)
        text = render_baseline(baseline)
        self.assertIn("Listing enrichment baseline", text)
        self.assertIn("| WA |", text)

    def test_schema_rejects_guesses_and_missing_sources(self):
        with self.assertRaises(SchemaError):
            validate_research_record(research_record(publication_approved=True))
        bad = research_record()
        bad["fields"]["website"]["sources"] = []
        with self.assertRaises(SchemaError):
            validate_research_record(bad)
        bad = research_record()
        bad["fields"]["phone"] = {"value": "call us", "confidence": 0.9, "sources": [source()]}
        with self.assertRaises(SchemaError):
            validate_research_record(bad)
        bad = research_record()
        bad["fields"]["description"]["value"] = "The best guide in Washington."
        with self.assertRaises(SchemaError):
            validate_research_record(bad)
        batch = {
            "schema_version": 1,
            "reviewed_on": "2026-12-27",
            "publication_approved": False,
            "records": [research_record()],
        }
        validate_research_batch(batch)

    def test_review_classifies_fill_conflict_and_unchanged(self):
        listing = {
            "guide_id": "OG.TEST",
            "name": "Test Guide",
            "business": "Test Business",
            "state": "OR",
            "existing": {
                "website": "www.example.test",
                "phone": None,
                "advertised_species": ["Steelhead"],
                "advertised_waters": [],
                "advertised_locations": [],
                "advertised_trip_types": [],
                "description": None,
            },
        }
        fill = classify_field("phone", None, {"value": "541-555-0100", "confidence": 0.8, "sources": [source()]})
        self.assertEqual(fill["classification"], "fill_empty")
        conflict = classify_field(
            "website",
            "www.example.test",
            {"value": "https://other.test/", "confidence": 0.8, "sources": [source()]},
        )
        self.assertEqual(conflict["classification"], "conflicts_existing")
        unchanged = classify_field(
            "advertised_species",
            ["Steelhead"],
            {"value": ["Steelhead"], "confidence": 0.8, "sources": [source()]},
        )
        self.assertEqual(unchanged["classification"], "unchanged")
        added = classify_field(
            "advertised_species",
            ["Steelhead"],
            {"value": ["Steelhead", "Chinook Salmon"], "confidence": 0.8, "sources": [source()]},
        )
        self.assertEqual(added["classification"], "fill_empty")
        reviewed = review_record(
            listing,
            validate_research_record(
                research_record(
                    guide_id="OG.TEST",
                    fields={
                        "website": {
                            "value": "https://other.test/",
                            "confidence": 0.6,
                            "sources": [source("https://other.test/")],
                        },
                        "phone": None,
                        "advertised_species": {
                            "value": ["Steelhead"],
                            "confidence": 0.8,
                            "sources": [source()],
                        },
                        "advertised_waters": {
                            "value": ["Deschutes River"],
                            "confidence": 0.8,
                            "sources": [source()],
                        },
                        "advertised_locations": None,
                        "advertised_trip_types": None,
                        "description": None,
                    },
                )
            ),
        )
        classes = {item["field"]: item["classification"] for item in reviewed["fields"]}
        self.assertEqual(classes["website"], "conflicts_existing")
        self.assertEqual(classes["advertised_waters"], "fill_empty")
        self.assertEqual(classes["advertised_species"], "unchanged")

    def test_proposal_stays_unpublished_and_checkpoint_skips_ids(self):
        listing = self.by_id["wa-001"]
        payload = {
            "schema_version": 1,
            "reviewed_on": "2026-12-27",
            "publication_approved": False,
            "batch_id": "test-batch",
            "records": [research_record(name=listing["name"])],
        }
        before = copy.deepcopy(listing)
        proposal = build_proposal(payload, self.listings)
        self.assertEqual(listing, before)
        self.assertIs(proposal["publication_approved"], False)
        self.assertTrue(all(record["publication_approved"] is False for record in proposal["records"]))
        self.assertTrue(proposal["records"][0]["proposed_additions"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "checkpoint.json"
            checkpoint = record_batch(empty_checkpoint(), batch_id="test-batch", guide_ids=["wa-001"], reviewed_on="2026-12-27")
            write_checkpoint(checkpoint, path)
            loaded = load_checkpoint(path)
            self.assertEqual(loaded["finished_ids"], ["wa-001"])
            self.assertEqual(finished_ids(path), {"wa-001"})

    def test_prospects_rank_weak_web_presence_only(self):
        proposal = {
            "records": [
                {
                    "guide_id": "wa-001",
                    "name": "Aaron Berg",
                    "state": "WA",
                    "web_presence": "no_website",
                    "before": {"phone": None},
                    "proposed_additions": [
                        {"field": "phone", "value": "509-555-0100"},
                    ],
                    "unchanged": [],
                },
                {
                    "guide_id": "wa-002",
                    "name": "Has Site",
                    "state": "WA",
                    "web_presence": "solid_site",
                    "before": {},
                    "proposed_additions": [],
                    "unchanged": [],
                },
            ]
        }
        rows = collect_prospects([proposal])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["url_status"], "no_website")
        self.assertEqual(prospect_counts(rows)["no_website"], 1)

    def test_missing_fields_helper(self):
        listing = self.by_id["wa-001"]
        missing = missing_fields(listing)
        self.assertIn("website", missing)
        self.assertIn("phone", missing)
        self.assertIn("description", missing)


class EnrichCheckTests(unittest.TestCase):
    def test_check_mode_runs_against_committed_or_generated_baseline(self):
        # --check requires committed baseline artifacts; generate them in the working tree if absent.
        from enrich.__main__ import BASELINE_JSON, BASELINE_MD, cmd_baseline

        if not BASELINE_MD.exists() or not BASELINE_JSON.exists():
            cmd_baseline(write=True)
        self.assertEqual(cmd_check(), 0)


if __name__ == "__main__":
    unittest.main()
