"""Verify the 2023Q1–2026Q3 data audit offline with the Python standard library."""

import calendar
import csv
import json
import math
import statistics
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit


DATA = Path(__file__).resolve().parents[1] / "data"
AUDIT = DATA / "audit"
BANKS = "jpm bac c wfc gs ms usb cof pnc tfc sofi happen ally syf bfh slm".split()
BALANCES = ("assets", "deposits", "otherFunding")
FLOWS = ("interestIncome", "depositExpense", "interestExpense", "nii")
RATES = {"assetYield": ("interestIncome", "assets"),
         "depositRate": ("depositExpense", "deposits"), "nim": ("nii", "assets")}
PERIODS = [f"{year}Q{q}" for year in range(2023, 2027)
           for q in range(1, 5) if (year, q) <= (2026, 3)]


def read_table(name):
    with (AUDIT / name).open(newline="") as handle:
        return list(csv.DictReader(handle))


def quarter_days(year, quarter):
    return sum(calendar.monthrange(year, m)[1] for m in range(3 * quarter - 2, 3 * quarter + 1))


def close(actual, expected, tolerance, label):
    if not math.isfinite(actual) or abs(actual - expected) > tolerance:
        raise ValueError(f"{label}: {actual} differs from {expected}")


def edgar(source):
    u = urlsplit(source)
    if u.hostname != "www.sec.gov" or not u.path.startswith("/Archives/edgar/data/"):
        raise ValueError(f"Missing EDGAR source: {source}")


def verify():
    rows = read_table("bank_quarters.csv")
    panel = {(r["bank"], r["period"]): r for r in rows}
    expected = {(bank, period) for bank in BANKS for period in PERIODS}
    if len(rows) != len(expected) or set(panel) != expected:
        raise ValueError("Missing or duplicate bank-quarter")
    annual = {(r["bank"], r["period"]): r for r in read_table("annual_inputs.csv")}
    derived = 0
    for bank in BANKS:
        company = json.loads((DATA / f"{bank}.json").read_text())
        series = {r["period"]: r for r in company["quarters"]}
        if set(series) != set(PERIODS):
            raise ValueError(f"{bank} has unexpected quarters")
        for period in PERIODS:
            r = panel[bank, period]
            label = f"{bank} {period}"
            year, quarter = int(period[:4]), int(period[-1])
            days, whole = quarter_days(year, quarter), 365 + calendar.isleap(year)
            edgar(r["source"])
            if series[period]["source"] != r["source"]:
                raise ValueError(f"{label}: filing references differ")
            for f in (*BALANCES, *FLOWS, *RATES):
                close(float(r[f]), series[period][f], 1e-7, f"{label} {f}")
            if min(float(r[f]) for f in BALANCES) <= 0 or float(r["depositExpense"]) > float(r["interestExpense"]):
                raise ValueError(f"{label}: inconsistent funding inputs")
            close(float(r["nii"]), float(r["interestIncome"]) - float(r["interestExpense"]),
                  2.01, f"{label} net interest income, USD millions")
            for rate, (flow, bal) in RATES.items():
                implied = float(r[flow]) / float(r[bal]) * 100 * whole / days
                # Allow for reporting precision, day count and documented product-rate differences.
                close(float(r[rate]), implied, max(.16, .027 * abs(float(r[rate]))), f"{label} {rate}")
            if r["method"] != "Calculated Q4":
                continue
            derived += 1
            if quarter != 4:
                raise ValueError(f"{label}: unexpected reconstruction")
            fy = annual[bank, f"{year}FY"]
            earlier = [panel[bank, f"{year}Q{i}"] for i in (1, 2, 3)]
            if r["supportingSources"].split(" | ") != [x["source"] for x in earlier] or r["source"] != fy["source"]:
                raise ValueError(f"{label}: reconstruction source mismatch")
            for f in BALANCES:
                first_nine = sum(float(x[f]) * quarter_days(year, i) for i, x in enumerate(earlier, 1))
                close(float(r[f]), (float(fy[f]) * whole - first_nine) / days, 1e-6, label + " " + f)
            for f in FLOWS:
                close(float(r[f]), float(fy[f]) - sum(float(x[f]) for x in earlier), 1e-6, label + " " + f)
            for rate, (flow, bal) in RATES.items():
                close(float(r[rate]), float(r[flow])/float(r[bal])*100*whole/days, 1e-6, label+" "+rate)
    daily = read_table("fred_daily.csv")
    means = read_table("market_quarters.csv")
    if len({r["date"] for r in daily}) != len(daily) or [r["period"] for r in means] != PERIODS:
        raise ValueError("Duplicate FRED dates or missing quarters")
    for r in means:
        for k in ("SOFR", "DGS2"):
            values = []
            for day in daily:
                dt = date.fromisoformat(day["date"])
                if day[k] and f"{dt.year}Q{(dt.month + 2)//3}" == r["period"]:
                    values.append(float(day[k]))
            close(len(values), int(r[k+"_observations"]), 0, k+" observations")
            close(statistics.mean(values), float(r[k]), 1e-7, r["period"]+" "+k)
    checks = read_table("q4_cross_checks.csv")
    for r in checks:
        edgar(r["source"])
        close(float(r["depositRate"]), float(panel[r["bank"], r["period"]]["depositRate"]), .01,
              "Q4 deposit rate cross-check within 1 basis point")
    print(f"{len(rows)} bank-quarters, {len(rows)-derived} from quarterly tables, {derived} reconstructed Q4s")
    print(f"{len(means)*2} FRED quarterly averages and {len(checks)} separate Q4 rate cross-checks passed")


if __name__ == "__main__":
    verify()
