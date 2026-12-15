# WoW Signal product direction

WoW Signal helps World of Warcraft Forever players decide whether an add-on is worth trying and fits their needs. Downloads, favorites, and word of mouth can tell players what is popular. Players still need evidence about what an add-on does, whether it works for their client, and how well it is maintained. As AI tools make it easier to publish add-ons, that evidence becomes more valuable.

## Catalog autonomy is a core principle

**The catalog should stay useful and current without anyone starting a Codex session or reviewing each release.** As coverage grows, a player should get the same standard of evidence for a newly discovered add-on as for an established one.

For supported tasks, design the system to discover add-ons, collect evidence, reassess changes, run applicable behavioral tests and publish verified updates unattended. Derive scores, cautions and comparisons from reusable rules and evidence for the current revision. When evidence falls short, show what remains unknown or withhold the result. A missing observation never earns a zero.

People set the criteria, calibrate them against reviewed examples and investigate exceptions. Validate changes to public scoring against those examples and review the results before adoption. Use the [architecture review questions](../architecture/README.md#designing-for-catalog-autonomy) when extending the catalog.

## What we measure

The core product is the method for turning observable evidence into a useful assessment. Start with client compatibility, maintenance and maintainer responsiveness, verifiable add-on practices, and fit for a specific job. Contribution activity is context, especially for a stable add-on that rarely needs changes. Compare overlapping add-ons on practical differences such as client support, configuration, and workload. Judge the resulting add-on and its documented practices regardless of the tools used to make it.

Show the dimensions that drive an assessment, the evidence behind them, when the evidence was collected, and which parts are uncertain. Treat unavailable evidence as unknown and make clear when a result is stale. Compare like use cases and game clients. Start with explainable assessments and validate them against player decisions and a popularity-only baseline. An overall score or ranking earns its place if it helps those decisions and its drivers are clear.

## First release

Evaluate a small set of add-ons for one player need and one game client. Use permitted, repeatable evidence collection. Give players a fast, responsive page where they can see fit, key differences, and evidence at a glance, with details and the method available on demand. Once enough comparable observations exist, show dated trends inspired by FiveThirtyEight’s polling pages. Track freshness as the catalog changes and distinguish a change in an add-on from a change in the scoring method.

The initial scope ends at assessment and comparison. Personalized discovery, trending feeds, accounts, installation, distribution, coverage across games, and a general-purpose platform can wait. WoW add-ons are the first test of a method that may eventually transfer to other ecosystems.

## Next milestone: a self-maintaining catalog

Prove the operating model with about 100 distinct Forever add-ons across several player categories before pursuing thousands or more. Reuse permitted ecosystem discovery and category metadata; normalize only what helps players choose. Categories are discovery facets, not rating systems. Shared engineering-assurance criteria apply across add-ons, while purpose fit, defaults and behavioral scenarios depend on the player task and client.

Distinguish catalog reach from assessment depth:

- **Discovered:** source metadata, releases and declared compatibility feed the internal assessment queue. Only assessed projects appear in public browsing, comparison or search.
- **Assessed:** validated, revision-bound evidence and reusable task criteria; concise guidance and watch-for indicators derive from structured judgments, not bespoke prose. Prefer deterministic checks for observable facts and evidence-grounded interpretation where useful; retain sources and uncertainty.
- **Independently tested:** selected credible workflows using existing offline simulation or genuine real-client observations. Neither a simulated pass nor a maintainer claim is proof of real-client compatibility.

To test catalog autonomy, begin with daily release/discovery checks, weekly repository and maintenance observations, revision-triggered document/source reassessment, and retesting when relevant releases, client/API builds, harnesses or scenario versions change. Recheck stable entries less often within a bounded freshness policy. Preserve last good results through failures and surface exceptions to maintainers; code and method changes remain reviewed. These are target policies to validate against actual provider limits and cost, not the current operating schedule.

Prioritize narrow behavioral evidence using existing tools such as wowlua, with reusable category-specific scenarios and selective execution. Reserve engineering effort for credible assessment and decision support, not custom emulation or distributed test infrastructure. Validate the value with representative player decisions and benchmark collection, assessment, storage and delivery at 100, 1,000 and 10,000 entries before adding infrastructure.

The [self-maintaining catalog milestone](https://github.com/efileger/wow-signal/issues/39) is the canonical priority order and acceptance criteria for the next development cycle.

## Architecture and delivery

Keep source collection, stored evidence, assessment, and presentation as distinct responsibilities with versioned data contracts. Record where each observation came from and make scoring replayable against saved evidence. Astro and static delivery support the first slice. Reuse GitHub Actions scheduling and the existing delivery path for autonomous incremental ingestion first. Add database storage, search infrastructure or a serving API only when measured workloads, history or consumer needs warrant them. Keep configuration external, jobs repeatable, backing services replaceable, and releases reproducible, following the relevant Twelve-Factor principles. Keep these boundaries within the existing monorepo and evaluate Rust if a measured bottleneck merits it.

Run recurring dependency and vulnerability checks and use Renovate or Dependabot to propose reviewed updates. Verify the behavior each dependency touches and require a deployable artifact through the shared CI gate. Enable auto-merge for narrowly defined update classes after a reviewed trial demonstrates reliable gates, healthy production deployments, and a working rollback path.
