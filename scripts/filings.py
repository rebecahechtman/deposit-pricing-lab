"""Discover later SEC filings and validate each bank's proposed quarterly update."""
import calendar
import datetime as dt
import json
import re
from urllib.parse import urlsplit

import happen
import sofi
from filing_tables import annualizer, extract, fourth_quarter, validate

SUPPLEMENTS = {
    "bac": r"bac-1231\d{4}ex993",
    "usb": r"4q\d{2}earningssupplement",
    "cof": r"(ex992|ex99[-_.]?2|dex992|supplement)",
    "slm": r"(slm.*ex991|earningsrelease|dex991)",
}


def index_period(period):
    return int(period[:4])*4 + int(period[-1])


def directory(cik, accession):
    if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
        raise ValueError("Malformed filing accession")
    return f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}"


def filename(name):
    return bool(re.fullmatch(r"[\w.\-]+\.html?", name, re.I))


def quarter_end(value):
    day = dt.date.fromisoformat(value)
    if day.month%3 or day.day!=calendar.monthrange(day.year, day.month)[1]:
        raise ValueError("Filing period does not end on a calendar quarter")
    return f"{day.year}Q{day.month//3}"


def submissions(cik, earliest, fetch):
    url = "https://data.sec.gov/submissions/"
    filings = json.loads(fetch(url+"CIK"+cik.zfill(10)+".json"))["filings"]
    def entries(columns):
        fields = ("form", "reportDate", "filingDate", "accessionNumber", "primaryDocument", "items")
        return [dict(zip(fields, row)) for row in zip(*(columns[k] for k in fields), strict=True)]
    rows = entries(filings["recent"])
    if not rows:
        raise ValueError("SEC returned an empty submissions list")
    for archive in filings.get("files", []):
        if archive["filingTo"] >= earliest and re.fullmatch(r"CIK\d+-submissions-\d+\.json", archive["name"]):
            rows.extend(entries(json.loads(fetch(url+archive["name"]))))
    return sorted((r for r in rows if r["filingDate"]>=earliest), key=lambda r:(r["filingDate"],r["accessionNumber"]), reverse=True)


def reports(bank, last, fetch):
    source = urlsplit(last["source"])
    match = re.fullmatch(r"/Archives/edgar/data/(\d+)/\d+/[^/]+", source.path)
    if source.hostname!="www.sec.gov" or not match:
        raise ValueError("Missing source issuer for "+bank)
    cik = match[1]
    start = last["period"]
    since = f"{start[:4]}-{int(start[-1])*3:02d}-01"
    found = {}
    supplements = {}
    for filing in submissions(cik, since, fetch):
        form = filing["form"]
        doc = filing["primaryDocument"]
        folder = directory(cik, filing["accessionNumber"])
        if form in ("10-Q", "10-K", "10-Q/A", "10-K/A") and filing["reportDate"] and filename(doc):
            period = quarter_end(filing["reportDate"])
            if period < start or (form.startswith("10-K") != period.endswith("Q4")):
                continue
            found.setdefault(period, folder+"/"+doc)
        elif bank in SUPPLEMENTS and form in ("8-K","8-K/A") and "2.02" in filing["items"]:
            date = dt.date.fromisoformat(filing["filingDate"])
            period = f"{date.year-1}Q4"
            if period < start or date.month not in (1, 2):
                continue
            items = json.loads(fetch(folder+"/index.json"))["directory"]["item"]
            for item in items:
                name = item["name"]
                if filename(name) and re.search(SUPPLEMENTS[bank], name, re.I):
                    supplements.setdefault(period, []).append(folder+"/"+name)
    return found, supplements


def quarter_in_exhibit(html, year):
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", html)).lower()
    return re.search(r"(?:fourth quarter(?: of)?|4q|q4)\s*['’]?(?:"+str(year)+"|"+str(year)[2:]+r")\b", text) or (
        re.search(r"december\s+31,?\s+"+str(year), text) and re.search(r"three months|quarter ended|fourth quarter", text))


def update_bank(bank, contact, fetch=None):
    bank_id = bank["id"]
    history = {row["period"]:row for row in bank["quarters"]}
    latest = max(history)
    if fetch is None:
        fetch = lambda url: happen.fetch(url, contact)
    if bank_id in ("sofi","happen"):
        if bank_id=="sofi":
            urls = sofi.discover(latest, contact)
            parse = sofi.extract
        else:
            urls = happen.new_releases(history[latest], contact)
            parse = happen.extract
        for url in urls:
            if url==history[latest]["source"]:
                continue
            row = parse(fetch(url), url)
            validate(row, annualizer(row["period"]))
            history[row["period"]] = row
    else:
        regular, supplements = reports(bank_id, history[latest], fetch)
        for period in sorted(regular.keys() | supplements.keys()):
            existing = history.get(period, {})
            old_url = existing.get("source")
            urls = supplements.get(period, [])
            if old_url in urls and urls[0]==old_url:
                continue
            accepted = None
            for url in urls:
                html = fetch(url)
                if quarter_in_exhibit(html, int(period[:4])):
                    try:
                        accepted = extract(bank_id, html, period, url)
                        break
                    except (ValueError, IndexError, ArithmeticError):
                        continue
            if accepted is None:
                url = regular.get(period)
                if old_url and (url==old_url or (period.endswith("Q4") and existing.get("method")=="Filed quarter" and not urls)):
                    continue
                if not url or (bank_id=="slm" and period.endswith("Q4")):
                    raise ValueError(f"{period}: quarterly supplement needs review")
                if period.endswith("Q4"):
                    year = period[:4]
                    annual = extract(bank_id, fetch(url), year+"FY", url)
                    accepted = fourth_quarter(annual, [history[year+"Q"+str(q)] for q in (1,2,3)])
                else:
                    accepted = extract(bank_id, fetch(url), period, url)
            factor = annualizer(period)
            accepted["expenseImpliedDepositRate"] = accepted["depositExpense"]/accepted["deposits"]*100*factor
            funding = accepted["otherFunding"]
            accepted["otherFundingRate"] = ((accepted["interestExpense"]-accepted["depositExpense"])/funding*100*factor if funding else 0)
            history[period] = accepted
    order = sorted(history)
    if any(index_period(b)-index_period(a)!=1 for a, b in zip(order, order[1:])):
        raise ValueError("Unresolved gap between quarterly filings")
    return {**bank, "quarters":[history[p] for p in order]}
