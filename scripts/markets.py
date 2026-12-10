"""Refresh quarterly benchmark averages and latest observations from FRED's daily CSV."""
import argparse
import calendar
import csv
import datetime as dt
import io
import json
import os
import sys
import tempfile
import urllib.parse
import urllib.request
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
START = dt.date(2022, 1, 1)
SERIES = {"sofr": "SOFR", "twoYear": "DGS2"}
SOURCES = {key: "https://fred.stlouisfed.org/series/" + code for key, code in SERIES.items()}


def quarter(day):
    return day.year, (day.month - 1) // 3 + 1


def period(year, number):
    return f"{year}Q{number}"


def fetch_daily(as_of):
    query = urllib.parse.urlencode({
        "id": ",".join(SERIES.values()), "cosd": START.isoformat(), "coed": as_of.isoformat()
    })
    url = "https://fred.stlouisfed.org/graph/fredgraph.csv?" + query
    request = urllib.request.Request(url, headers={"User-Agent": "DepositPricingLab/1.0 (local course project)"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read().decode("utf-8-sig")


def summarize(csv_text, as_of):
    reader = csv.DictReader(io.StringIO(csv_text))
    columns = reader.fieldnames or []
    date_column = next((name for name in ("observation_date", "DATE") if name in columns), None)
    if not date_column or not set(SERIES.values()).issubset(columns):
        raise ValueError("The FRED response is missing expected columns.")
    history = {key: defaultdict(list) for key in SERIES}
    latest = {}
    previous = None
    for row in reader:
        day = dt.date.fromisoformat(row[date_column])
        if previous and day <= previous:
            raise ValueError("The FRED dates must be unique and ascending.")
        previous = day
        if not START <= day <= as_of:
            continue
        for key, code in SERIES.items():
            raw = (row[code] or "").strip()
            if raw in {"", "."}:
                continue
            value = Decimal(raw)
            if not value.is_finite():
                raise ValueError(f"Invalid {code} observation on {day}.")
            history[key][quarter(day)].append((day, value))
            latest[key] = {"date": day.isoformat(), "value": float(value)}
    if set(latest) != set(SERIES):
        raise ValueError("The response is missing benchmark observations.")

    quarters = []
    year, number = quarter(START)
    available_through = min(dt.date.fromisoformat(point["date"]) for point in latest.values())
    while (year, number) < quarter(as_of):
        start = dt.date(year, number * 3 - 2, 1)
        end = dt.date(year, number * 3, calendar.monthrange(year, number * 3)[1])
        # Around a quarter boundary, FRED can still be publishing the last
        # business day's rates. Wait until both feeds cover that boundary.
        if available_through < end:
            break
        row = {"period": period(year, number)}
        for key, code in SERIES.items():
            points = history[key][(year, number)]
            # Each benchmark has a different publication holiday calendar. The
            # edge and sample checks catch truncation without imputing holidays.
            if (len(points) < 55 or (points[0][0] - start).days > 6
                    or (end - points[-1][0]).days > 6):
                raise ValueError(f"Incomplete daily {code} history in {row['period']}.")
            row[key] = round(float(sum(val for _, val in points) / len(points)), 6)
            row[key + "Observations"] = len(points)
        quarters.append(row)
        year, number = (year + 1, 1) if number == 4 else (year, number + 1)
    if not quarters:
        raise ValueError("No completed quarters to publish.")
    return {
        "asOf": as_of.isoformat(), "quarters": quarters, "latest": latest,
        "sources": SOURCES,
        "aggregation": "Arithmetic mean of each series' available daily observations during completed calendar quarters. Rates are in percent. Missing or holiday observations are excluded."
    }


def save(snapshot, output):
    if output.exists():
        old = json.loads(output.read_text(encoding="utf-8"))
        for key in SERIES:
            if snapshot["latest"][key]["date"] < old["latest"][key]["date"]:
                raise ValueError("The source is older than the saved benchmark snapshot.")
        if len(snapshot["quarters"]) < len(old["quarters"]):
            raise ValueError("The new response has less history than the saved snapshot.")
        if old == snapshot:
            return
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent,
                                     prefix=".markets-", delete=False) as file:
        temp = Path(file.name)
        try:
            json.dump(snapshot, file, indent=2, ensure_ascii=False, allow_nan=False)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp, output)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, help="Read a saved FRED daily CSV instead of downloading.")
    parser.add_argument("--as-of", type=dt.date.fromisoformat, default=dt.datetime.now(dt.timezone.utc).date())
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "markets.json")
    args = parser.parse_args()
    csv_text = args.csv.read_text(encoding="utf-8-sig") if args.csv else fetch_daily(args.as_of)
    snapshot = summarize(csv_text, args.as_of)
    save(snapshot, args.output)
    print(f"Market history includes {len(snapshot['quarters'])} quarters through {snapshot['quarters'][-1]['period']}.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, ArithmeticError) as error:
        sys.exit(str(error))
