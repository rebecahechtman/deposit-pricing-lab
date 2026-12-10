"""Read consolidated average balances, interest flows and annualized rates from SEC tables."""
import calendar
import math
import re

from happen import FinancialRows

BALANCES = ("assets", "deposits", "otherFunding")
FLOWS = ("interestIncome", "depositExpense", "interestExpense", "nii")
RATES = {"assetYield": ("interestIncome", "assets"), "depositRate": ("depositExpense", "deposits"),
         "nim": ("nii", "assets")}
ASSETS = r"^total (?:interest.earning|earning) assets(?:$|\s|/|\()"
DEPOSITS = r"^(?:total )?interest.bearing deposit(?:s| liabilities| accounts)(?:$|\s|\()"
LIABILITIES = r"^total interest.bearing liabilities"


def days(year, quarter):
    return sum(calendar.monthrange(year, month)[1] for month in range(quarter * 3 - 2, quarter * 3 + 1))


def annualizer(period):
    return 1 if period.endswith("FY") else (365 + calendar.isleap(int(period[:4]))) / days(int(period[:4]), int(period[-1]))


def number(text):
    value = text.strip().replace(",", "").replace("%", "").replace("$", "").strip()
    if value in ("—", "–", "-"):
        return 0.0
    if re.fullmatch(r"\(?-?\d*\.?\d+\)?", value):
        return float(value.strip("()")) * (-1 if value.startswith("(") else 1)
    return None


class FilingRows:
    def __init__(self, html):
        parser = FinancialRows()
        parser.feed(html)
        self.rows = []
        for row in parser.rows:
            if not row:
                continue
            label = re.sub(r"\s+", " ", row[0]).strip().rstrip(":")
            values = [value for cell in row[1:] if (value := number(cell)) is not None]
            self.rows.append((label, values))

    def find(self, pattern, start=0, stop=None, accept=None):
        for index in range(max(0, start), min(len(self.rows), stop if stop is not None else len(self.rows))):
            label, values = self.rows[index]
            if re.search(pattern, label, re.I) and values and (accept is None or accept(values)):
                return index, values
        raise ValueError("Missing consolidated filing row: " + pattern)


def amounts(assets, deposits, liabilities, income, margin):
    return dict(assets=assets[0], interestIncome=assets[1], assetYield=assets[2],
                deposits=deposits[0], depositExpense=deposits[1], depositRate=deposits[2],
                otherFunding=liabilities[0]-deposits[0], interestExpense=liabilities[1],
                nii=income, nim=margin)


def goldman(rows, factor):
    def fields(label, balance_range, expense_range, with_rate=True):
        pattern = "^" + label + "$"
        def first(limits):
            return rows.find(pattern, accept=lambda v: limits[0] < v[0] < limits[1])[1][0]
        values = [first(balance_range), first(expense_range)]
        return values + [first((0, 15))] if with_rate else values
    a = fields("interest.earning assets", (400000, float("inf")), (5000, 170000))
    d = fields("interest.bearing deposits", (150000, float("inf")), (500, 50000))
    l = fields("interest.bearing liabilities", (400000, float("inf")), (1000, 170000), with_rate=False)
    nii = rows.find(r"^net interest income$", accept=lambda v: abs(v[0]-a[1]+l[1]) <= 1)[1][0]
    return amounts(a, d, l, nii, nii/a[0]*factor*100)


def morgan(rows, factor):
    for i, (label, _) in enumerate(rows.rows):
        if not re.fullmatch(r"interest.bearing liabilities", label, re.I):
            continue
        try:
            _, a = rows.find("^total$", i-10, i, lambda v: len(v)>=3 and v[0]>200000 and v[1]>1000)
            _, d = rows.find(r"^deposits\b", i, i+10, lambda v: len(v)>=3 and v[0]>100000)
            _, l = rows.find("^total$", i+3, i+35, lambda v: len(v)>=3 and v[0]>300000)
            _, n = rows.find("^net interest income and net interest rate spread", i+3, i+45)
            result = amounts(a, d, l, n[0], n[0]/a[0]*factor*100)
            validate(result, factor)
            return result
        except ValueError:
            continue
    raise ValueError("Missing Morgan Stanley consolidated average-balance table")


def citi(rows):
    i, a = rows.find(ASSETS, accept=lambda v: len(v)>=6 and v[0]>1000000 and v[1]>200000)
    width = 3 if a[2]>200000 else 2
    j, l = rows.find(LIABILITIES, i, i+100, lambda v: len(v)>=width*3 and v[0]>1000000 and v[1]>200000)
    markers = [k for k in range(i, j) if rows.rows[k][0].lower()=="deposits"]
    if not markers:
        raise ValueError("Missing Citi consolidated deposit group")
    _, d = rows.find("^total$", markers[-1]+1, j, lambda v: len(v)>=width*3 and v[0]>600000)
    _, n = rows.find("^total$", j+1, j+45, lambda v: len(v)>=width*3 and abs(v[0]-a[0])<2)
    def group(v):
        return [v[0], v[width], v[width*2]]
    return amounts(group(a), group(d), group(l), n[width], n[width*2])


def sallie(rows):
    i, a = rows.find(ASSETS, accept=lambda v: len(v)>=2 and v[0]>10000000 and 0<v[1]<20)
    _, broker = rows.find("^brokered deposits", i, i+35)
    _, retail = rows.find("^retail and other (?:interest.bearing )?deposits", i, i+35)
    _, l = rows.find(LIABILITIES, i, i+35)
    _, margin = rows.find("^net interest margin$", i, i+45)
    j, inc = rows.find("^total interest income$", accept=lambda v: v[0]>100000)
    _, dep = rows.find("^(deposits|interest expense on deposits)$", j, j+10)
    _, exp = rows.find("^total interest expense$", j, j+18)
    _, nii = rows.find("^net interest income$", j, j+25)
    balance = broker[0]+retail[0]
    rate = (broker[0]*broker[1]+retail[0]*retail[1])/balance
    return amounts([a[0]/1000, inc[0]/1000, a[1]], [balance/1000, dep[0]/1000, rate],
                   [l[0]/1000, exp[0]/1000], nii[0]/1000, margin[0])


def standard(bank, rows, period):
    annual = period.endswith("FY")
    factor = annualizer(period)
    def triple(v):
        if bank=="tfc":
            width = 3 if annual else 2
            return [v[0], v[2*width], v[width]]
        if bank=="pnc" and v[1]<50<v[2]:
            return [v[0], v[2], v[1]]
        return v[:3]
    def balance_row(v):
        if len(v)<3 or (bank=="tfc" and len(v)<(7 if annual else 5)):
            return False
        b, e, r = triple(v)
        return b>1000 and e>50 and 0.01<r<35 and abs(e/b*factor*100-r)<max(.55, .035*r)
    i, assets = rows.find(ASSETS, accept=balance_row)
    _, deposits = rows.find(DEPOSITS, i, i+65, accept=balance_row)
    _, liabilities = rows.find(LIABILITIES, i, i+85, accept=balance_row)
    a, d, l = map(triple, (assets, deposits, liabilities))
    if bank=="ally":
        _, n = rows.find("^net financing revenue and other interest income", i, i+85)
        _, m = rows.find("^net yield on interest.earning assets", i, i+85)
        nii, margin = n[0], m[0]
        diff = a[1]-l[1]-nii
        if diff:
            try:
                _, other = rows.find("^other liabilities", i, i+55, lambda v: len(v)>=3 and v[1]==diff)
            except ValueError:
                if abs(diff)>1:
                    raise
            else:
                l[1] += other[1]
    elif bank in ("cof","bfh","syf","usb"):
        _, n = rows.find(r"^net interest income(?:$|/spread|\s*\()", i, i+100)
        _, m = rows.find(r"^net interest margin(?:$|\s*\()", i, i+100)
        nii, margin = n[0], m[0]
    elif bank=="pnc":
        _, both = rows.find("^net interest (?:margin/income|income/margin)", i, i+85)
        nii, margin = (both[1], both[0]) if both[0]<50 else both[:2]
    elif bank=="tfc":
        _, both = rows.find("^(?:nim|net interest margin)/net interest income", i, i+70)
        nii, margin = both[3 if annual else 2], both[0]
    else:
        _, both = rows.find("^net interest (?:income(?:/yield| and net (?:interest )?yield| and net interest margin)|margin and net interest income)", i, i+85)
        nii, margin = both[:2]
    return amounts(a, d, l, nii, margin)


def validate(row, factor):
    if not all(math.isfinite(row[k]) for k in (*BALANCES, *FLOWS, *RATES)):
        raise ValueError("Nonfinite filing value")
    if min(row["assets"], row["deposits"])<=0 or row["otherFunding"]<0 or not 0<=row["depositExpense"]<=row["interestExpense"]:
        raise ValueError("Inconsistent balance or funding scope")
    if abs(row["nii"]-row["interestIncome"]+row["interestExpense"])>max(2, .00016*row["interestIncome"]):
        raise ValueError("Net interest income fails reconciliation")
    for rate, (flow, balance) in RATES.items():
        if abs(row[flow]/row[balance]*factor*100-row[rate])>max(.16, .027*abs(row[rate])):
            raise ValueError("Reported rate fails reconciliation: " + rate)


def extract(bank, html, period, source):
    rows = FilingRows(html)
    factor = annualizer(period)
    if bank=="gs":
        result = goldman(rows, factor)
    elif bank=="ms":
        result = morgan(rows, factor)
    elif bank=="c":
        result = citi(rows)
    elif bank=="slm":
        result = sallie(rows)
    else:
        result = standard(bank, rows, period)
    validate(result, factor)
    return dict(result, period=period, source=source, method="Filed year" if period.endswith("FY") else "Filed quarter")


def fourth_quarter(annual, previous):
    year = int(annual["period"][:4])
    if [r["period"] for r in previous] != [f"{year}Q{q}" for q in (1, 2, 3)]:
        raise ValueError("Q4 requires three earlier quarters from the same year")
    result = {}
    for key in BALANCES:
        earlier = sum(row[key]*days(year, q) for q, row in enumerate(previous, 1))
        result[key] = (annual[key]*(365+calendar.isleap(year))-earlier)/days(year, 4)
    for key in FLOWS:
        result[key] = annual[key]-sum(r[key] for r in previous)
    period = f"{year}Q4"
    for key, (flow, balance) in RATES.items():
        result[key] = result[flow]/result[balance]*annualizer(period)*100
    validate(result, annualizer(period))
    return dict(result, period=period, source=annual["source"], method="Calculated Q4",
                supportingSources=" | ".join(r["source"] for r in previous),
                notes="Full-year flows less Q1–Q3, with average balances weighted by calendar days.")
