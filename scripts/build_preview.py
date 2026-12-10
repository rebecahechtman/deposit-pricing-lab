"""Build a completely local, single-file dashboard and optional review package."""
import argparse
import base64
import json
import re
import zipfile
from pathlib import Path

from bank_data import dashboard_data

ROOT = Path(__file__).resolve().parents[1]
PREVIEW_NAME = "Deposit_Pricing_Preview.html"


def write_bundle():
    snapshot = dashboard_data()
    payload = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    js = "window.PROJECT_DATA=" + payload.replace("<", r"\u003c") + ";\n"
    (ROOT / "data-bundle.js").write_text(js, encoding="utf-8")


def project_file(name):
    path = (ROOT / name).resolve()
    if ROOT not in path.parents or not path.is_file():
        raise ValueError(f"Expected a local asset: {name}")
    return path.read_text(encoding="utf-8")


def inline_file(html):
    readme = base64.b64encode(project_file("README.md").encode("utf-8")).decode("ascii")
    html = html.replace('href="README.md"', f'href="data:text/markdown;base64,{readme}"')

    def inline_style(match):
        return "<style>\n" + project_file(match.group(1)) + "\n</style>"

    def inline_script(match):
        body = project_file(match.group(1))
        if "</script" in body.lower():
            raise ValueError(f"Script needs escaping for inline delivery: {match.group(1)}")
        return "<script>\n" + body + "\n</script>"

    html = re.sub(r'<link\b(?=[^>]*rel=["\']stylesheet["\'])[^>]*href=["\']([^"\']+)["\'][^>]*>', inline_style, html, flags=re.I)
    pattern = r'<script\b[^>]*src=["\']([^"\']+)["\'][^>]*>\s*</script>'
    # External defer scripts execute after document parsing. Preserve that order
    # when inlining them by placing the entire group at the end of the body.
    scripts = [inline_script(m) for m in re.finditer(pattern, html, flags=re.I)]
    html = re.sub(pattern, "", html, flags=re.I)
    return html.replace("</body>", "\n".join(scripts) + "\n</body>")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "review")
    parser.add_argument("--zip", action="store_true", help="Include editable sources alongside the preview")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    write_bundle()
    output = args.out / PREVIEW_NAME
    output.write_text(inline_file(project_file("index.html")), encoding="utf-8")
    print(output)
    if args.zip:
        archive_path = args.out / "Deposit_Pricing_Project.zip"
        with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(output, PREVIEW_NAME)
            for name in (".gitignore", ".github/workflows/pages.yml"):
                archive.write(ROOT / name, "project/" + name)
            for file in sorted(ROOT.iterdir()):
                if file.is_file() and file.suffix in {".css", ".js", ".html", ".md", ".py", ".txt"}:
                    archive.write(file, "project/" + file.name)
            for dirname in ("data", "scripts", "tests"):
                for file in sorted((ROOT / dirname).rglob("*")):
                    if file.is_file() and file.suffix in {".json", ".py", ".js", ".cjs", ".md", ".csv"} and "__pycache__" not in file.parts and not any(p.startswith(".") for p in file.relative_to(ROOT).parts):
                        archive.write(file, "project/" + file.relative_to(ROOT).as_posix())
        print(archive_path)


if __name__ == "__main__":
    main()
