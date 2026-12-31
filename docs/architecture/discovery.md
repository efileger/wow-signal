# Discover add-on projects

A bounded discovery sample supplies candidates for [daily assessment](grounded-assessment.md#dedicated-daily-assessment). Discovery alone never qualifies a project for public listing. It is **not** an exhaustive directory: GitHub repositories without the selected topics, projects hosted only on other providers, and projects with different category labels can be missed. One repository may contain multiple add-ons; discovery counts projects, not individual installable packages. Cross-provider deduplication and mapping observed releases to verified Forever packages require additional evidence.

## Collect and replay

Use the documented GitHub REST repository search API after bootstrap:

```sh
node --use-env-proxy scripts/refresh-discovery-published.mjs
```

Ten first-page searches cover eight player facets. The `wow-forever` searches request up to 100 results for `professions` and 50 for `auction-house`. The other eight searches request up to 25 each, including separate `inventory` and `bags-inventory` searches and the `wow-forever-addon` professions search. A larger reported total means more results may exist beyond the sample. An incomplete response or a page with fewer or more rows than expected invalidates the collection.

All searches require public repositories and select author-declared add-on projects. A private, internal or unclassified result invalidates the candidate. A `wow-forever` or `wow-forever-addon` topic declares a target client; it is not a pinned manifest or an in-game result. Categories normalize only recognized topic aliases; projects may belong to multiple categories, and unknown mappings remain explicit. Each project retains its stable numeric repository ID, source queries and dates. Repeated results join by ID. A rename preserves the previous repository name as an alias. If a project no longer appears in the bounded sample, retain its last observation and mark it not seen; search absence does not establish deletion.

A retained project can still enter the assessment queue. Before reading
its release, recheck the public repository by numeric ID, require the same
full name, normalized categories and a current Forever add-on topic. Changed
or unavailable identities wait for fresh discovery. The catalog retains the
search absence notice for any qualifying assessment.

Catalog, search and task comparison show the release tag and assessment
date for documented fit. Manual estimates use the review set's date.
A discovery check in the evidence disclosure may describe an earlier
release. Rechecking an unchanged pin preserves the assessment date.

Catalog bookmarks use the stable project ID as a fragment. If a refresh
moves a card to another page, the unfiltered catalog uses `/catalog/search.json`
to find its current page and replaces the old address once. Active filters
take precedence. Without JavaScript or the index, use the static page links.

For multiple regular manifests the collector can also accept one root
`Name.toc` or `Name/Name.toc` when every published ZIP matches that name
and optional numeric version suffix. With several Forever or Camelot
variants, the [client manifest rule](grounded-assessment.md#dedicated-daily-assessment)
also checks for a single top-level package with named companion modules.
Nested test stubs and ties cannot qualify by this rule.
Above 10,000 tree entries only an exact regular
manifest from the curated inventory or reviewed pilot can qualify. Truncated
trees never qualify. The package name cannot verify the contents of a ZIP.

Search includes the filename stem of each eligible release’s pinned `.toc`
when it declares Forever support. The stem must start with an ASCII letter
or digit and may also contain dots, underscores and hyphens. It replaces
only a generic `addon` display name. Search also matches dots typed for
hyphens between words in the display name. Repository names and recorded
aliases remain searchable with their original punctuation. When discovery
and the release pin agree on a renamed repository, the catalog replaces a
display name matching a former repository slug exactly. Inventory titles
and names that still match the declared package stay intact.

Each due discovery refresh also checks up to eight visible projects for their latest public, non-prerelease GitHub release using the numeric repository-ID route of the Releases API. Oldest (including unchecked) projects are sampled first, preferring distinct categories when check dates match; no extra requests are made on a same-day no-op. The snapshot stores the release ID, tag, published date, exact check date and source, not the release contents. A 404 is unavailable (not proof of removal); unselected or unseen projects retain the date and result of their last successful check. Malformed results and rate limits abort discovery. [Inventory can still publish](refresh.md#scheduled-incremental-refresh). Release reads omit credentials so a formerly public project that changed visibility cannot expose a private release. For listed projects the card shows the dated observation or explicitly says it has not been checked; these metadata neither establish the tag’s commit SHA nor demonstrate the release is an installable Forever add-on. Pinned assessment and independent test evidence retain their separate identity and status.

The ordinary [evidence refresh](refresh.md) workflow runs the same command daily and on manual dispatch. Set `refreshDays` in `evidence/discovery/published.json` to the desired UTC-day cadence. A no-op makes no requests; a complete due collection writes a new immutable `github-topics-<date>.json` and atomically updates the working-tree pointer. On provider error, partial or conflicting data, retry after checking the provider rate limit; the previous complete snapshot and pointer stay unchanged. The existing verified PR publisher stages only the active pointer and snapshot; publication still requires its configured identity and required checks. After successful discovery, a failed or unavailable publisher leaves the last served site intact and retains the candidate artifact, including `discovery/published.json`, the referenced snapshot, and `discovery-refresh.json` metrics.

For exploratory collection without updating the pointer, run `node --use-env-proxy scripts/discover-addons.mjs <previous-snapshot.json>`; successful candidates are saved under `.cache/discovery/`. The `/catalog/` view joins assessments and project metadata by stable ID before deriving category filters, search results and pages. Simulated evidence and real-client compatibility remain separate.

## Provider constraints

- [GitHub Search REST API](https://docs.github.com/en/rest/search/search#search-repositories) supports the selected author topics and stable repository IDs. The [GitHub API terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#h-api-terms) govern collection. This pilot persists factual public metadata and attribution, not source code, descriptions, assets or contributor data. It does not redistribute add-ons. A full search is ten serial requests (at most 350 results before deduplication) plus at most eight unauthenticated [release reads](https://docs.github.com/en/rest/releases/releases#get-the-latest-release); the numeric-ID route was exercised in the actual sample. Use existing read-only `GITHUB_TOKEN` handling for search when necessary and respect returned rate limits. One due run uses all ten unauthenticated search requests allowed per minute. Authenticated search allows thirty per minute. Release reads consume GitHub’s separate core quota (unauthenticated 60 requests/hour). Other requests can consume the same quota. Search totals are not distinct verified Forever add-on counts or proof of an installable release.
- [WowAddons.gg API](https://wowaddons.gg/api) advertises a multi-provider Forever catalog and category/release metadata with a free account-scoped key (120 requests/minute and 5,000/day; max 100 entries per page). Directory and analytics uses are advertised. The provider now documents [API caching, historical retention and attribution terms](https://docs.wowaddons.gg/authentication); real coverage and permitted retention for the specific source combination would need confirmation before adoption; no authorized key was available during this pilot.
- [CurseForge third-party API terms](https://support.curseforge.com/support/solutions/articles/9000207405-curseforge-3rd-party-api-terms-and-conditions) currently require an approved key and forbid saving or caching API data. Do not adopt that API for immutable replay without explicit permission for the intended use. Do not substitute scraping or unauthorized proxy access.

The bounded author-topic approach uses the existing provider without new accounts or infrastructure. A large multi-provider catalog is a separate acceptance gap; see [issue #41](https://github.com/efileger/wow-signal/issues/41) for the dated pilot observations and limitations.
