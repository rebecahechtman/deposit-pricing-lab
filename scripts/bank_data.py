"""Read the private dashboard's bank panel and market history."""
import json
import os
import tempfile
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
GROUPS = {
    "largest": ("jpm", "bac", "c", "wfc", "gs", "ms", "usb", "cof", "pnc", "tfc"),
    "consumer": ("sofi", "happen", "ally", "syf", "bfh", "slm"),
}


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            json.dump(data, handle, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            handle.flush()
            os.fsync(handle.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def dashboard_data(data_dir=DATA):
    published = data_dir / "updated" / "snapshot.json"
    if published.is_file():
        return json.loads(published.read_text(encoding="utf-8"))
    banks = []
    for group, identifiers in GROUPS.items():
        for bank_id in identifiers:
            bank = json.loads((data_dir / f"{bank_id}.json").read_text(encoding="utf-8"))
            if bank["id"] != bank_id:
                raise ValueError(f"Bank ID does not match {bank_id}.json")
            banks.append({**bank, "peerGroup": group})
    markets = json.loads((data_dir / "markets.json").read_text(encoding="utf-8"))
    return {"banks": banks, "markets": markets}
