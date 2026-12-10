"""Run the private Deposit Pricing Lab on this computer using Python 3."""
import argparse
import json
import mimetypes
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "scripts"))
from bank_data import DATA, dashboard_data
from refresh import Refresh

STATIC = {"/index.html", "/style.css", "/app.js", "/model.js", "/fieldnote.js", "/navigation.js", "/data-bundle.js", "/README.md"}
PAGES = {"/home", "/peers", "/scenario", "/history", "/method", "/about"}


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.respond(send_body=False)

    def do_GET(self):
        self.respond(send_body=True)

    def respond(self, send_body):
        host = self.headers.get("Host", "").lower()
        hosts = {"localhost", "127.0.0.1"}
        if host not in hosts and host not in {f"{name}:{self.server.server_port}" for name in hosts}:
            self.send_error(403)
            return
        path = urlsplit(self.path).path
        canonical = path.rstrip("/")
        if path in {"/", "/index.html"} or (path != canonical and canonical in PAGES):
            self.send_response(302)
            self.send_header("Location", canonical if canonical in PAGES else "/home")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        try:
            if path in PAGES:
                content = (ROOT / "index.html").read_bytes().replace(b'<html lang="en">', b'<html lang="en" data-page-paths>', 1)
                content_type = "text/html; charset=utf-8"
            elif path == "/api/data":
                refresh = self.server.refresh.status()
                payload = {**dashboard_data(), "refresh": refresh}
                content = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
                content_type = "application/json; charset=utf-8"
            elif path in STATIC:
                content = (ROOT / path[1:]).read_bytes()
                content_type = (mimetypes.guess_type(path)[0] or "application/octet-stream") + "; charset=utf-8"
            else:
                self.send_error(404)
                return
        except FileNotFoundError:
            self.send_error(404)
            return
        except (ValueError, OSError):
            self.send_error(503, "Local data unavailable")
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        if send_body:
            self.wfile.write(content)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765, help="Local TCP port (default 8765).")
    parser.add_argument("--offline", action="store_true", help="Serve saved data without contacting sources.")
    parser.add_argument("--refresh-once", action="store_true", help="Check all sources now and exit.")
    args = parser.parse_args()
    refresh = Refresh(DATA, args.offline)
    if args.refresh_once:
        if args.offline:
            parser.error("--refresh-once requires online mode")
        if not refresh.cycle(force=True):
            print("Another updater is already checking these sources.", file=sys.stderr)
            return 1
        records = refresh.status()["sources"]
        for name, record in sorted(records.items()):
            print(f"{name}: {record['status']}" + (" · " + record["reason"] if record.get("reason") else ""))
        return 0 if len(records) == 17 and all(r["status"] == "ok" for r in records.values()) else 1
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.refresh = refresh
        if not args.offline:
            threading.Thread(target=refresh.schedule, daemon=True).start()
        print(f"Private preview: http://127.0.0.1:{server.server_port}/  (Ctrl+C to close)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            refresh.stop.set()


if __name__ == "__main__":
    sys.exit(main())
