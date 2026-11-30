# Discover add-on projects

The `/catalog/` page adds a bounded discovery sample alongside the existing inventory comparison. It is **not** an exhaustive directory: GitHub repositories without the selected topics, projects hosted only on other providers, and projects with different category labels can be missed. One repository may contain multiple add-ons; discovery counts projects, not individual installable packages. Cross-provider deduplication and release-level identity require additional evidence.

## Collect and replay

Use the documented GitHub REST repository search API after bootstrap:

```sh
node --use-env-proxy scripts/discover-addons.mjs \
  evidence/discovery/github-topics-pilot.json
```

The five bounded topic queries explicitly require public repositories and select author-declared add-on projects; a returned private, internal or unclassified project invalidates the candidate. A `wow-forever` or `wow-forever-addon` topic declares a target client; it is not a pinned manifest or an in-game result. Categories normalize only recognized topic aliases; projects may belong to multiple categories, and unknown mappings remain explicit. Each project retains its stable numeric repository ID, source queries and dates. Repeated results join by ID. A rename preserves the previous repository name as an alias. If a project no longer appears in the bounded sample, retain its last observation and mark it not seen; search absence does not establish deletion.

Only a complete run atomically writes a new immutable candidate under `.cache/discovery/`. On provider error, partial or conflicting data, retry after checking the provider's rate limit; leave checked-in evidence unchanged. Promote a reviewed candidate through the normal verified release path. The `/catalog/` view joins discovered and inventory-assessed project identities without comparing scores across tasks. Simulated evidence and real-client compatibility remain separate. The discovery command is not yet enrolled in unattended publication.

## Provider constraints

- [GitHub Search REST API](https://docs.github.com/en/rest/search/search#search-repositories) supports the selected author topics and stable repository IDs. The [GitHub API terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#h-api-terms) govern collection. This pilot persists factual public metadata and attribution, not source code, descriptions, assets or contributor data. It does not redistribute add-ons. A full search is five requests; use existing read-only `GITHUB_TOKEN` handling when necessary and respect returned rate limits. Search totals are not distinct verified Forever add-on counts.
- [WowAddons.gg API](https://wowaddons.gg/api) advertises a multi-provider Forever catalog and category/release metadata with a free account-scoped key (120 requests/minute and 5,000/day; max 100 entries per page). Directory and analytics uses are advertised. Access, retention terms and real coverage would need confirmation before adoption; no authorized key was available during this pilot.
- [CurseForge third-party API terms](https://support.curseforge.com/support/solutions/articles/9000207405-curseforge-3rd-party-api-terms-and-conditions) currently require an approved key and forbid saving or caching API data. Do not adopt that API for immutable replay without explicit permission for the intended use. Do not substitute scraping or unauthorized proxy access.

The bounded author-topic approach uses the existing provider without new accounts or infrastructure. A large multi-provider catalog is a separate acceptance gap; see [issue #41](https://github.com/efileger/wow-signal/issues/41) for the dated pilot observations and limitations.
