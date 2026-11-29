# Refresh the inventory comparison

Collect provider metadata weekly. The published collection becomes stale 14 days after its recorded `collectedAt`, even if no deployment happens. The page exposes the collection date and a no-script expiry date; JavaScript checks age on each page visit. This is collection freshness, not proof every add-on was revisited in the game or every criterion remains current. Revision-specific observations retain their original dates and become stale when the assessed revision changes.

## Prepare, review and publish

Use the existing GitHub collector and offline assessment engine after bootstrap. Use the exact published snapshot and observations currently imported by `apps/web/src/lib/catalog.ts`. For example, replay the original launch method:

```sh
node --use-env-proxy scripts/refresh-evidence.mjs \
  evidence/snapshots/inventory-launch.json \
  evidence/observations/inventory-launch.json
```

Use a read-only `GITHUB_TOKEN`: twelve curated repositories require 60 serialized GitHub REST requests. An anonymous quota can be exhausted by a single run. Respect provider retry/reset times; a missing optional TOC or workflow is unknown, not a failed request.

The command collects the entire cohort, replays the judgments and atomically writes an immutable `.cache/refresh/<timestamp>-<uuid>.json` candidate. It includes the exact provider snapshot, judgment input, replayed result, previous collection/method identifiers and change indicators. It neither overwrites a prior checkpoint nor edits the published inputs. A provider, validation or calculation failure exits non-zero and publishes no candidate. Last complete checkpoints and the deployed catalog retain their own dates; do not advance the published timestamp on failure.

Review the candidate before promotion:

1. Inspect `changes` and assessment coverage. Recheck judgments against changed revisions; stale judgments are unknown, not carried-forward scores. The command can accept a third JSON path containing reviewed judgments (including a different explicitly supported method). Do not treat a fresh collection as a fresh manual review.
2. Retain the complete snapshot and observations needed for replay in `evidence/` under new names. Preserve prior published pairs. In the issue branch update the active input references in `apps/web/src/lib/catalog.ts` and `scripts/http-contract.mjs` together.
3. Run `npm run task -- verify`, get independent review, and publish only through the existing verified pull request and delivery workflow. An incomplete candidate stays offline; the last verified site remains served.

## Interpret update history

`providerValuesChanged` compares the observed values and source URLs independently of collection timestamps. A collection can succeed with no changed values. `changedRevisionAddonIds` identifies changed assessed commits. `manualObservationInputChanged` compares the exact judgment inputs apart from method version; it includes dates and rationale changes. `methodChanged` compares the engine's effective method versions separately. These flags may be true together, so they do not attribute score changes to a single cause. The checkpoint retains the raw inputs and result for replay.

Historical comparisons require reviewed results for the same task, client, cohort and method, with comparable coverage. The original launch data is one published cohort baseline, not a sufficient time series. Keep a public trend chart deferred until at least two comparable, reviewed collection points exist; distinguish method transitions rather than connecting incomparable scores. The current repeatable cycle is manual. [Issue #40](https://github.com/efileger/wow-signal/issues/40) specifies the next step: scheduled incremental refresh and verified data publication without an agent session, starting with the existing cohort.
