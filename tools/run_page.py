#!/usr/bin/env python3
"""Run one of the test pages in headless Chromium, in real time, and print what it reports.

test/render.html and test/smoke.html wait on the audio clock, so they can't be run with
--virtual-time-budget. When they finish they POST their result to /__result; this serves
the repo on 127.0.0.1, opens the page, prints that result and stops the browser.

    tools/run_page.py "test/render.html?fixture=london-drizzle"
    tools/run_page.py "test/render.html?fixture=phoenix-heat,houston-storms&seed=1"
    tools/run_page.py test/smoke.html          # needs the network: it uses the live forecast

Exit code: 0 with a result, 1 if the page reported an error or failure, 2 on a timeout.
"""

import argparse
import http.server
import subprocess
import sys
import threading
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def run(page, timeout_s):
    got = []
    finished = threading.Event()

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(REPO), **kw)

        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self.send_response(204)
            self.end_headers()
            if self.path == "/__result":
                got.append(body.decode(errors="replace"))
                finished.set()

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/{page.lstrip('/')}"
    browser = subprocess.Popen(
        [str(REPO / "tools/headless.sh"), "--autoplay-policy=no-user-gesture-required", url],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        finished.wait(timeout_s)
    finally:
        browser.terminate()  # headless.sh stops Chromium and removes its temp files
        try:
            browser.wait(30)
        except subprocess.TimeoutExpired:
            browser.kill()
        server.shutdown()
    return got[0] if got else None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("page", help='page and query, relative to the repo, e.g. "test/render.html?fixture=oslo-snow"')
    ap.add_argument("--timeout", type=int, default=900, help="seconds to wait (default 900; a Pi 4 is slow)")
    args = ap.parse_args()

    result = run(args.page, args.timeout)
    if result is None:
        print(f"no result after {args.timeout} s", file=sys.stderr)
        return 2
    print(result)
    return 1 if any(line.startswith(("ERROR", "FAIL")) for line in result.splitlines()) else 0


if __name__ == "__main__":
    sys.exit(main())
