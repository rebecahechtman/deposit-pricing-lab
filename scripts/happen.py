#!/usr/bin/env python3
"""Refresh Happen's consolidated quarterly balances and yields from SEC earnings releases.

SEC_USER_AGENT should identify the requester and provide a monitored contact e-mail.
With --url or --file, inspect one SEC earnings release rather than discovering filings.
A failed fetch or a changed source table leaves the current dataset untouched.
"""
import argparse
import datetime as dt
from html.parser import HTMLParser
import json
import math
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

CIK = "1409970"
ROOT = Path(__file__).resolve().parents[1]
DATASET = ROOT / "data" / "happen.json"
RELEASE = re.compile(r"q([1-4])(\d{2})exhibit991er\.htm[l]?$", re.I)
ROW_LABELS = (
    "total interest-earning assets",
    "interest-bearing deposits",
    "total interest-bearing liabilities",
    "net interest income and net interest margin",
)


class FinancialRows(HTMLParser):
    """Read cells by their rendered text so spacing and nested inline tags are harmless."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
        elif tag == "br" and self.cell is not None:
            self.cell.append(" ")

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None and self.row is not None:
            self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append([cell for cell in self.row if cell])
            self.row = self.cell = None


def filing_quarter(url):
    m = RELEASE.search(url)
    if not m:
        raise ValueError(f"Unexpected Happen quarterly exhibit filename: {url}")
    return f"20{m[2]}Q{m[1]}"


def extract(html, source):
    period = filing_quarter(source)
    parser = FinancialRows()
    parser.feed(html)
    data = {}
    for cells in parser.rows:
        if not cells:
            continue
        label = re.sub(r"\(\d+\)", "", cells[0]).strip().lower()
        if label not in ROW_LABELS or label in data:
            continue
        numbers = []
        for cell in cells[1:]:
            cell = cell.strip().replace(",", "").strip("$% ")
            if re.fullmatch(r"(?:\d+(?:\.\d+)?|[—–])", cell):
                numbers.append(float(cell) if cell not in ("—", "–") else 0.0)
        # The daily average balance table contains balance, income/expense and rate
        # for this quarter, comparison quarter, and prior-year comparison quarter.
        # Ignore summary balance-sheet tables that contain a similarly named row.
        count = 6 if label == ROW_LABELS[3] else 9
        if len(numbers) == count:
            data[label] = numbers
    if set(data) != set(ROW_LABELS):
        missing = sorted(set(ROW_LABELS) - set(data))
        raise ValueError(f"{period}: missing quarterly average-balance table rows: {missing}")
    a, d, l, n = (data[key] for key in ROW_LABELS)
    if abs((a[1] - l[1]) - n[0]) > 1 or l[0] < d[0] or d[1] > l[1]:
        raise ValueError(f"{period}: failed reported net-interest-income reconciliation")
    if min(a[0], d[0]) <= 0 or not math.isclose(n[0] / a[0] * 400, n[1], abs_tol=0.06):
        raise ValueError(f"{period}: inconsistent quarterly average balances or margin")
    return {
        "period": period,
        "assets": a[0] / 1000,
        "deposits": d[0] / 1000,
        "interestIncome": a[1] / 1000,
        "depositExpense": d[1] / 1000,
        "interestExpense": l[1] / 1000,
        "nii": n[0] / 1000,
        "assetYield": a[2],
        "depositRate": d[2],
        "nim": n[1],
        "otherFunding": (l[0] - d[0]) / 1000,
        "source": source,
    }


def fetch(url, user_agent):
    for attempt in range(3):
        try:
            time.sleep(0.2)
            with urlopen(Request(url, headers={"User-Agent": user_agent}), timeout=25) as response:
                return response.read().decode("utf-8")
        except HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2 ** (attempt + 1))


def new_releases(last_row, user_agent):
    filings = json.loads(fetch(f"https://data.sec.gov/submissions/CIK{CIK.zfill(10)}.json", user_agent))
    recent = filings["filings"]["recent"]
    last_period = last_row["period"]
    y, q = int(last_period[:4]), int(last_period[-1])
    first_day = dt.date(y + (q == 4), q % 4 * 3 + 1, 1).isoformat()
    releases = {}
    for form, items, accession, date in zip(recent["form"], recent["items"], recent["accessionNumber"], recent["filingDate"]):
        if date < first_day or form not in ("8-K", "8-K/A") or "2.02" not in items:
            continue
        directory = f"https://www.sec.gov/Archives/edgar/data/{CIK}/{accession.replace('-', '')}"
        index = json.loads(fetch(f"{directory}/index.json", user_agent))
        exhibits = [x["name"] for x in index["directory"]["item"] if RELEASE.fullmatch(x["name"])]
        if not exhibits:
            raise ValueError(f"Results filing {accession} has an unfamiliar exhibit. Review {directory} before updating.")
        for name in exhibits:
            source = f"{directory}/{name}"
            period = filing_quarter(source)
            if period >= last_period:
                # SEC recent filings are newest first; retain the most recent amendment.
                releases.setdefault(period, source)
    return [url for _, url in sorted(releases.items())]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="SEC earnings release exhibit URL")
    parser.add_argument("--file", type=Path, help="Offline release HTML; also provide --url for source attribution")
    parser.add_argument("--output", type=Path, default=DATASET)
    args = parser.parse_args()
    if args.file and not args.url:
        parser.error("--file requires --url")
    ua = os.getenv("SEC_USER_AGENT", "").strip()
    if not args.file and not ua:
        parser.error("Set SEC_USER_AGENT to an identifying organization/name and monitored contact email.")
    data = json.loads(args.output.read_text())
    quarters = {r["period"]: r for r in data["quarters"]}
    urls = [args.url] if args.url else new_releases(quarters[max(quarters)], ua)
    for url in urls:
        html = args.file.read_text() if args.file else fetch(url, ua)
        row = extract(html, url)
        quarters[row["period"]] = row
    ordered = [quarters[k] for k in sorted(quarters)]
    codes = [int(r["period"][:4]) * 4 + int(r["period"][-1]) for r in ordered]
    if any(b - a != 1 for a, b in zip(codes, codes[1:])):
        raise ValueError("Quarter gap: restore missing quarterly releases before updating")
    if ordered != data["quarters"]:
        data["quarters"] = ordered
        with tempfile.NamedTemporaryFile(dir=args.output.parent, prefix=".happen-", delete=False, mode="w") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(f.name, args.output)
    print(f"Happen: {len(ordered)} reported quarters through {ordered[-1]['period']}.")


if __name__ == "__main__":
    main()
