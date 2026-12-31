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


def track_search(page):
    # Sample in the browser before navigation finishes. Waiting for load or a
    # Playwright poll must not advance the timestamp of the first usable frame.
    page.add_init_script("""{
      function sample() {
        const field = document.querySelector('#search');
        if (field?.checkVisibility({visibilityProperty: true, opacityProperty: true}) &&
            !field.matches(':disabled, [readonly]') && !field.closest('[inert]')) {
          window.searchReadyMs = performance.now();
        } else if (performance.now() < 30_000) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    }""")


def ready_time(page):
    return page.wait_for_function("() => window.searchReadyMs").json_value()


def check_delayed_resources(browser, url):
    page = browser.new_page(viewport={"width": 390, "height": 844})
    try:
        track_search(page)
        pending = []
        page.route("**/forever.webp", lambda route: pending.append(route), times=1)
        with page.expect_request("**/forever.webp"):
            page.goto(url, wait_until="domcontentloaded")
        ready = ready_time(page)
        pending.pop().continue_()
        page.wait_for_load_state("load")
        assert ready == ready_time(page) < page.evaluate("performance.getEntriesByType('navigation')[0].loadEventEnd")

        for failure in (None, {"status": 503}, {"json": []}, {"json": {}}):
            pending = []
            page.route("**/catalog/search.json", lambda route: pending.append(route), times=1)
            with page.expect_request("**/catalog/search.json"):
                page.goto(url)
            first = page.locator("[data-discovery-row]").first
            before = first.bounding_box()["y"]
            assert not page.locator("#search").is_visible()
            if failure is None:
                released = page.evaluate("performance.now()")
                pending.pop().continue_()
                page.locator("#search").wait_for()
                assert ready_time(page) >= released
            else:
                pending.pop().fulfill(**failure)
                page.get_by_role("link", name="try again").wait_for()
                assert not page.locator("#search").is_visible()
            assert abs(first.bounding_box()["y"] - before) < 1, "Search moved the first card"
    finally:
        page.close()


def measure_discovery(page, search, published=False):
    category = page.locator("#category")
    rows = page.locator("[data-discovery-row]")
    total, count, target = page.evaluate("""async published => {
      const entries = await (await fetch('/catalog/search.json')).json();
      const matching = entries.filter(row => row.categories.includes('professions'));
      const target = matching.findLast(row =>
        (published ? !row.notice : row.terms.includes("benchmark-synthetic/")) &&
        matching.filter(other => other.terms.includes(row.name.toLowerCase())).length === 1);
      if (!target) throw new Error('No distinct profession project');
      return [entries.length, matching.length, target.name];
    }""", published)
    assert rows.count() <= 40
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
            page.wait_for_function("count => document.querySelector('#results').textContent.includes(count > 40 ? `of ${count} matching projects` : `${count} project${count === 1 ? '' : 's'} shown`)", arg=count)
            assert page.locator("#search-results li").count() <= 40
            painted(page)
            category_samples.append((time.perf_counter() - started) * 1000)
            stage = "enter a name within category"
            started = time.perf_counter()
            search.fill(target)
            page.wait_for_function("document.querySelector('#results').textContent === '1 project shown'")
            painted(page)
            query_samples.append((time.perf_counter() - started) * 1000)
        # Untimed navigation and edge controls, distinct from latency samples.
        search.fill("")
        if count > 40:
            first = page.locator("#search-results h2").first.inner_text()
            page.get_by_role("button", name="Next results").click()
            assert page.locator("#search-page-label").inner_text().startswith("Page 2 of ")
            assert page.locator("#search-results h2").first.inner_text() != first
            page.get_by_role("button", name="Previous results").click()
            assert page.locator("#search-results h2").first.inner_text() == first
        search.fill("nonexistent-benchmark-name")
        assert page.locator("#empty").is_visible()
        assert page.locator("#search-results li").count() == 0
        search.fill(target)
        stage = "open matching evidence card"
        page.get_by_role("link", name="View project and evidence").click()
        card = rows.filter(has=page.get_by_role("heading", name=target, exact=True))
        detail = card.locator("details").filter(has=page.locator("[data-grounded-revision]"))
        detail.get_by_text("Evidence & sources", exact=True).click()
        assert detail.get_attribute("open") is not None
        assert detail.locator("[data-grounded-revision]").is_visible()
        assert detail.get_by_text("GitHub search").first.is_visible()
        page.go_back()
        search.wait_for(state="visible")
        assert search.input_value() == target
        assert category.input_value() == "professions"
        assert page.locator("#search-results li").count() == 1
        page.get_by_role("button", name="Clear filters").click()
        assert search.input_value() == "" and category.input_value() == "all"
        assert rows.first.is_visible()
        # Static browse remains usable without JS, unlike the search enhancement.
        url = page.url.split("/catalog/")[0] + "/catalog/"
        stage = "browse without JavaScript"
        no_js = page.context.browser.new_page(java_script_enabled=False, viewport={"width": 320, "height": 800})
        try:
            no_js.goto(url)
            assert not no_js.locator("#search").is_visible()
            assert not no_js.locator("#search-status").is_visible()
            assert no_js.locator("[data-discovery-row]").count() == min(40, total)
            next_link = no_js.get_by_role("link", name="Next page")
            if total > 40:
                next_link.click()
                # A new URL can be visible while the HTML is still arriving.
                no_js.wait_for_url(url + "page/2/", wait_until="load")
                assert no_js.locator("[data-discovery-row]").count() == min(40, total - 40)
                no_js.get_by_role("link", name="Previous page").click()
                no_js.wait_for_url(url, wait_until="load")
                assert no_js.locator("[data-discovery-row]").count() == min(40, total)
            else:
                assert next_link.count() == 0
            assert not no_js.evaluate("document.documentElement.scrollWidth > innerWidth")
        finally:
            no_js.close()
        stage = "browse while the image or search index loads"
        check_delayed_resources(page.context.browser, url)
        detail_opened = True
    except PlaywrightTimeout:
        failure = {"stage": stage, "message": "Playwright action timed out (30 seconds)"}
    return {
        "category": "professions",
        "target": target,
        "categoryMatches": count,
        "categoryFilter": summary(category_samples) if category_samples else None,
        "nameWithinCategory": summary(query_samples) if query_samples else None,
        "detailOpened": detail_opened,
        **({"failure": failure} if failure else {}),
    }


def search_ready(page, url):
    track_search(page)
    # Finish loading other assets for the separate transfer measurement.
    page.goto(url, wait_until="load")
    return page.locator("#search"), ready_time(page)


def initial_transfer(page):
    # Include the navigation, search metadata and assets that finish after
    # controls become usable. This is a local, uncompressed server.
    return page.evaluate("""() => ({
      encodedBodyBytes: [...performance.getEntriesByType('navigation'),
        ...performance.getEntriesByType('resource')].reduce((n, entry) => n + entry.encodedBodySize, 0),
      searchIndexBytes: performance.getEntriesByType('resource').find(entry =>
        entry.name.endsWith('/catalog/search.json')).encodedBodySize
    })""")


def throttled_ready(browser, url):
    # One cold run at 1.6 Mbps and 150 ms added latency; do not claim live
    # CDN conditions or participant experience from this controlled sample.
    page = browser.new_page(viewport={"width": 390, "height": 844})
    try:
        client = page.context.new_cdp_session(page)
        client.send("Network.enable")
        client.send("Network.setCacheDisabled", {"cacheDisabled": True})
        client.send("Network.emulateNetworkConditions", {
            "offline": False, "latency": 150,
            "downloadThroughput": 200_000, "uploadThroughput": 200_000,
        })
        _, elapsed = search_ready(page, url)
        return {"readyMs": round(elapsed, 2), "latencyMs": 150, "downloadBytesPerSecond": 200_000,
                "samples": 1, **initial_transfer(page)}
    finally:
        page.close()


def measure(directory, discovery=False, published=False):
    handler = functools.partial(QuietHandler, directory=directory)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
                try:
                    page = browser.new_page(viewport={"width": 390, "height": 844})
                    url = f"http://127.0.0.1:{server.server_port}" + ("/catalog/" if discovery else "/")
                    search, ready_ms = search_ready(page, url)
                    if discovery:
                        return {
                            "browser": browser.version,
                            "viewport": "390x844",
                            "readyMs": round(ready_ms, 2),
                            **({"initialTransfer": initial_transfer(page),
                                "throttledCold": throttled_ready(browser, url)} if published else {}),
                            **measure_discovery(page, search, published),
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
                    detail.get_by_text("Evidence & sources", exact=True).click()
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
    print(json.dumps(measure(pathlib.Path(sys.argv[1]), "--discovery" in sys.argv, "--published" in sys.argv)))
