# Catalog scale baseline

Reproduce the offline benchmark from the repository root after bootstrap:

```sh
node scripts/benchmark-catalog.mjs --build
```

By default the command measures only in-process data work. `--size=100` selects one size. `--browser` includes the scratch build and requires Python Playwright and `/usr/bin/chromium` locally. It measures the name-search-to-detail journey at a 390×844 viewport through a loopback HTTP server. It skips a page above the [Pages 25 MiB per-file limit](https://developers.cloudflare.com/pages/platform/limits/). Builds run in disposable `.cache/scale-*` directories, never replace the checked-in evidence, and cannot be mistaken for a released catalog revision.

The command prints JSON for each sample and continues to later sizes after
a failed build or browser check. It exits nonzero if any requested build
fails or a requested browser run is skipped, missing, fails to open details,
reports a journey failure or has horizontal overflow. Timings have no pass
threshold. Omit `--browser` when Playwright or Chromium is unavailable.

`readyMs` measures from navigation start to the first animation frame
with a visible, enabled, editable search field outside an inert container.
The browser records this time even if the background image is still loading.
The published transfer sample waits for both page load and search readiness.
Catalog checks hold the image and the search index separately to verify that
only the latter must arrive before search works. Historical readiness figures
below include waiting for page load and Playwright polling. Rerun both versions
of the site with the same benchmark before comparing timings.

## Grounded snapshot history

Astro and Vitest load the snapshot selected by
`evidence/grounded/published.json` through a server-only
[Vite module](../../scripts/grounded-input.mjs). Development watches the
pointer, so publishing a new immutable snapshot or restoring an earlier
pointer refreshes the catalog. Keep the pointer and `pilot-*.json` or
`refresh-*.json` snapshots as regular files in this directory. Use only
letters, digits and hyphens between the prefix and extension.

Astro configuration and an offline test check archive names and JSON syntax
one file at a time. This still costs a read of the full history. Only the
selected snapshot enters the site build and assessment replay. Revisit
archive validation if its measured cost approaches that of rendering the
site. See [the build comparison](https://github.com/efileger/wow-signal/issues/207).

## Baseline results

The November 29 baseline at commit `2166d1d` uses twelve real inventory evidence/observation input shapes and two simulated behavior-record shapes, repeated under **distinct synthetic identities** and invalid example-domain sources. All synthetic entries have assessment inputs; approximately 17% have simulated records. This exercises a comparatively evidence-heavy catalog, not actual provider discovery or real coverage. It replays the existing scoring, refresh comparison, behavior summarization and Astro page. Every run changes the first 1% of revisions; the changed-only timing measures just the impacted scoring work, not a complete integrated incremental publication. There is no live collection or Lua execution in the benchmark.

Measured on shared Linux AMD EPYC 9V74, four available CPU threads, 16 GiB cgroup memory limit, Node 24.22.3. Seven samples after one warm-up; median and slowest sample (nearest-rank p95 at this small sample size). Builds are single runs, with a 3 GiB Node heap limit; timings vary under concurrent work. Sizes use decimal MB.

| Synthetic entries                                | 100         | 1,000         | 10,000          |
| ------------------------------------------------ | ----------- | ------------- | --------------- |
| Full assessment, median / p95 (ms)               | 2.38 / 3.8  | 17.12 / 19.45 | 182.95 / 371.3  |
| Changed-only assessment, median / p95 (ms)       | 0.01 / 0.02 | 0.14 / 0.16   | 1.15 / 1.22     |
| Refresh comparison, median / p95 (ms)            | 0.30 / 0.67 | 8.47 / 9.15   | 291.13 / 358.09 |
| Behavior record summarization, median / p95 (ms) | 0.23 / 0.86 | 3.65 / 12.37  | 18.62 / 67.34   |
| Snapshot / manual observations (MB)              | 0.20 / 0.50 | 1.98 / 5.07   | 19.80 / 50.73   |
| Replay checkpoint, raw / gzip (MB)               | 1.68 / 0.09 | 16.85 / 0.75  | 168.57 / 7.27   |
| Simulated behavior records / raw MB              | 18 / 0.04   | 168 / 0.38    | 1,668 / 3.81    |
| Static build (seconds)                           | 1.31        | 3.94          | 18.24           |
| Artifact size (MB)                               | 1.02        | 10.08         | 100.71          |
| Index HTML, raw / gzip (MB)                      | 1.01 / 0.03 | 10.07 / 0.12  | 100.70 / 0.99   |

Separate browser run (Chromium 156.0.8078.79, headless, 390×844 mobile viewport, loopback HTTP):

| Synthetic entries | Search ready (ms) | Name-filter median / slowest (ms) | Evidence detail | Horizontal overflow |
| ----------------- | ----------------- | --------------------------------- | --------------- | ------------------- |
| 100               | 261               | 69 / 92                           | Opened          | None                |
| 1,000             | 1,409             | 3,944 / 4,212                     | Opened          | None                |
| 10,000            | Not measured      | Not measured                      | Not measured    | Not measured        |

Each filter measurement clears the search, enters a unique add-on name using the actual input event, waits for the single matching result and two animation frames (seven repetitions). The measurement includes browser automation overhead; the increase to nearly four seconds at 1,000 is a reason to split summary and detail pages well before the file limit. Opening the evidence disclosure and responsive bounds passed at both tested sizes. These are automated checks of a synthetic player journey, not human participant evidence.

Compression is optimistic: repeated fixture text compresses far better than independent add-on evidence. Even when closed, all evidence disclosures are downloaded and rendered into the DOM. The current index cannot be uploaded as one page at 10,000 entries. Do not treat gzip size as the file cap. A later compact discovery index with bounded cards and on-demand static detail pages should be measured before scaling; a database is not required merely to separate pages. The current bag-style filter works only with hand-authored profiles, so synthetic name-search timing says nothing about multi-category task filtering.

## Compact discovery route: integrated follow-up

Measure the assessed catalog and search journey with synthetic data.

```sh
node scripts/benchmark-catalog.mjs --discovery --browser
```

`--discovery` always builds. Omit `--browser` to measure sizes and build only.
The scratch build repeats pilot projects with supported tasks and pairs each
synthetic identity with matching pilot release evidence. The replay uses
synthetic repository names and numeric IDs under the same validation rules
as production. It retains the real inventory inputs. The benchmark makes
no provider requests and checks that every intended synthetic row appears
exactly once in the pages and index. The scratch files are never deployed.

The historical results below used [#41's discovery route](https://github.com/efileger/wow-signal/pull/51)
at `b982a633`, with unassessed rows from 14 pilot project shapes and the 12
inventory entries. The real pilot union was 26 distinct projects. These figures
predate the assessed-only catalog and exclude the cost of richer evidence.

Measured on the same cloud machine/Chromium mobile viewport as the baseline. Each browser repetition (seven completed at 100 and 1,000 rows) selects Professions and Gathering from all categories, waits for the expected matching count, then enters a unique name and waits for one matching project; measurements include two animation frames and automation overhead. The source disclosure is opened for the remaining project, not an in-game or independently tested feature-probe.

| Synthetic discovery rows (+12 inventory)   | 100           | 1,000         | 10,000                     |
| ------------------------------------------ | ------------- | ------------- | -------------------------- |
| Discovery fixture (raw MB)                 | 0.07          | 0.73          | 7.32                       |
| Entire scratch artifact (MB)               | 0.27          | 1.30          | 11.61                      |
| Compact catalog HTML (raw / gzip MB)       | 0.127 / 0.007 | 1.158 / 0.032 | 11.474 / 0.275             |
| Static build (seconds)                     | 0.91          | 1.08          | 3.67                       |
| Search ready (ms)                          | 153           | 392           | 3,620                      |
| Profession category results                | 50            | 500           | 5,000                      |
| Category filter median / slowest (ms)      | 47 / 50       | 143 / 177     | 456 (one completed sample) |
| Name within category median / slowest (ms) | 34 / 66       | 283 / 317     | Timed out (30 s)           |
| Evidence disclosure / horizontal overflow  | Opened / none | Opened / none | Not opened / none          |

The compact route materially reduces the current full-evidence HTML footprint and name-search time. At 10,000 entries the first category selection completed, but the actual name-input action timed out after 30 seconds in two runs; no complete name/detail measurement exists at that size. This is an observed user-journey failure even though the raw page now fits the hosting file cap. It does not yet avoid downloading and constructing every card and hidden source disclosure. Compression remains optimistic with replayed text. Keep the compact route for the 100-entry operating pilot, measure representative real journeys, and use a bounded static summary/search index plus static category/page/detail navigation before claiming the route supports much larger catalogs. Merely hiding cards after downloading them does not solve the measured client cost. No persistent search service is justified yet. Rerun both modes after adding grounded task facts or richer per-project evidence, since row shapes may change.

## Bounded static browsing and search

The catalog emits static pages of up to 40 full cards, with previous and next links that work without JavaScript. Search loads `/catalog/search.json` once per page and filters names, repository aliases and categories in the browser. Each results page shows up to 40 summaries with assessment tier, support limitations and any discovery warnings. Links target the exact project card or inventory comparison by repository ID. The URL keeps the query, category and results page so Back restores the search. With scripting enabled, the controls reserve their own space while the index loads so cards stay in place. If the index is unavailable, a retry link appears there and static browsing still works.

The release includes both the pages and the index. The HTTP contract checks every identity, page bound, link target, category and evidence tier.

The November 30 benchmark checked all paginated static rows and search-index
identities before release assessments became a publication requirement. On a four-thread Linux AMD EPYC 7763 cloud
machine (Node 24.22.3, Chromium 156.0.8078.79), the November 30 rerun gave:

| Synthetic discovery rows (+12 real inventory) | 100           | 1,000         | 10,000        |
| --------------------------------------------- | ------------- | ------------- | ------------- |
| Static catalog pages                          | 3             | 26            | 251           |
| Entire scratch artifact (MB)                  | 0.49          | 3.00          | 28.05         |
| Initial HTML (raw / gzip MB)                  | 0.088 / 0.008 | 0.088 / 0.008 | 0.088 / 0.008 |
| Largest catalog HTML (raw MB)                 | 0.093         | 0.093         | 0.093         |
| Search index (raw / gzip MB)                  | 0.049 / 0.003 | 0.461 / 0.020 | 4.583 / 0.187 |
| Static build (seconds)                        | 2.58          | 3.04          | 9.07          |
| Search ready (ms)                             | 206           | 332           | 452           |
| Profession category results                   | 50            | 500           | 5,000         |
| Category filter median / slowest (ms)         | 102 / 132     | 87 / 111      | 103 / 131     |
| Name within category median / slowest (ms)    | 47 / 50       | 50 / 63       | 50 / 167      |
| Evidence disclosure / horizontal overflow     | Opened / none | Opened / none | Opened / none |

The seven timed repetitions at each size select a category then enter a unique
name; the untimed checks exercise next/previous search-result pages, an empty
query result, and the selected project link and attributed source disclosure.
Static next/previous page links work without JavaScript at 320px. The 10,000-row
journey that formerly timed out now completes. The tradeoff is more aggregate
artifact bytes from repeated page layouts and a downloaded metadata index:
real, less-repetitive input may compress less well, so measure its transfer
size before expanding far beyond this pilot. The comparison is synthetic,
runs on loopback rather than production networking, and records no participant
evidence or real provider coverage. No synthetic artifact was deployed.

## Actual published catalog and unattended workload

Replay the current checked-in pointers (no fixture expansion, no provider
requests, no deploy) and measure the same scratch build and player journey:

```sh
node scripts/benchmark-catalog.mjs --published --browser
```

Omit `--browser` for data, build and raw/gzip artifact measurements alone.
The benchmark checks the exact set of assessed identities in both static
cards and the search index. It reports input populations, overlap and file
sizes separately from public entries and their evidence tiers. The browser
check exercises pagination when multiple pages exist. Use `--published` without
`--size` or `--discovery`, which intentionally generate synthetic records.

On December 10, from exact evidence at main `3a442993`
(December 9 inventory and discovery snapshots, November 30 grounded snapshot),
the catalog contained **114 distinct projects**: 102 topic-discovered plus
12 curated inventory projects, no overlapping IDs. Nine discovery records
were not seen in the latest bounded search and retained prior observations.
Four inventory rows were rankable, eight were incomplete/stale, three
additional pinned release facts were assessed but not ranked, and 99 were
discovered-only. This is evidence of real project coverage, not of 114 working
installations or independently tested add-ons.

| December 9 active inputs / December 10 replay               | Actual result                    |
| ----------------------------------------------------------- | -------------------------------- |
| Inventory snapshot / observations / discovery / grounded    | 23.76 / 60.38 / 71.66 / 31.09 kB |
| All retained evidence (including history and fixtures)      | 732.93 kB                        |
| Inventory assessment median / p95 (7 runs)                  | 0.60 / 1.72 ms                   |
| Static artifact / single build                              | 481.43 kB / 2.39 s               |
| Catalog pages / largest page                                | 3 / 92.68 kB                     |
| First-page HTML raw / gzip                                  | 90.47 / 9.93 kB                  |
| Search index raw / gzip                                     | 42.06 / 4.95 kB                  |
| Cold search ready, loopback (one sample)                    | 286 ms                           |
| Initial encoded resource bodies, loopback                   | 144.31 kB                        |
| Cold search ready, 1.6 Mbit/s + 150 ms latency (one sample) | 1.55 s                           |
| Professions category matches                                | 36                               |
| Category filter median / slowest (7 runs)                   | 53.92 / 75.54 ms                 |
| Name-within-category median / slowest (7 runs)              | 33.34 / 36.03 ms                 |
| Real later-page project, sources, mobile overflow           | waylaid-value; opened; none      |
| No-JS page navigation at 320 px                             | passed                           |

Shared Linux Intel Xeon Platinum 8573C, four logical CPUs available,
18.88 GB reported physical memory, Node 24.22.3, Chromium 156.0.8078.79,
390×844 viewport. The cold throttled result uses Chromium network emulation
against an uncompressed loopback HTTP server (200,000 bytes/s down/up and
150 ms added latency); it is not a measurement of Cloudflare or a real
mobile carrier. The resource body count includes the initial page, search
index and other loaded local assets. The gzip figures are estimates from
local compression. Seven filter samples include automation and two animation
frames; this is a browser task check, not a representative-player study.

Real hosted workload and delivery evidence:

- [December 8 no-op](https://github.com/efileger/wow-signal/actions/runs/48163139057):
  zero inventory and discovery requests, no updated pointers; workflow succeeded.
- [December 9 scheduled refresh](https://github.com/efileger/wow-signal/actions/runs/48430833096):
  27 inventory requests in 9.057 s and one changed revision; nine discovery
  queries in 5.450 s, three new projects and nine not seen. Artifact
  [16344804320](https://github.com/efileger/wow-signal/actions/runs/48430833096/artifacts/16344804320)
  is 9,955 bytes compressed. Original method and manual inputs unchanged.
  The required PR verify passed in 48 s; [#73](https://github.com/efileger/wow-signal/pull/73)
  merged automatically. The observed scheduled start was 23:28 UTC despite
  the configured 08:17 UTC cron; do not guarantee a precise update time.
- [Main delivery](https://github.com/efileger/wow-signal/actions/runs/48431101320):
  49 s verify, 23 s production, with exact public revision
  `3a442993e5b2633a25e6f08468d13c739144e1d7` and 114-project HTTP contract
  both passing. Hosted site artifact 56,727 bytes compressed.
  Refresh run creation to completed production took 181 seconds, excluding
  any schedule delay.

The 27 core requests are 2.7% of the nominal 1,000/hour Actions token
core quota, plus nine requests against the separate search rate limit
(not proof of remaining provider quota). This is substantially below a full 60-request inventory
scan **plus** nine discovery queries, but does not include an independently
assessed release for each discovered item. The prior grounded refresh trial
was 18 requests / 18.156 s for four pinned projects, two changed; an unchanged
recheck consumed 12 requests. Do not extrapolate this baseline into full
assessment of all 114 projects. The current static pages and scheduled
Actions path remain appropriate; track actual changed-data and no-op runs,
grounded calls, behavior-run costs and retained bytes. Rebenchmark before
the metadata index reaches materially larger mobile transfer or after
assessment depth changes. Deeper evidence and participant validation remain
necessary before treating greater coverage as greater decision value.

## Provider and recovery budget

A separate bounded sample of five existing collector endpoints for BetterBags (repository, up to five releases, pinned commit `a1116a1a583aaea382335be4a618217c2c9d0e65`, TOC, workflows) returned successfully via `gh api`. Wall times including CLI initialization were 366, 412, 404, 258 and 212 ms; the connected API reported a 15,000 request-per-hour core limit. This is not the quota of the Actions token. The existing collector makes five serial requests per entry, independently of whether the last revision changed. Using the measured sample mean (about 0.33 seconds/request), the modeled baseline is:

| Entries | Full requests | Unconstrained collection time |
| ------- | ------------- | ----------------------------- |
| 100     | 500           | 2.8 minutes                   |
| 1,000   | 5,000         | 27.5 minutes                  |
| 10,000  | 50,000        | 4.6 hours                     |

The independent #40 incremental implementation (`9e5fd6e`) measured a real inventory refresh: 12 entries, 29 requests in 9.692 seconds, two changed revisions, then zero requests in 4 ms on immediate rerun. Its deterministic fixtures made 60 initial, 25 daily unchanged, 27 daily with one changed revision, and 38 weekly requests. Applying the daily-unchanged fixture ratio plus two additional revision-bound requests per 1% changed entry, and the weekly fixture ratio, gives the following **modeled, not executed** comparison:

| Entries | Initial/full | Daily (1% revision changes) | Weekly sample ratio |
| ------- | ------------ | --------------------------- | ------------------- |
| 100     | 500          | 211                         | 317                 |
| 1,000   | 5,000        | 2,104                       | 3,167               |
| 10,000  | 50,000       | 21,034                      | 31,667              |

Actual due counts depend on stable-release cadence, unreleased/default-branch projects, missing content, discovery provider, category mix and changes; extrapolating the inventory fixtures is not a provider-capacity test. The 100-entry model fits the standard Actions token quota; 1,000+ requires staging or rate-aware batching even with the observed request savings.

[GitHub REST limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) include 60 requests/hour unauthenticated, normally 5,000/hour for authenticated users, and 1,000/hour per repository for `GITHUB_TOKEN` outside GitHub Enterprise Cloud. Allow other API users and secondary limits headroom. At the standard Actions quota the full 100-entry recovery fits one allowance; 1,000 and 10,000 consume five and fifty allowances respectively before retries. The #40 cadence can avoid repeated pinned content requests; even two daily release/revision requests for every active entry would be 2,000 at 1,000 entries before weekly metadata or changed-content requests. Spread due work across the available budget, not across unlimited credentials. On provider refusal retain the last complete evidence; wait for the indicated reset and resume only with validated inputs.

With a full daily checkpoint, the measured raw replay sizes imply about 50 MB, 0.51 GB and 5.06 GB over 30 days, before Git compression/deltas. The full 10,000-entry checkpoint would already exceed [GitHub’s 100 MiB file limit](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github); these local scratch checkpoints are not the required tracked representation (the snapshot and observations are separate). Prefer retaining only needed published immutable inputs and measuring actual history growth. No new persistence is justified by the subsecond assessment timings. The #44 selected-release pilot measured about 22–28 seconds per cold release and under 0.1 seconds for unchanged-input cache replay (see [behavior evidence](behavior-evidence.md)); 100 cold releases would take 37–47 minutes serial before acquisition. Use selective runs, not the behavior-record summarization timing above, to plan execution budgets.

The existing twelve-entry production delivery [run 46294267970](https://github.com/efileger/wow-signal/actions/runs/46294267970) took 50 seconds for verify and 29 seconds for production on the hosted runner (no scale-artifact deployment attempted). Keep the existing 15-minute verification and 10-minute production timeouts and rollback gates. Reconsider CI or storage when observed refresh duration approaches those job budgets, retained snapshots exceed the repository's normal operating limits, or data cannot be safely published incrementally; reconsider a search service only when measured compact static browsing cannot serve the actual tasks. Monitor actual due counts, provider response times, individual asset sizes and real decision journeys before growing past the pilot.

These measurements support [issue #43](https://github.com/efileger/wow-signal/issues/43). The 100-project operating milestone and bounded static browsing now have actual discovery/inventory refresh, publication and real-catalog browser evidence; the 1,000 and 10,000 tests remain synthetic. Integrated unattended grounded/behavior assessment workload, recurring production budgets, public carrier transfer and actual participant decision value remain unproven.
