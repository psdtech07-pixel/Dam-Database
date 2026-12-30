import json
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

WEB_DATA = Path(__file__).resolve().parent.parent / "web" / "data"


class TestWebExportsAndGeo(unittest.TestCase):
    def test_latest_json_has_all_138_dams_with_maharashtra_coords(self):
        data = json.loads((WEB_DATA / "latest.json").read_text(encoding="utf-8"))
        dams = data["dams"]
        self.assertEqual(len(dams), 138)
        for slug, d in dams.items():
            self.assertIsNotNone(d.get("lat"), f"{slug} missing lat")
            self.assertIsNotNone(d.get("lng"), f"{slug} missing lng")
            self.assertTrue(15.5 <= float(d["lat"]) <= 22.3, f"{slug} lat out of bounds: {d['lat']}")
            self.assertTrue(72.5 <= float(d["lng"]) <= 81.2, f"{slug} lng out of bounds: {d['lng']}")
            self.assertIn(d.get("macro_basin"), {"Godavari", "Krishna", "Tapi", "Konkan / West-Flowing", "Narmada"})

    def test_maharashtra_geojson_districts(self):
        geo = json.loads((WEB_DATA / "maharashtra_districts.geojson").read_text(encoding="utf-8"))
        self.assertEqual(geo.get("type"), "FeatureCollection")
        dists = {f["properties"]["district"] for f in geo["features"]}
        self.assertEqual(len(geo["features"]), 35)
        for renamed in ("Ahilyanagar", "Chhatrapati Sambhajinagar", "Dharashiv"):
            self.assertIn(renamed, dists)

    def test_analytics_and_all_dams_and_rss_valid(self):
        an = json.loads((WEB_DATA / "analytics.json").read_text(encoding="utf-8"))
        self.assertEqual(len(an["clusters"]), 4)
        self.assertIn("per_dam", an)
        self.assertGreaterEqual(len(an["per_dam"]), 138)

        all_d = json.loads((WEB_DATA / "all_dams_latest.json").read_text(encoding="utf-8"))
        self.assertGreater(all_d["total"], 3000)

        root = ET.fromstring((WEB_DATA / "feed.xml").read_text(encoding="utf-8"))
        self.assertEqual(root.tag, "rss")
        items = root.findall("./channel/item")
        self.assertGreaterEqual(len(items), 1)

        rt = json.loads((WEB_DATA / "region_trends.json").read_text(encoding="utf-8"))
        for key in ("ALL", "Pune", "Kokan", "Nashik", "Chhatrapati Sambhajinagar", "Amravati", "Nagpur"):
            self.assertIn(key, rt)
            self.assertGreater(len(rt[key]), 1350)
            self.assertEqual(rt[key][0]["d"], "2022-05-03")


if __name__ == "__main__":
    unittest.main()
