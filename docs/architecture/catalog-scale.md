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

With a full daily checkpoint, the measured raw replay sizes imply about 50 MB, 0.51 GB and 5.06 GB over 30 days, before Git compression/deltas. The full 10,000-entry checkpoint would already exceed [GitHub’s 100 MiB file limit](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github); these local scratch checkpoints are not the required tracked representation (the snapshot and observations are separate). Prefer retaining only needed published immutable inputs and measuring actual history growth. No new persistence is justified by the subsecond assessment timings. For actual simulation time, use the cost and pass/fail/unsupported results from #44, not the behavior-record summarization timing above.

The existing twelve-entry production delivery [run 46294267970](https://github.com/efileger/wow-signal/actions/runs/46294267970) took 50 seconds for verify and 29 seconds for production on the hosted runner (no scale-artifact deployment attempted). Keep the existing 15-minute verification and 10-minute production timeouts and rollback gates. Reconsider CI or storage when observed refresh duration approaches those job budgets, retained snapshots exceed the repository's normal operating limits, or data cannot be safely published incrementally; reconsider a search service only when measured compact static browsing cannot serve the actual tasks. Monitor actual due counts, provider response times, individual asset sizes and real decision journeys before growing past the pilot.

This is the independent baseline for [issue #43](https://github.com/efileger/wow-signal/issues/43). It does not establish a 100-real-entry operating catalog, discovery/assessment refresh performance, participant usability or a verified scale deployment. Rerun with the integrated #40–#42 data path, the compact category view and #44 execution costs before closing #43.
