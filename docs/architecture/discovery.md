# Discover add-on projects

The `/catalog/` page adds a bounded discovery sample alongside the existing inventory comparison. It is **not** an exhaustive directory: GitHub repositories without the selected topics, projects hosted only on other providers, and projects with different category labels can be missed. One repository may contain multiple add-ons; discovery counts projects, not individual installable packages. Cross-provider deduplication and release-level identity require additional evidence.

## Collect and replay

Use the documented GitHub REST repository search API after bootstrap:

```sh
node --use-env-proxy scripts/refresh-discovery-published.mjs
```

Nine bounded topic queries cover all eight player facets, with one additional query for the alternate Forever add-on topic. They request at most 25 results each, explicitly require public repositories, and select author-declared add-on projects; a returned private, internal or unclassified project invalidates the candidate. A `wow-forever` or `wow-forever-addon` topic declares a target client; it is not a pinned manifest or an in-game result. Categories normalize only recognized topic aliases; projects may belong to multiple categories, and unknown mappings remain explicit. Each project retains its stable numeric repository ID, source queries and dates. Repeated results join by ID. A rename preserves the previous repository name as an alias. If a project no longer appears in the bounded sample, retain its last observation and mark it not seen; search absence does not establish deletion.

The ordinary [evidence refresh](refresh.md) workflow runs the same command daily and on manual dispatch. Set `refreshDays` in `evidence/discovery/published.json` to the desired UTC-day cadence. A no-op makes no requests; a complete due collection writes a new immutable `github-topics-<date>.json` and atomically updates the working-tree pointer. On provider error, partial or conflicting data, retry after checking the provider rate limit; the previous complete snapshot and pointer stay unchanged. The existing verified PR publisher stages only the active pointer and snapshot; publication still requires its configured identity and required checks. A failed or unavailable publisher leaves the last served site intact and retains the candidate artifact, including `discovery/published.json`, the referenced snapshot, and `discovery-refresh.json` metrics.

For exploratory collection without updating the pointer, run `node --use-env-proxy scripts/discover-addons.mjs <previous-snapshot.json>`; successful candidates are saved under `.cache/discovery/`. The `/catalog/` view joins discovered and inventory-assessed project identities without comparing scores across tasks. Simulated evidence and real-client compatibility remain separate.

## Provider constraints

- [GitHub Search REST API](https://docs.github.com/en/rest/search/search#search-repositories) supports the selected author topics and stable repository IDs. The [GitHub API terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#h-api-terms) govern collection. This pilot persists factual public metadata and attribution, not source code, descriptions, assets or contributor data. It does not redistribute add-ons. A full search is nine serial requests (at most 225 results before deduplication); use existing read-only `GITHUB_TOKEN` handling when necessary and respect returned rate limits. Requests stay below GitHub’s unauthenticated search limit of ten requests per minute for a single due run; authenticated search allows thirty per minute. Other requests can consume the same quota. Search totals are not distinct verified Forever add-on counts or proof of an installable release.
- [WowAddons.gg API](https://wowaddons.gg/api) advertises a multi-provider Forever catalog and category/release metadata with a free account-scoped key (120 requests/minute and 5,000/day; max 100 entries per page). Directory and analytics uses are advertised. Access, retention terms and real coverage would need confirmation before adoption; no authorized key was available during this pilot.
- [CurseForge third-party API terms](https://support.curseforge.com/support/solutions/articles/9000207405-curseforge-3rd-party-api-terms-and-conditions) currently require an approved key and forbid saving or caching API data. Do not adopt that API for immutable replay without explicit permission for the intended use. Do not substitute scraping or unauthorized proxy access.

The bounded author-topic approach uses the existing provider without new accounts or infrastructure. A large multi-provider catalog is a separate acceptance gap; see [issue #41](https://github.com/efileger/wow-signal/issues/41) for the dated pilot observations and limitations.
