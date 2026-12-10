"""Refresh and validate the private dashboard, retaining the last accepted snapshot."""
import contextlib
import copy
import datetime as dt
import fcntl
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

from bank_data import DATA, GROUPS, atomic_json, dashboard_data
from filings import update_bank
from markets import SERIES, fetch_daily, summarize

ROOT = Path(__file__).resolve().parents[1]
SOURCES = tuple(bank for banks in GROUPS.values() for bank in banks) + ("markets",)


def now():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def contact():
    value = os.getenv("SEC_USER_AGENT", "").strip()
    file = ROOT / ".sec-contact"
    if not value and file.is_file():
        value = file.read_text(encoding="utf-8").strip()
    return value


@contextlib.contextmanager
def exclusive(data_dir):
    with (data_dir / ".refresh.lock").open("a+") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
        else:
            try:
                yield True
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)


def update_markets(old):
    today = now().date()
    result = summarize(fetch_daily(today), today)
    if any(result["latest"][k]["date"] < old["latest"][k]["date"] for k in SERIES):
        raise ValueError("Market feed ends before the saved quotes")
    if not {r["period"] for r in old["quarters"]}.issubset(r["period"] for r in result["quarters"]):
        raise ValueError("Market feed has missing historical quarters")
    if result["latest"] == old["latest"] and result["quarters"] == old["quarters"]:
        return old
    return result


def check_model(data):
    subprocess.run(["node", str(ROOT / "scripts" / "validate-outlook.cjs")],
                   input=json.dumps(data, allow_nan=False), capture_output=True, text=True, check=True, timeout=60)


def due(record, instant, has_contact):
    if not record or not record.get("checkedAt"):
        return True
    if record["status"] == "contact-required":
        return has_contact
    hours = 1 if record["status"] == "error" else 24
    return instant - dt.datetime.fromisoformat(record["checkedAt"]) >= dt.timedelta(hours=hours)


def failure_reason(error):
    if isinstance(error, subprocess.CalledProcessError):
        return "Historical or four-quarter model validation failed"
    if isinstance(error, FileNotFoundError):
        return "Required local file or runtime unavailable"
    if isinstance(error, OSError):
        return "Source connection or local file unavailable"
    return str(error)[:200]


class Refresh:
    def __init__(self, data_dir=DATA, offline=False):
        self.data_dir = data_dir
        self.state_path = data_dir / ".refresh_state.json"
        self.offline = offline
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.running = False
        self.sources = self.read_state()

    def read_state(self):
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def status(self):
        with self.lock:
            records = copy.deepcopy(self.sources)
            return dict(running=self.running, offline=self.offline, sources=records,
                        lastAttempt=max((r.get("checkedAt", "") for r in records.values()), default=None),
                        lastSuccess=max((r.get("lastSuccess", "") for r in records.values()), default=None))

    def cycle(self, force=False):
        if self.offline:
            return False
        with exclusive(self.data_dir) as acquired:
            if not acquired:
                return False
            records = self.read_state()
            agent = contact()
            instant = now()
            names = [s for s in SOURCES if force or due(records.get(s), instant, bool(agent))]
            if not names:
                with self.lock:
                    self.sources = records
                return True
            with self.lock:
                self.running = True
            try:
                self.update(names, records, agent)
            finally:
                with self.lock:
                    self.running = False
            return True

    def update(self, names, records, agent):
        saved = dashboard_data(self.data_dir)
        candidate = {**saved, "banks": list(saved["banks"])}
        index = {b["id"]: i for i, b in enumerate(candidate["banks"])}
        changed = []
        for name in names:
            status, reason = "ok", None
            try:
                if name == "markets":
                    new = update_markets(saved["markets"])
                    if new != saved["markets"]:
                        candidate["markets"] = new
                        changed.append(name)
                elif agent:
                    old = saved["banks"][index[name]]
                    new = update_bank(old, agent)
                    if new != old:
                        candidate["banks"][index[name]] = new
                        changed.append(name)
                else:
                    status = "contact-required"
            except (OSError, ValueError, KeyError, IndexError, ArithmeticError, TimeoutError) as error:
                status, reason = "error", failure_reason(error)
            record = records.setdefault(name, {})
            record.update(status=status, checkedAt=now().isoformat())
            record.pop("reason", None)
            if reason:
                record["reason"] = reason
        if changed:
            try:
                check_model(candidate)
                atomic_json(self.data_dir / "updated" / "snapshot.json", candidate)
            except (ValueError, OSError, subprocess.SubprocessError) as error:
                for name in changed:
                    records[name].update(status="error", reason=failure_reason(error))
            else:
                for name in changed:
                    records[name]["updatedAt"] = records[name]["checkedAt"]
        for name in names:
            if records[name]["status"]=="ok":
                records[name]["lastSuccess"] = records[name]["checkedAt"]
        atomic_json(self.state_path, records)
        with self.lock:
            self.sources = records

    def schedule(self):
        while not self.stop.is_set():
            try:
                self.cycle()
            except (OSError, ValueError, KeyError) as error:
                print("Refresh unavailable: " + failure_reason(error), file=sys.stderr)
            self.stop.wait(60)
