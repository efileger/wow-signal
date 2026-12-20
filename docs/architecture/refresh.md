# Refresh the inventory comparison

The Evidence refresh workflow runs daily at 08:17 UTC, or on manual dispatch from `main`. The published latest provider check becomes stale 14 days after its recorded `collectedAt`, even if no deployment happens. The page exposes the collection date and a no-script expiry date; JavaScript checks age on each page visit. This is collection freshness, not proof every field was fetched simultaneously or every add-on was revisited in the game. Each source retains its own observation date. Revision-specific observations retain their original dates and become stale when the assessed revision changes.

## Prepare, review and publish

Use the existing GitHub collector and offline assessment engine after bootstrap. Use the exact published snapshot and observations selected by `evidence/published.json`. For example, replay the original launch method:

```sh
node --use-env-proxy scripts/refresh-evidence.mjs \
  evidence/snapshots/inventory-launch.json \
  evidence/observations/inventory-launch.json
```

Use a read-only `GITHUB_TOKEN`: twelve curated repositories require 60 serialized GitHub REST requests. An anonymous quota can be exhausted by a single run. Respect provider retry/reset times; a missing optional TOC or workflow is unknown, not a failed request.

The command collects the entire cohort, replays the judgments and atomically writes an immutable `.cache/refresh/<timestamp>-<uuid>.json` candidate. It includes the exact provider snapshot, judgment input, replayed result, previous collection/method identifiers and change indicators. It neither overwrites a prior checkpoint nor edits the published inputs. A provider, validation or calculation failure exits non-zero and publishes no candidate. Last complete checkpoints and the deployed catalog retain their own dates; do not advance the published timestamp on failure.

Review the candidate before promotion:

1. Inspect `changes` and assessment coverage. Recheck judgments against changed revisions; stale judgments are unknown, not carried-forward scores. The command can accept a third JSON path containing reviewed judgments (including a different explicitly supported method). Do not treat a fresh collection as a fresh manual review.
2. Retain the complete snapshot and observations needed for replay in `evidence/` under new names. Preserve prior published pairs. In the issue branch update the active input references in `evidence/published.json`.
3. Run `npm run task -- verify`, get independent review, and publish only through the existing verified pull request and delivery workflow. An incomplete candidate stays offline; the last verified site remains served.

## Interpret update history

`providerValuesChanged` compares the observed values and source URLs independently of collection timestamps. A collection can succeed with no changed values. `changedRevisionAddonIds` identifies changed assessed commits. `manualObservationInputChanged` compares the exact judgment inputs apart from method version; it includes dates and rationale changes. `methodChanged` compares the engine's effective method versions separately. These flags may be true together, so they do not attribute score changes to a single cause. The checkpoint retains the raw inputs and result for replay.

Historical comparisons require reviewed results for the same task, client, cohort and method, with comparable coverage. The original launch data is one published cohort baseline, not a sufficient time series. Keep a public trend chart deferred until at least two comparable, reviewed collection points exist; distinguish method transitions rather than connecting incomparable scores.

## Scheduled incremental refresh

`evidence/refresh-policy.json` defines daily release and revision checks (every three UTC calendar days for released repositories inactive for at least 30 days), weekly repository metadata, and weekly retry of missing pinned files. Releases with no published tag use the current default branch. A changed revision fetches its pinned TOC and workflow names; unchanged pinned content retains the original source timestamp. Successful observations retain their own dates. No due observations means no requests or timestamp changes.

Before reading releases, revisions or missing files, the collector requires the expected numeric repository ID and explicit public visibility. Each due project uses one repository request, shared with weekly metadata updates and default branch lookup. Identity checks alone leave metadata dates unchanged. Checking all twelve releases and revisions with unchanged, complete pinned content uses 36 requests. A changed revision adds two file requests for that project.

Requests are serialized, each times out after 15 seconds, and collection stops on provider error or rate limits. There are no automatic in-run retries: retry via manual dispatch after the provider reset or the next daily run.

The workflow runs `node scripts/refresh-published.mjs` first. Inventory collection or replay failure blocks discovery, upload and publication. After a successful replay, `node scripts/refresh-discovery-published.mjs` refreshes the bounded [discovery catalog](discovery.md). Each collector saves a new immutable snapshot and updates its pointer only on success.

**A failed refresh can still publish inventory.** Check the job summary and the linked PR before retrying. If discovery fails, its previous pointer, observations and dates remain active. Changed inventory proceeds through the usual verification gate with only its pointer, snapshot and `refresh.json` metrics in the artifact. Unchanged inventory produces no artifact or PR in this case. The workflow still ends in failure so the discovery error remains visible.

For a release lookup failure, check the repository ID, HTTP status, `Retry-After`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` in the discovery log. HTTP 429, or 403 with an exhausted quota or retry delay, indicates throttling. A 403 alone leaves the cause unknown. Both stop discovery until the next due run. A 404 records the release as unavailable. Release reads remain anonymous even when search uses a token.

Re-run a collector locally with a read-only `GITHUB_TOKEN` and `--use-env-proxy` if required. Respect provider reset times. Preserve the original bytes of timestamped provider snapshots. Prettier ignores those generated paths while replay and HTTP artifact checks validate active data.

The [dedicated grounded assessment workflow](grounded-assessment.md#dedicated-daily-assessment) evaluates up to 50 identities per UTC day independently of the ordinary refresh. Both workflows share a concurrency group for protected publication; each checks out current main when it starts. Their distinct automation branches and data-only candidate artifacts allow independent recovery.

Publication requires an explicitly configured repository-scoped identity as the `EVIDENCE_PUBLISH_TOKEN` Actions secret (contents and pull requests write, metadata/checks read). GitHub's default repository token is read-only, cannot trigger the required ordinary PR workflow, and is not used for publication. Without the publication identity a due run reports failure after uploading its candidate artifact; review and promote the artifact through the normal PR path or configure an authorized identity. No settings are changed by the workflow.

With an authorized identity, the workflow creates a provider-only PR from `automation/inventory-evidence`, waits for the required `verify`, then uses the existing protected main merge and delivery path. The PR changes only newly collected snapshots and their active pointers; no manual judgments, method, workflow or code may change. The normal delivery then verifies exact replay, the full internal cohort, current scored comparison and assessed catalog. A new revision can remove a public score until a reviewer updates the manual judgments. The next run checks for [an interrupted publication](#interrupted-data-publication) before collection. Inspect the PR if recovery is blocked. A failed delivery uses the usual [delivery and rollback procedure](delivery.md).

Check the Evidence refresh workflow and the resulting main Delivery run to confirm that automated collection, required verification and production publication all succeeded for a given candidate.

### Interrupted data publication

Both publishers check both automation branches before collecting. A failed
or cancelled first run can leave a verified PR open. Its local data commit
records the publisher run ID. The original upload names its artifact with
the commit SHA. The next run checks the configured publisher's identity,
the original workflow, repository, current main parent and preparation
steps, the unique unexpired artifact and the data-only diff. It uses public
GitHub metadata without downloading artifacts or granting new permissions.

If a push succeeded before the PR opened, the next run also checks the
remote branches when neither publisher has an open PR. A branch already
merged into main needs no recovery. For an unmerged candidate, the same
proof must pass before creating a PR. The commit must have no associated
PR, and the 30 most recently updated PRs must cover the period since the
original run began with no activity on that branch, including closed PRs.
The publisher rechecks the remote refs before creating the PR and checks
its author, base and exact head afterward. A failed request ends the
attempt. A later run can resume a PR that opened despite a lost response.

Only one provable candidate can resume. Just before handing off to the
protected gate, recovery reads the PR's review states once with existing
PR read access. A request for changes, a dismissed or unknown state, a
failed read or a full page of 100 reviews requires maintainer review.
This snapshot cannot detect later objections. The protected gate still
requires successful checks on the exact head. After merging, recovery
checks the parents and tree before collecting again.

#### When recovery stops

The job summary links the affected PR, branch or run. A blocked open PR
stops both publishers. An unproven branch without a PR blocks its own
publisher while the other can continue with a warning.

1. Check the current PR state, reviews, branch head and main Delivery
   before retrying. A lost response can hide a successful creation or
   merge. If main advanced just after a merge, confirm the candidate is
   already in main and inspect the latest delivery. Avoid a second merge.
2. Compare the commit's `Publisher-Run` with the original run, artifact,
   trigger SHA, parent and current main. A run that recovers one merge
   and then publishes a new candidate can have an older trigger SHA.
   Have a maintainer resolve review objections and restore missing
   authority. If only metadata was unavailable, wait for access and quota
   to recover, then let the next scheduled run recheck the proof.
3. If proof expired, the base changed or evidence conflicts, preserve
   the original commit, artifact where available and review history.
   Automatic replacement risks repeating requests and losing decisions.
   A maintainer must reconcile the diff with current main and account for
   both publishers' work and provider limits before authorizing one fresh
   collection. If usage is uncertain, wait for the next budget window.
4. Use the existing PR when possible. Require fresh independent review,
   `npm run task -- verify` and the protected check for the exact updated
   candidate. Confirm the [production delivery](delivery.md). If any
   conflict remains, leave the candidate in place and escalate. Never
   clear a block by deleting or force-updating a branch, closing a reviewed
   PR or carrying an approval over to changed evidence.
