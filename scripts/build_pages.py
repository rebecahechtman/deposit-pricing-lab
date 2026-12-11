"""Build the public site from the latest validated data and public source timestamps."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

from bank_data import DATA, atomic_json, dashboard_data
from refresh import SOURCES, check_model

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ("style.css", "app.js", "navigation.js", "model.js", "fieldnote.js", "README.md")


def build(output, data_dir=DATA):
    state = data_dir / ".refresh_state.json"
    saved = data_dir / "updated" / "source-checks.json"
    source = state if state.is_file() else saved
    raw = json.loads(source.read_text(encoding="utf-8")) if source.is_file() else {}
    fields = ("status", "checkedAt", "lastSuccess", "updatedAt")
    records = {name: {key: raw[name][key] for key in fields if key in raw[name]}
               for name in SOURCES if name in raw}
    data = dashboard_data(data_dir)
    check_model(data)
    checked = [record["checkedAt"] for record in records.values() if record.get("checkedAt")]
    data["refresh"] = {"hosted": True, "sources": records, "lastAttempt": max(checked, default=None)}
    output.mkdir(parents=True, exist_ok=True)
    for name in ASSETS:
        shutil.copyfile(ROOT / name, output / name)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (output / "data-bundle.js").write_text("window.PROJECT_DATA=" + payload.replace("<", r"\u003c") + ";\n", encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    for name in (*ASSETS, "data-bundle.js"):
        version = hashlib.sha256((output / name).read_bytes()).hexdigest()[:16]
        attribute = "src" if name.endswith(".js") else "href"
        html = html.replace(f'{attribute}="{name}"', f'{attribute}="{name}?v={version}"')
    (output / "index.html").write_text(html, encoding="utf-8")
    if records and state.is_file():
        atomic_json(saved, records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "_site")
    build(parser.parse_args().out)
