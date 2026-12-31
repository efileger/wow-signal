# Independent behavior evidence

The inventory comparison and assessed catalog read checked-in `evidence/behavior/*.json` at build time. Each file is a preserved simulated-run record, not a claim of runtime compatibility. The existing assessment method is unchanged: simulation cannot independently establish real-client compatibility, override an incompatible client, or automatically earn points for fit or release verification. Scoring these checks would require a new calibrated method to avoid counting the same evidence more than once.

The Catalog guide counts each public project once, even across tasks, pages and filters. A manual estimate takes precedence over documented fit. Simulation coverage counts projects with a pass or failure for the assessed version, including partial and conflicting results. In-game coverage counts only current reviewed runtime observations, including incompatibility. The two counts can overlap.

## Publish a result

Use the [pinned harness and reproduction commands](../decisions/0002-reuse-offline-addon-emulation.md#reproduce-the-small-offline-experiment). Keep each run in its own JSON file; do not replace a prior record. Schema v1 accepts only `evidenceKind: "simulated"`. A record identifies the target client/interface, emulated build and API source build (when known), harness source/version/revision, scenario version, collection time, and each add-on’s catalog ID and exact SHA. Each scenario has an ID, human-readable label, outcome (`pass`, `fail`, `unsupported`), and detail. Each add-on record has explicit limitations. An executable pass or fail requires an identified emulated build; an unavailable scenario can have an unknown build.

The static build rejects malformed or different-client inputs. A different revision or unconfirmed package remains available as history and cannot determine the current status. For matching evidence, contradictory pass and fail records from the same harness revision, emulated/API build and scenario are flagged separately. Unsupported results cannot contradict a pass or fail, and an unavailable test does not mean incompatible. Records retain both outcomes and their source. Changes to collection freshness do not change the result's assessed revision or observation date.

When a run identifies a release, its tag must match even at the same commit. Inventory records also require the tested ZIP ID and, where recorded, name. The [probe manifest](../../evidence/fixtures/wowlua/probe-packages.json) supplies archive identities and checksums. The original inventory records predate asset IDs, so the single ZIP on their [matching launch release](../../evidence/snapshots/inventory-launch.json) supplies the ID when the manifest advances. Revision-only records make no package claim.

Compare the tested tag, SHA and archive name with the displayed grounded release. When the [daily queue](grounded-assessment.md) has recorded `release.zipAssets`, the matching archive must also have the tested asset ID. A replacement under the same name makes the simulation historical. Older name-only pins cannot establish such a mismatch. An unscored inventory entry with a grounded catalog listing must match both the inventory package and the displayed grounded release. Provider matching never verifies archive bytes.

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

Before an uncached run, check `docker info --format '{{json .}}'` locally.
The runner requires `CgroupDriver` to be `systemd` or `cgroupfs` and
`MemoryLimit`, `CpuCfsPeriod`, `CpuCfsQuota` and `PidsLimit` all true.
Some rootless servers accept the flags without enforcing the limits.
If support cannot be confirmed, use a capable executor or defer the run.
An exact cache hit replays the observation without contacting Docker.

After the [ordinary refresh](refresh.md), opt in to a single known release against the collected snapshot. A new release requires checking the provider release and manifest, reviewing the archive and recording its exact tag, resolved commit, asset ID, archive name and SHA-256 in the probe pins before execution. Keep historical observations and transcripts; do not alter their dates or reinterpret their outcomes. First acquire the [pinned public inputs](../decisions/0002-reuse-offline-addon-emulation.md#reproduce-the-small-offline-experiment) in an isolated scratch directory. Then, for example:

```sh
mkdir -p .cache/evidence
python scripts/probe-wowlua.py "$work" .cache/evidence/bags-transcript.jsonl \
  --profile inventory --addon BagsForever \
  --snapshot "evidence/$(node -p 'require("./evidence/published.json").snapshot')" \
  --cache-dir .cache/evidence/probes > .cache/evidence/bags.json
```

Use the current complete provider snapshot (or the exact reviewed candidate before promotion). The selected Forever release must match catalog ID, revision, tag, asset ID/name and declared interface; an unmatched release needs reviewed adapter pins before execution. Acquisition checks the archive's exact SHA-256. The runner keys the cache to the selected release and archive, client/API builds, harness/runtime pins, scenario version/profile, and runner code digest. It caches the complete record and transcript, retaining the original observation date, and refuses corrupted cache entries. Changing an unrelated package pin does not invalidate this result. Run without the optional cache for a fresh dated observation.

The inventory retest of [AKForeverBags v0.6.0](../../evidence/behavior/akforeverbags-v0-6-0.json) retains its own [RPC transcript](../../evidence/fixtures/wowlua/akforeverbags-v0-6-0-transcript.jsonl). The historical v0.5.1 run remains visible as a different revision on the current snapshot; the new result does not restore stale manual scoring.

The `action-bars` pilot's [dated Tidy v0.3.5 result](../../evidence/behavior/action-bars-tidy.json) and [RPC transcript](../../evidence/fixtures/wowlua/action-bars-transcript.jsonl) remain available for replay. Simulation alone does not qualify Tidy for a public listing. Tidy has no discovery topics, so the [supplemental public identity record](../../evidence/behavior-projects.json) identifies the project and observed release separately from the topic sample. Its identity is from [the repository ID endpoint](https://api.github.com/repositories/1454614865); the December 10 release observation resolved [the latest release](https://api.github.com/repos/franlol/Tidy/releases/latest) to [v0.4.1's SHA](https://api.github.com/repos/franlol/Tidy/commits/v0.4.1), different from the tested v0.3.5. Thus the simulated record is historical, not proof of v0.4.1 behavior. The manually observed release is not part of automated topic refresh. Recheck it when reviewing a future retest; preserve the pilot and compare against the assessed release. It uses a unique visible labeled control from the actual frame tree and a screen click to change the stock/replacement visibility, not a setting injected directly into the add-on.

Review each complete record before copying it into the published evidence directory. Keep the scheduled data publication path free of add-on execution. A mismatch or unavailable harness leaves existing evidence unchanged; skip until inputs can be credibly pinned and tested. Reuse the manual protocol for consequential gaps such as Tidy's layout and keybindings. Extend profiles only where the simulated controls reproduce an observable player task, an add-on adapter is small, and the per-release time and maintenance cost fit the measured decision value. Each selected release uses two containers (control and add-on), limited to one CPU, 1.5 GiB, 64 PIDs and 120 seconds per session. Local cold pilots took roughly 22–28 seconds each; unchanged-input replay took under 0.1 seconds. A serial 100-release cold run at those times would take roughly 37–47 minutes before acquisition, so keep runs opt-in and per-release. Representative-player validation remains needed before broadening recurring coverage.
