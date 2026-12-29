import unittest
from scraper.pravah_client import (
    TMC_TO_MCM,
    load_canonical_registry,
    match_canonical_dams,
    validate_and_normalize_record,
)


def _sample_entry(**overrides):
    base = {
        "slug": "panshet",
        "en": "Panshet",
        "mr": "पानशेत",
        "district": "Pune",
        "division": "Pune",
        "dead": 9.8,
        "live": 301.62,
        "gross": 311.42,
        "keys": ["panshet", "पानशेत"],
        "aliases_mr": [],
    }
    base.update(overrides)
    return base


def _sample_api_row(**overrides):
    base = {
        "dam_id": "5301001",
        "dam_name_en": "Panshet",
        "dam_name_mr": "पानशेत",
        "district": "Pune",
        "project_type": "Major",
        "date": "2026-12-28",
        "live_storage_mcum": "196.09",
        "gross_storage_mcum": "205.89",
        "designed_live_storage_tmc": f"{301.62 / TMC_TO_MCM:.5f}",
        "storage_percentage": "65.01",
        "lastyear_storage_mcum": "210.50",
    }
    base.update(overrides)
    return base


class TestPravahClient(unittest.TestCase):
    def test_registry_has_138_canonical_dams(self):
        reg = load_canonical_registry()
        self.assertEqual(len(reg), 138)

    def test_manual_barrage_suffix_matching(self):
        reg = [
            _sample_entry(slug="dhanegaon-high-level", en="Dhanegaon High Level", mr="धनेगाव", district="Beed", live=10.98, gross=10.98, keys=[]),
            _sample_entry(slug="kinwat-mangrul-h", en="Kinwat ( Mangrul ) H", mr="किनवट", district="Nanded", live=10.57, gross=10.57, keys=[]),
            _sample_entry(slug="wanjarkheda-high", en="Wanjarkheda High", mr="वाजरखेडा", district="Latur", live=3.60, gross=3.60, keys=[]),
        ]
        api_rows = [
            _sample_api_row(dam_id="5019003", dam_name_en="Dhanegaon High Level Barrage", district="Beed", designed_live_storage_tmc=str(10.98 / TMC_TO_MCM)),
            _sample_api_row(dam_id="5612075", dam_name_en="Kinwat ( Mangrul ) H L B", district="Nanded", designed_live_storage_tmc=str(10.57 / TMC_TO_MCM)),
            _sample_api_row(dam_id="5023000", dam_name_en="Wanjarkheda High level Barrage", district="Latur", designed_live_storage_tmc=str(3.60 / TMC_TO_MCM)),
        ]
        matched, unmatched = match_canonical_dams(reg, api_rows)
        self.assertEqual(unmatched, [])
        self.assertEqual(matched["dhanegaon-high-level"]["dam_id"], "5019003")
        self.assertEqual(matched["kinwat-mangrul-h"]["dam_id"], "5612075")
        self.assertEqual(matched["wanjarkheda-high"]["dam_id"], "5023000")

    def test_disambiguates_major_vs_minor_same_name(self):
        reg = [_sample_entry(slug="isapur", en="Isapur", mr="इसापूर", district="Yavatmal", live=964.0, gross=1279.0, keys=["isapur"])]
        api_rows = [
            _sample_api_row(dam_id="999", dam_name_en="Isapur", district="Akola", project_type="Minor", designed_live_storage_tmc=str(1.6 / TMC_TO_MCM)),
            _sample_api_row(dam_id="5052015", dam_name_en="Isapur", district="Yavatmal", project_type="Major", designed_live_storage_tmc=str(963.9 / TMC_TO_MCM)),
        ]
        matched, unmatched = match_canonical_dams(reg, api_rows)
        self.assertEqual(unmatched, [])
        self.assertEqual(matched["isapur"]["dam_id"], "5052015")

    def test_valid_record_normalizes_cleanly(self):
        rec, errs = validate_and_normalize_record(_sample_entry(), _sample_api_row())
        self.assertEqual(errs, [])
        self.assertIsNotNone(rec)
        self.assertEqual(rec["dam_slug"], "panshet")
        self.assertEqual(rec["reading_date"], "2026-12-28")
        self.assertAlmostEqual(rec["live_storage_mcm"], 196.09)
        self.assertIn("pravahaimwrd.in", rec["source_pdf"])
        self.assertIsNotNone(rec["last_year_pct"])

    def test_zero_last_year_stored_as_none(self):
        rec, errs = validate_and_normalize_record(_sample_entry(), _sample_api_row(lastyear_storage_mcum="0"))
        self.assertEqual(errs, [])
        self.assertIsNone(rec["last_year_pct"])

    def test_rejects_bad_records(self):
        entry = _sample_entry()
        self.assertIn("invalid_or_missing_date", validate_and_normalize_record(entry, _sample_api_row(date=None))[1])
        self.assertIn("live_missing", validate_and_normalize_record(entry, _sample_api_row(live_storage_mcum=None))[1])
        self.assertIn("gross_lt_live", validate_and_normalize_record(entry, _sample_api_row(gross_storage_mcum="100.0"))[1])
        self.assertIn("pct_mismatch", validate_and_normalize_record(entry, _sample_api_row(storage_percentage="12.0"))[1])
        self.assertIn("live_out_of_range", validate_and_normalize_record(entry, _sample_api_row(live_storage_mcum="500.0"))[1])

    def test_overflow_capped_at_100_allowed(self):
        entry = _sample_entry(live=100.0, gross=110.0)
        row = _sample_api_row(
            live_storage_mcum="103.5",
            gross_storage_mcum="113.3",
            designed_live_storage_tmc=str(100.0 / TMC_TO_MCM),
            storage_percentage="100.0",
        )
        rec, errs = validate_and_normalize_record(entry, row)
        self.assertEqual(errs, [])
        self.assertIsNotNone(rec)


if __name__ == "__main__":
    unittest.main()
