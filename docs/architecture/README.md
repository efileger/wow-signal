# Current architecture

`apps/web` is the sole deployable. Astro reads the snapshot and manual observations selected by `evidence/published.json` at build time, runs the versioned assessment engine (currently v0.2), and renders the ranked comparison and individual evidence into static files. The release metadata route identifies the Git commit baked into the built site. Cloudflare Pages serves the immutable file set. There is no external catalog provider, database, or server process in production. The assessed inventory cohort is curated and judgments are manually sourced. The [discovery pilot](discovery.md) feeds a daily assessment queue. Only scored inventory entries and qualifying [release assessments](grounded-assessment.md) appear in the catalog and search. See the [product milestone](../product/vision.md#next-milestone-a-self-maintaining-catalog) and [canonical backlog](https://github.com/efileger/wow-signal/issues/39).

The comparison and catalog routes share `apps/web/src/styles/theme.css` (canvas, surface, accent, and evidence-status tokens) and `SiteHeader.astro`. The manual comparison and catalog also share `BrowseTools.astro`. The decorative landscape (`apps/web/public/forever.webp`) is an original generated illustration served locally. Use the pinned `@lucide/astro` components for labeled interface icons; Astro renders them to SVG at build time, without a client icon library or requests for image assets. The upstream ISC and Feather MIT notices are preserved in `apps/web/public/lucide-license.txt`; keep that copy in sync when upgrading the package. Keep declared support and simulated outcomes distinct from verified in-game results regardless of visual treatment. The manual comparison and catalog share `AddonArtwork.astro` and the original static SVG sprite `apps/web/public/addon-art.svg`: current revision-pinned player profiles select bag layout illustrations, other cards use normalized category art, and unrecognized categories use a generic illustration. These are conceptual visuals, not logos or screenshots; no per-project art metadata or external image requests are required.

In Codex Cloud and GitHub Actions, run `bash scripts/bootstrap` on Linux x86-64 or arm64 with glibc, Node 24.22.3, npm 11.19.1 and Python 3.12.14. The npm and uv lockfiles pin dependencies.

Bootstrap downloads Task 3.55.0, uv 0.13.17, Gitleaks and actionlint from GitHub Releases into `.cache/downloads`. It checks each archive against its pinned SHA-256 before installing the tool in `.cache/bin`. The uv archive adds about 17 MB on a cold setup. Bootstrap uses `.cache/bin/uv` for the locked Python sync and leaves any system uv untouched.

The pre-commit hook runs checks against the work tree and Gitleaks against the index. CI repeats the checks on the merged PR candidate or actual trunk commit and scans the new commit range. CI is the authority on merge readiness. The artifact contract exercises the displayed catalog, verifies exact score estimates and ordering against the replayed engine, checks visible evidence content, and confirms the revision over HTTP. Schema migration checks become required when a database is added. Add a deterministic contract and live provider verification when an external integration is introduced.

## Designing for catalog autonomy

Apply the [catalog autonomy principle](../product/vision.md#catalog-autonomy-is-a-core-principle) to each new catalog feature. The site build calculates documented fit scores from evidence collected by the [daily assessment](grounded-assessment.md#dedicated-daily-assessment). The reviewed bag estimates and profiles still depend on manual judgments.

- **Can a new add-on use the feature?** Follow an unfamiliar eligible project through discovery, assessment and publication. A supported task should work without a project-specific rule, hand-written caution or new navigation link.
- **What happens on the next release?** Replay the same evidence to check reproducibility, then change the revision. Reassess affected criteria and retire unsupported claims. For example, a reviewed warning about automatic junk sales applies only to the revision it describes.
- **What happens when a source fails?** Preserve the last good evidence with its original revision and date. Check that retries can recover without duplicating work, that independent updates can proceed and that unresolved failures are visible to maintainers.

## Collect evidence manually

From the repository root, after bootstrap:

```sh
node --use-env-proxy scripts/collect-evidence.mjs
```

The command collects public GitHub REST metadata for the twelve inventory add-ons selected for [issue #13](https://github.com/efileger/wow-signal/issues/13), expanding the first four from [issue #9](https://github.com/efileger/wow-signal/issues/9), without building the site or scoring anything. A successful run makes 60 serial requests, equal to GitHub’s anonymous hourly limit. A read-only `GITHUB_TOKEN` is recommended to avoid exhausting the quota on a shared connection. Never put tokens in the command arguments or source. The Node proxy option works in Codex Cloud and has no effect when no proxy is configured. The collector stops on provider errors, rate limits, or timeouts; respect GitHub’s returned retry/reset time before retrying.

Each run writes a new, atomically published JSON snapshot to `.cache/evidence/` (or the output directory passed as the first argument) and prints its path. Previous complete snapshots are never overwritten; incomplete or failed runs publish nothing. Review and retain complete snapshots needed for replay in `evidence/snapshots/`; that directory includes the four-entry November 25 snapshot and the twelve-entry launch snapshot, which preserves the original four source dates and adds eight observations collected November 29.

The schema version 1 snapshot contains a collection timestamp, provider ID, target game client, stable add-on and repository IDs, and groups of values with the API source URL and time of observation. It records repository metadata, the first stable release in a bounded sample of five (including ZIP asset download counts), resolved commit SHA, TOC interface IDs (including `Interface-Forever` declarations), and workflow filenames at that SHA. If no stable release is in the sample, the default branch commit is used and the release value is null. Optional unknown values are null, which is distinct from zero or an observed empty array. A missing TOC or workflow path is also null; no code, issue text, contributor data, or raw provider responses are saved.

Manifest interface IDs are declarations, not observed compatibility; workflow filenames are not evidence that checks succeeded or that AI was used. Downloads may span game clients and do not indicate installs or quality. The collection deliberately omits scoring, broad discovery, scheduling, and issue sampling. Local JSON storage is sufficient for replay at this scale.

## Generate a replayable assessment

Run the current v0.2 method against the checked-in launch evidence and manual observations used by the site:

```sh
mkdir -p .cache/assessment
node scripts/assess-evidence.mjs \
  evidence/snapshots/inventory-launch.json \
  evidence/observations/inventory-launch-v0.2.json \
  > .cache/assessment/inventory.json
```

The engine is offline; the standalone command writes replayable results to stdout and does not deploy the site. The original November 25 calibration pair and v0.1 launch observations remain preserved. To replay the launch method, use `evidence/observations/inventory-launch.json` instead. An observation set with no `methodVersion` uses v0.1; v0.2 sets it explicitly. Unknown versions are rejected. The input observation schema v1 joins to the snapshot by stable add-on ID. Each manually judged criterion carries a 0–3 or null rating, assessed revision, rationale, and one or more HTTP(S) sources with observation date and type (`claimed`, `inspected`, or `observed`). An observation may be explicitly stale or conflicting; a different revision is stale automatically. Manual criterion judgments are revision-specific; the separate provider collection freshness policy is described in [Refresh the inventory comparison](refresh.md). A strong release-verification rating requires documented passing checks on the assessed revision, not merely a workflow filename or claim. Missing or unresolved ratings do not count as zero. A separate optional directly observed runtime outcome addresses compatibility; a manifest declaration alone is provisional. Neither popularity nor contribution volume supplies ratings.

The generated JSON keeps the input snapshot and observation dates, assessed revision, evidence pointers, task, client, method version, and each dimension's effective rating and source observation. Assessment as-of is the later input date, never the execution time. The estimate uses the accepted 60/40 purpose/engineering split even with missing evidence within a pillar; no overall score is published when either pillar lacks a judgment. Coverage by pillar and overall, and the full-score range implied by missing evidence, accompany each provisional estimate. An incompatible add-on is ineligible regardless of score. Result order is provisional, with stable ID tie-breaking, not a definitive ranking. The scope is the Forever simple unified bags/search task; other jobs need their own judgments.

### v0.2 documentation and developer experience

Documentation retains its 10% weight within the 40% engineering pillar. Inspect the add-on's public repository at the assessed revision, starting with its README and following named documentation paths. Record both reader checks, rationale, dated sources and gaps; use `readerChecks.player` and `readerChecks.contributor` in the documentation observation. They are manual evidence judgments, not automated readability metrics or proof of in-game behavior.

| Player task | Anchor                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0           | Inspected sources provide no usable player guidance (for example, a CI-only README).                                                                            |
| 1           | Partial guidance, but major gaps in finding purpose, installing or getting started.                                                                             |
| 2           | Core player path is discoverable, but meaningful navigation friction, unclear scope, or missing configuration, limitations or recovery guidance remains.        |
| 3           | Clear purpose, install and first-use path, settings, relevant limitations and help/recovery; deeper reference material is navigable without reading everything. |

| Contributor onboarding | Anchor                                                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0                      | Inspected sources provide no usable onboarding guidance.                                                                                           |
| 1                      | Some contributor context or tooling is documented, but setup or validation steps are incomplete.                                                   |
| 2                      | Discoverable developer entry point, relevant tool/environment prerequisites, and a concrete local validation command or reproducible manual check. |

Use unknown (`null`) instead of zero if the inspection cannot establish an anchor. The documentation rating follows the player anchor except that a player 3 requires contributor 2 to retain 3; contributor 0 or 1 yields 2 and unknown contributor evidence yields unknown (the missing evidence could change the rating). An unknown player check always yields unknown. A 0 is observed missing or unusable guidance, not an inaccessible source. The engine validates the recorded rating against these checks. A short quick start can score 3; so can long but well-organized documentation with an actionable entry point and linked detail. No word count cutoff, author/tool inference, or independent test credit follows from documentation alone.

See the [v0.2 launch observations](../../evidence/observations/inventory-launch-v0.2.json) for the twelve pinned judgments and [issue #30](https://github.com/efileger/wow-signal/issues/30) for calibration and weight sensitivity. Keep purpose fit, maintenance and release verification unchanged when only documentation is reassessed.

The [independent fixtures](../../evidence/fixtures/README.md) test the calculations and evidence contract using the checked-in snapshot and synthetic cases; run `npm run test:unit`. See [issue #10](https://github.com/efileger/wow-signal/issues/10) for the accepted calibration and its in-game validation gaps. Use the [repeatable refresh cycle](refresh.md) to prepare and review newer snapshots. See [independent behavior evidence](behavior-evidence.md) for simulated-run publication and the manual in-client verification protocol.

The [dedicated grounded assessment pipeline](grounded-assessment.md#dedicated-daily-assessment) evaluates up to 50 add-ons per UTC day and replays revision-pinned manifest, README and provider check-run evidence across all eight task profiles. Its automatic documented fit scores measure README coverage for a specific task. The bag comparison uses separate manual estimates.

## Compare add-ons by player need

The **Compare add-ons** link opens `/compare/`. At build time [comparisons.ts](../../apps/web/src/lib/comparisons.ts) groups [documented fit](grounded-assessment.md#documented-fit-scores) scores from the single-client catalog by task and method version. Groups with peers list matched and unknown topics, attributed quotes, manifest requirements and catalog links. Static pages show up to 40 add-ons in catalog order. The first page uses the group URL and later pages append `page/{number}/`. Catalog scores with peers link to a focusable stable project ID on the matching comparison page. Filtered search checks peer counts and computes each project's comparison page from the full index before filtering. A lone result links directly to the catalog. The HTTP contract reconciles every group and its evidence links with the search index, including later catalog and comparison pages. No per-task page configuration or client script is needed.

The reviewed bag comparison at `/` in `apps/web/src/pages/index.astro` shows only current scores in engine order. Name search finds a known add-on; the bag-style filter narrows options to native enhancement, one-window replacement, or category/list organization. These styles describe the bag experience, not additional scored categories. The client-evidence filter was removed because every launch entry declared Forever support without an independent in-game result.

The historical manual reviews in `apps/web/src/lib/player-view.ts` summarize pinned scope, default path, and differentiation evidence. Profiles require the same source revision, release and assets as the [reviewed snapshot](../../evidence/snapshots/inventory-launch.json). A retag, replacement package, or stale or conflicting judgment withdraws the guidance. Download counts and collection dates can change without invalidating it. When a manual estimate has a matching profile, the catalog card and search result show the bag comparison’s fit and labeled trade-off in one summary. New catalog assessments derive [guidance from release evidence](grounded-assessment.md#interpret-a-release-assessment) without profile edits. The comparison shows the number of assessed add-ons, separate review and collection dates, and possible ranges for partial scores. Detailed ratings, coverage and dated evidence stay accessible in each add-on's disclosure; the method explanation is linked from the header. See [issue #31](https://github.com/efileger/wow-signal/issues/31) for decision journeys and browser validation.
