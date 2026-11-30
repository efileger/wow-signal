"""Optional browser measurement of the scratch artifact (requires Playwright/Chromium)."""

import functools
import http.server
import json
import pathlib
import statistics
import sys
import threading
import time

from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def painted(page):
    page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")


def summary(samples):
    return {"medianMs": round(statistics.median(samples), 2), "slowestMs": round(max(samples), 2), "runs": len(samples)}


def measure_discovery(page, search):
    category = page.locator("#category")
    rows = page.locator("[data-discovery-row]")
    count, target = page.evaluate("""() => {
      const matching = [...document.querySelectorAll('[data-discovery-row]')]
        .filter(row => row.dataset.categories.split(' ').includes('professions'));
      const target = matching.find(row => row.dataset.id.startsWith('synthetic:discovery:'));
      return [matching.length, target.querySelector('h2').textContent.trim()];
    }""")
    category_samples, query_samples = [], []
    stage = "reset controls"
    failure = None
    detail_opened = False
    try:
        for _ in range(7):
            stage = "reset controls"
            search.fill("")
            category.select_option("all")
            stage = "select professions category"
            started = time.perf_counter()
            category.select_option("professions")
            page.wait_for_function("count => document.querySelector('#results').textContent === `${count} projects shown`", arg=count)
            painted(page)
            category_samples.append((time.perf_counter() - started) * 1000)
            stage = "enter a name within category"
            started = time.perf_counter()
            search.fill(target)
            page.wait_for_function("document.querySelector('#results').textContent === '1 project shown'")
            painted(page)
            query_samples.append((time.perf_counter() - started) * 1000)
        stage = "open source disclosure"
        detail = rows.filter(visible=True).locator("details")
        detail.locator("summary").click()
        assert detail.get_attribute("open") is not None
        assert detail.get_by_text("GitHub search").first.is_visible()
        detail_opened = True
    except PlaywrightTimeout:
        failure = {"stage": stage, "message": "Playwright action timed out (30 seconds)"}
    return {
        "category": "professions",
        "categoryMatches": count,
        "categoryFilter": summary(category_samples) if category_samples else None,
        "nameWithinCategory": summary(query_samples) if query_samples else None,
        "detailOpened": detail_opened,
        **({"failure": failure} if failure else {}),
    }



def measure(directory, discovery=False):
    handler = functools.partial(QuietHandler, directory=directory)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
                try:
                    page = browser.new_page(viewport={"width": 390, "height": 844})
                    started = time.perf_counter()
                    page.goto(f"http://127.0.0.1:{server.server_port}" + ("/catalog/" if discovery else "/"), wait_until="load")
                    search = page.locator("#search")
                    search.wait_for(state="visible")
                    ready_ms = (time.perf_counter() - started) * 1000
                    if discovery:
                        return {
                            "browser": browser.version,
                            "viewport": "390x844",
                            "readyMs": round(ready_ms, 2),
                            **measure_discovery(page, search),
                            "horizontalOverflow": page.evaluate("document.documentElement.scrollWidth > innerWidth"),
                        }
                    rows = page.locator("[data-assessment-row]")
                    target = page.locator(f'[data-addon-id="synthetic:{rows.count()}"] h3').inner_text()
                    samples = []
                    for _ in range(7):
                        search.fill("")
                        started = time.perf_counter()
                        search.fill(target)
                        page.wait_for_function("document.querySelector('#results').textContent === '1 add-on shown'")
                        painted(page)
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
    print(json.dumps(measure(pathlib.Path(sys.argv[1]), "--discovery" in sys.argv)))
