"""Optional browser measurement of the scratch artifact (requires Playwright/Chromium)."""

import functools
import http.server
import json
import pathlib
import statistics
import sys
import threading
import time

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def measure(directory):
    handler = functools.partial(QuietHandler, directory=directory)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
                try:
                    page = browser.new_page(viewport={"width": 390, "height": 844})
                    started = time.perf_counter()
                    page.goto(f"http://127.0.0.1:{server.server_port}", wait_until="load")
                    search = page.locator("#search")
                    search.wait_for(state="visible")
                    ready_ms = (time.perf_counter() - started) * 1000
                    rows = page.locator("[data-assessment-row]")
                    target = page.locator(f'[data-addon-id="synthetic:{rows.count()}"] h3').inner_text()
                    samples = []
                    for _ in range(7):
                        search.fill("")
                        started = time.perf_counter()
                        search.fill(target)
                        page.wait_for_function("document.querySelector('#results').textContent === '1 add-on shown'")
                        page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
                        samples.append((time.perf_counter() - started) * 1000)
                    detail = rows.filter(visible=True).locator("details.evidence")
                    detail.locator("summary").click()
                    assert detail.get_attribute("open") is not None
                    assert detail.locator(".dimensions").is_visible()
                    return {
                        "browser": browser.version,
                        "viewport": "390x844",
                        "readyMs": round(ready_ms, 2),
                        "filterMedianMs": round(statistics.median(samples), 2),
                        "filterSlowestMs": round(max(samples), 2),
                        "filterRuns": len(samples),
                        "detailOpened": True,
                        "horizontalOverflow": page.evaluate("document.documentElement.scrollWidth > innerWidth"),
                    }
                finally:
                    browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    print(json.dumps(measure(pathlib.Path(sys.argv[1]))))
