"""Offline filing-to-dashboard checks using the original audit and disposable snapshots."""
import copy
import csv
import datetime as dt
import html
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import refresh
from bank_data import DATA, dashboard_data
from filing_tables import BALANCES, FLOWS, RATES, extract
from filings import update_bank


def table(rows):
    return "<table>" + "".join("<tr>" + "".join("<td>" + html.escape(str(v)) + "</td>" for v in row)
                                + "</tr>" for row in rows) + "</table>"


def filing_fixture(bank, period):
    with (DATA / "audit" / "filing_table_rows.csv").open() as handle:
        rows = [[r["label"], *r["cells"].split(" | ")] for r in csv.DictReader(handle)
                if r["bank"] == bank and r["period"] == period]
    # Restore section headers and reading order omitted by the numeric-cell audit.
    if bank == "ms":
        rows.insert(1, ["Interest-bearing liabilities"])
        rows.insert(3, ["Borrowings"])
    if bank == "c":
        a, liabilities, deposits, income = rows
        rows = [a, ["Deposits"], deposits, liabilities, income]
    return table(rows)


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)
        for p in DATA.glob("[a-z]*.json"):
            shutil.copyfile(p, self.dir / p.name)
        self.runner = refresh.Refresh(self.dir)
        self.initial = dashboard_data(self.dir)
        self.banks = {b["id"]: b for b in self.initial["banks"]}

    def test_all_added_bank_parsers_from_audited_filing_rows(self):
        for bank, data in self.banks.items():
            if bank in ("sofi", "happen"):
                continue
            with self.subTest(bank=bank):
                expected = data["quarters"][-1]
                row = extract(bank, filing_fixture(bank, expected["period"]), expected["period"], expected["source"])
                for key in (*BALANCES, *FLOWS, *RATES):
                    self.assertAlmostEqual(row[key], expected[key], places=6)

    def test_filing_discovery_replays_last_known_quarter(self):
        bank = self.banks["syf"]
        old = {**bank, "quarters": bank["quarters"][:-1]}
        expected = bank["quarters"][-1]
        directory, doc = expected["source"].rsplit("/", 1)
        accession = directory.split("/")[-1]
        recent = {"form":["10-Q"], "reportDate":["2026-09-30"], "filingDate":["2026-10-27"],
                  "accessionNumber":[accession[:10]+"-"+accession[10:12]+"-"+accession[12:]], "primaryDocument":[doc], "items":[""]}
        def fetch(url):
            if url.startswith("https://data.sec.gov/submissions/"):
                return json.dumps({"filings":{"recent":recent, "files":[]}})
            self.assertEqual(url, expected["source"])
            return filing_fixture("syf", "2026Q3")
        result = update_bank(old, "private test contact", fetch)
        self.assertEqual(result["quarters"][-1]["nim"], expected["nim"])
        self.assertEqual(result["quarters"][-1]["source"], expected["source"])
        self.assertEqual(update_bank(result, "private test contact", fetch), result)
        gap = {**bank, "quarters":bank["quarters"][:-2]}
        with self.assertRaisesRegex(ValueError, "gap"):
            update_bank(gap, "private test contact", fetch)

    def test_bank_failure_does_not_block_market_and_rollback_is_atomic(self):
        bank = self.banks["syf"]
        new_row = {**bank["quarters"][-1], "period":"2026Q4"}
        revised = {**bank,"quarters":[*bank["quarters"], new_row]}
        quotes = copy.deepcopy(self.initial["markets"])
        quotes["latest"]["sofr"]["value"] += 0.01
        def bank_update(old, contact):
            if old["id"] == "gs":
                raise ValueError("Unrecognized filing layout")
            self.assertEqual(old["id"], "syf")
            return revised
        with patch.object(refresh, "update_bank", side_effect=bank_update), patch.object(refresh, "update_markets", return_value=quotes):
            self.runner.update(["syf","gs","markets"], {}, "test")
        self.assertEqual(self.runner.status()["sources"]["gs"]["status"], "error")
        accepted = dashboard_data(self.dir)
        self.assertEqual(accepted["markets"], quotes)
        self.assertEqual(next(b for b in accepted["banks"] if b["id"]=="gs"), self.banks["gs"])
        self.assertEqual(next(b for b in accepted["banks"] if b["id"]=="syf"), revised)
        committed = (self.dir / "updated" / "snapshot.json").read_bytes()
        with patch.object(refresh, "check_model", side_effect=subprocess.CalledProcessError(1, "node")), \
             patch.object(refresh, "update_markets", return_value=self.initial["markets"]):
            self.runner.update(["markets"], self.runner.read_state(), "")
        self.assertEqual(self.runner.status()["sources"]["markets"]["status"], "error")
        self.assertEqual((self.dir / "updated" / "snapshot.json").read_bytes(), committed)
        self.assertEqual(refresh.Refresh(self.dir).read_state(), self.runner.status()["sources"])

    def test_year_end_annual_filing_and_direct_quarterly_exhibit(self):
        for bank_id in ("syf", "slm"):
            with self.subTest(bank=bank_id):
                bank = self.banks[bank_id]
                old = {**bank, "quarters": [q for q in bank["quarters"] if q["period"] <= "2025Q3"]}
                q4 = next(q for q in bank["quarters"] if q["period"] == "2025Q4")
                directory, name = q4["source"].rsplit("/", 1)
                accession = directory.split("/")[-1]
                direct = bank_id == "slm"
                recent = {"form": ["8-K" if direct else "10-K"], "items": ["2.02" if direct else ""],
                          "filingDate": ["2026-01-22" if direct else "2026-02-12"],
                          "reportDate": ["2026-01-22" if direct else "2025-12-31"],
                          "primaryDocument": ["slm.htm" if direct else name],
                          "accessionNumber": [accession[:10]+"-"+accession[10:12]+"-"+accession[12:]]}
                def fetch(url):
                    if "data.sec.gov/submissions" in url:
                        return json.dumps({"filings":{"recent":recent}})
                    if url == directory+"/index.json":
                        return json.dumps({"directory":{"item":[{"name":name}]}})
                    self.assertEqual(url, q4["source"])
                    return ("Fourth quarter 2025" if direct else "") + filing_fixture(bank_id, "2025Q4" if direct else "2025FY")
                result = update_bank(old, "test", fetch)["quarters"][-1]
                for field in (*BALANCES, *FLOWS, *RATES):
                    self.assertAlmostEqual(result[field], q4[field], places=6)
                self.assertEqual(result["method"], q4["method"])

    def test_daily_quotes_and_retry_schedule(self):
        record = {"status":"ok", "checkedAt":"2026-12-10T12:00:00+00:00"}
        instant = dt.datetime.fromisoformat(record["checkedAt"])
        self.assertFalse(refresh.due(record, instant+dt.timedelta(hours=23), True))
        self.assertTrue(refresh.due(record, instant+dt.timedelta(days=1), True))
        record["status"] = "error"
        self.assertTrue(refresh.due(record, instant+dt.timedelta(hours=1), True))
        self.assertFalse(refresh.due(record, instant+dt.timedelta(minutes=59), True))
        with refresh.exclusive(self.dir) as outer, refresh.exclusive(self.dir) as inner:
            self.assertTrue(outer)
            self.assertFalse(inner)
        old = self.initial["markets"]
        bad = copy.deepcopy(old)
        bad["latest"]["sofr"]["date"] = "2020-01-01"
        with patch.object(refresh, "fetch_daily", return_value=""), patch.object(refresh, "summarize", return_value=bad):
            with self.assertRaisesRegex(ValueError, "before the saved"):
                refresh.update_markets(old)


if __name__ == "__main__":
    unittest.main()
