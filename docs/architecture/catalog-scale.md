# Catalog scale baseline

Reproduce the offline benchmark from the repository root after bootstrap:

```sh
node scripts/benchmark-catalog.mjs --build
```

Without `--build` the command measures only in-process data work. `--size=100` selects one size. `--browser` includes the scratch build and optionally uses an installed Python Playwright and `/usr/bin/chromium`; these are not shipping dependencies or CI requirements. It measures the name-search-to-detail journey at a 390×844 viewport through a loopback HTTP server. It skips a page above the [Pages 25 MiB per-file limit](https://developers.cloudflare.com/pages/platform/limits/). Builds run in disposable `.cache/scale-*` directories, never replace the checked-in evidence, and cannot be mistaken for a released catalog revision.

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

After [#41's compact discovery route](https://github.com/efileger/wow-signal/pull/51) merged at `b982a633`, repeat the actual `/catalog/` build and browser journey rather than estimating its markup:

```sh
node scripts/benchmark-catalog.mjs --discovery --browser
```

`--discovery` always builds; omit `--browser` to measure sizes and build only. The benchmark repeats the 14 public pilot discovery shapes under distinct synthetic IDs, synthetic project names and invalid example-domain evidence links, retaining the 12 actual inventory entries and their genuine behavior inputs. The real pilot union was 26 distinct projects, not 100. This exercise makes no new provider requests, ratings or simulated behavior claims. It measures discoverable, unassessed rows plus the existing inventory cohort, not the cost of richer future assessments. The synthetic page is never deployed and is removed after measurement. The benchmark pins the scratch discovery pointer to the synthetic fixture and verifies every intended synthetic row appears exactly once before reporting measurements, even after production refresh rotates the active snapshot.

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

The catalog now emits ordinary static pages of at most 40 full cards, with
previous/next links that work without JavaScript. The search enhancement loads a static `/catalog/search.json` index once
when a page initializes. The search and category controls filter names,
repository aliases and categories, displays at most 40 concise result cards,
and links to the exact full evidence card on a static page. The index includes
assessment tier, support limitations and not-seen warnings, not hidden
evidence disclosures.
There is no backend service; the pre-expansion 26-project pilot fits a
single page. Larger catalogs paginate. A failed index request leaves static browsing available.
The same verified release artifact contains the static pages and the index;
the HTTP contract checks every intended identity, page bound, result target,
category and evidence tier, rather than just checking the first page.

The same scratch benchmark command above now validates all paginated static
rows and search-index identities. On a four-thread Linux AMD EPYC 7763 cloud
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

This is the independent baseline for [issue #43](https://github.com/efileger/wow-signal/issues/43). It does not establish a 100-real-entry operating catalog, discovery/assessment refresh performance, participant usability or a verified scale deployment. The compact category view and selected behavior-run costs are now measured; bounded result/detail navigation is now demonstrated with synthetic inputs. Rerun with the integrated #40–#42 assessment/discovery publication path and real 100-entry operating catalog before closing #43.
