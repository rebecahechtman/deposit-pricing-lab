"""Refresh SoFi's consolidated quarterly results from SEC earnings exhibits."""

import argparse
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from happen import FinancialRows, fetch


CIK = "1818874"
DATASET = Path(__file__).resolve().parents[1] / "data" / "sofi.json"
CURRENT = re.compile(r"a?(20\d\d)q([1-4])earningsrelease\.html?", re.I)
EARLIER = re.compile(r"q([1-4])(20\d\d)earningsrelease\.html?", re.I)
LABELS = (
    "total interest-earning assets",
    "total interest-bearing deposits",
    "total interest-bearing liabilities",
    "net interest income",
    "net interest margin",
)


def period_for(filename):
    match = CURRENT.fullmatch(filename)
    if match:
        return f"{match[1]}Q{match[2]}"
    match = EARLIER.fullmatch(filename)
    if match:
        return f"{match[2]}Q{match[1]}"
    return None


def extract(html, source):
    period = period_for(urlsplit(source).path.split("/")[-1])
    if not period:
        raise ValueError("Unknown earnings release filename")
    document = FinancialRows()
    document.feed(html)
    group = {}
    for row in document.rows:
        if not row:
            continue
        label = row[0].strip().lower().rstrip(":")
        if label == LABELS[0]:
            group = {}
        elif label not in LABELS or LABELS[0] not in group:
            continue
        values = []
        for text in row[1:]:
            value = text.strip().replace(",", "").replace("%", "").strip()
            if re.fullmatch(r"\d+(?:\.\d+)?", value):
                values.append(float(value))
        group[label] = values
        if len(group) != len(LABELS):
            continue
        assets, deposits, liabilities, income, margin = (group[key] for key in LABELS)
        if min(len(assets), len(deposits), len(liabilities)) < 3 or not income or not margin:
            continue
        if min(assets[0], deposits[0]) <= 0 or liabilities[0] < deposits[0] or liabilities[1] < deposits[1]:
            continue
        if abs(assets[1] - liabilities[1] - income[0]) > 2:
            continue
        # The year-to-date table repeats the same row labels. Only quarterly
        # interest flows can reconcile to the annualized margin and asset yield.
        if (abs(income[0] / assets[0] * 400 - margin[0]) > 0.16 or
                abs(assets[1] / assets[0] * 400 - assets[2]) > 0.20):
            continue
        return {
            "period": period, "assets": assets[0] / 1000, "deposits": deposits[0] / 1000,
            "interestIncome": assets[1] / 1000, "depositExpense": deposits[1] / 1000,
            "interestExpense": liabilities[1] / 1000, "nii": income[0] / 1000,
            "assetYield": assets[2], "depositRate": deposits[2], "nim": margin[0],
            "otherFunding": (liabilities[0] - deposits[0]) / 1000, "source": source,
        }
    raise ValueError(f"{period}: no reconciling quarterly average-balance table found")


def discover(last_period, contact):
    url = "https://data.sec.gov/submissions/CIK0001818874.json"
    recent = json.loads(fetch(url, contact))["filings"]["recent"]
    year, quarter = int(last_period[:4]), int(last_period[-1])
    since = f"{year + (quarter == 4):04d}-{(quarter % 4) * 3 + 1:02d}-01"
    found = {}
    for form, items, accession, date in zip(recent["form"], recent["items"], recent["accessionNumber"], recent["filingDate"]):
        if date < since or form not in ("8-K", "8-K/A") or "2.02" not in items:
            continue
        folder = f"https://www.sec.gov/Archives/edgar/data/{CIK}/{accession.replace('-', '')}"
        listing = json.loads(fetch(folder + "/index.json", contact))["directory"]["item"]
        names = [item["name"] for item in listing if period_for(item["name"])]
        if not names:
            raise ValueError("Unknown earnings-release exhibit in " + folder)
        for name in names:
            period = period_for(name)
            if period >= last_period:
                found.setdefault(period, folder + "/" + name)
    return [found[period] for period in sorted(found)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="Direct SEC earnings exhibit URL")
    parser.add_argument("--file", type=Path, help="Read a saved exhibit offline with --url")
    parser.add_argument("--output", type=Path, default=DATASET)
    args = parser.parse_args()
    contact = os.environ.get("SEC_USER_AGENT", "").strip()
    if args.file and not args.url:
        parser.error("--file requires --url for attribution")
    if not args.file and not contact:
        parser.error("Set SEC_USER_AGENT to a name and monitored contact address")

    dataset = json.loads(args.output.read_text())
    rows = {r["period"]: r for r in dataset["quarters"]}
    sources = [args.url] if args.url else discover(max(rows), contact)
    for url in sources:
        content = args.file.read_text() if args.file else fetch(url, contact)
        row = extract(content, url)
        rows[row["period"]] = row
    order = sorted(rows)
    indices = [int(p[:4]) * 4 + int(p[-1]) for p in order]
    if any(b - a != 1 for a, b in zip(indices, indices[1:])):
        raise ValueError("Unresolved gap between quarterly filings")
    updated = [rows[p] for p in order]
    if updated != dataset["quarters"]:
        dataset["quarters"] = updated
        with tempfile.NamedTemporaryFile(mode="w", dir=args.output.parent, delete=False) as temporary:
            json.dump(dataset, temporary, indent=2)
            temporary.write("\n")
        try:
            os.replace(temporary.name, args.output)
        finally:
            Path(temporary.name).unlink(missing_ok=True)
    print(f"SoFi: {len(updated)} quarters through {order[-1]}.")


if __name__ == "__main__":
    main()
