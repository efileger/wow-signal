# Independent behavior evidence

The add-on comparison reads checked-in `evidence/behavior/*.json` at build time. Each file is a preserved simulated-run record, not a claim of runtime compatibility. The existing assessment method is unchanged: simulation cannot independently establish real-client compatibility, override an incompatible client, or automatically earn points for fit or release verification. Scoring these checks would require a new calibrated method to avoid counting the same evidence more than once.

## Publish a result

Use the [pinned harness and reproduction commands](../decisions/0002-reuse-offline-addon-emulation.md#reproduce-the-small-offline-experiment). Keep each run in its own JSON file; do not replace a prior record. Schema v1 accepts only `evidenceKind: "simulated"`. A record identifies the target client/interface, emulated build and API source build (when known), harness source/version/revision, scenario version, collection time, and each add-on’s catalog ID and exact SHA. Each scenario has an ID, human-readable label, outcome (`pass`, `fail`, `unsupported`), and detail. Each add-on record has explicit limitations. An executable pass or fail requires an identified emulated build; an unavailable scenario can have an unknown build.

The static build rejects malformed or different-client inputs. A different add-on revision is retained and shown as stale; it cannot determine the current status. For matching revisions, contradictory pass and fail records from the same harness revision, emulated/API build and scenario are flagged separately. Unsupported results cannot contradict a pass or fail, and an unavailable test does not mean incompatible. Records retain both outcomes and their source. Changes to collection freshness do not change the result's assessed revision or observation date.

Run `npm run test:unit` to exercise the validation and selection rules. The existing artifact/production HTTP contract replays the checked-in records and verifies that visible simulated evidence status, outcome, and revision currency match those records. No add-on code executes in the Astro build or production.

## Manual in-game verification

For unsupported or consequential scenarios, follow the [manual client verification protocol](../decisions/0002-reuse-offline-addon-emulation.md#manual-client-verification-for-unsupported-behavior) against the exact intended client build and released add-on.

Only genuine observed in-client evidence may support the existing separate runtime observation in the assessment engine, after review against the target client and version. A simulation, maintainer statement, source inspection, or manifest declaration is not an in-game observation.

## Opt-in category scenarios

The pinned wowlua runner has two profiles (scenario version 1):

| Profile       | Released add-ons with adapters | Player task and simulator control                                                                                  |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `inventory`   | AKForeverBags, BagsForever     | Open bags, search, refresh reagent slots; stock bag resize is the negative baseline.                               |
| `action-bars` | Tidy                           | Keep stock bars by default, open settings, enable replacement; stock action bar visible in the no-add-on baseline. |

Every uncached run also exercises the independent smoke fixture's successful click and deliberately false assertion. The load flag is mechanical; visible configuration and response to a simulated player click are separate observations. A missing capability or inconclusive result is unsupported, not an add-on failure.

After the [ordinary refresh](refresh.md), opt in to a single known release against the collected snapshot. First acquire the [pinned public inputs](../decisions/0002-reuse-offline-addon-emulation.md#reproduce-the-small-offline-experiment) in an isolated scratch directory. Then, for example:

```sh
mkdir -p .cache/evidence
python scripts/probe-wowlua.py "$work" .cache/evidence/bags-transcript.jsonl \
  --profile inventory --addon BagsForever \
  --snapshot evidence/snapshots/2026-11-29-inventory-refresh.json \
  --cache-dir .cache/evidence/probes > .cache/evidence/bags.json
```

Replace the snapshot path with the current complete provider snapshot. The selected Forever release must match catalog ID, revision, tag, asset ID/name and declared interface; an unmatched release needs reviewed adapter pins before execution. Acquisition checks the archive's exact SHA-256. The runner keys the cache to the selected release and archive, client/API builds, harness/runtime pins, scenario version/profile, and runner code digest. It caches the complete record and transcript, retaining the original observation date, and refuses corrupted cache entries. Changing an unrelated package pin does not invalidate this result. Run without the optional cache for a fresh dated observation.

The `action-bars` pilot is [a dated result](../../evidence/fixtures/wowlua/action-bars-tidy.json) with its [RPC transcript](../../evidence/fixtures/wowlua/action-bars-transcript.jsonl), not published catalog evidence yet: Tidy is not in the assessed cohort. It uses a unique visible labeled control from the actual frame tree and a screen click to change the stock/replacement visibility, not a setting injected directly into the add-on.

Review each complete record before copying it into the published evidence directory. Keep the scheduled data publication path free of add-on execution. A mismatch or unavailable harness leaves existing evidence unchanged; skip until inputs can be credibly pinned and tested. Reuse the manual protocol for consequential gaps such as Tidy's layout and keybindings. Extend profiles only where the simulated controls reproduce an observable player task, an add-on adapter is small, and the per-release time and maintenance cost fit the measured decision value. Each selected release uses two containers (control and add-on), limited to one CPU, 1.5 GiB and 120 seconds per session. Local cold pilots took roughly 22–28 seconds each; unchanged-input replay took under 0.1 seconds. A serial 100-release cold run at those times would take roughly 37–47 minutes before acquisition, so keep runs opt-in and per-release. Representative-player validation remains needed before broadening recurring coverage.
