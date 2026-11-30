# 0002: Reuse offline add-on emulation for early behavioral evidence

## Decision

Use the existing MIT-licensed **wowlua** emulator (v0.13.17) for a small, opt-in offline proof against two released inventory add-ons. The adapter drives its existing MCP interface; it is not a new Lua runtime, substitute game client, or general test framework. Keep the resulting observations distinct from claims, manifest declarations, maintainer tests, and genuine in-game observations. This decision does not change assessment scores.

Wardley Mapping: the distinctive, currently evolving capability is **evidence and assessment that help a player choose an add-on**. Lua execution, UI simulation, and test runners are enabling dependencies, not our unique value. The Forever ecosystem is young and emulator fidelity is unsettled, so **prioritize a narrow experiment now**, alongside product validation, rather than building a comprehensive emulator. Reuse existing automation where it produces credible observations, keep manual client checks for consequential gaps, and retain the evidence contract independently of the harness. Defer recurring simulation, broad cohort coverage, infrastructure, and attempts to replace or repair the emulator until players find this evidence useful, a credible scenario can differentiate alternatives, and marginal maintenance/time cost is justified. Reassess at a client build change or when a concrete player decision demands more coverage.

## Alternatives and evidence

| Option                                                                                                             | Findings and tradeoff                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [wowlua v0.13.17](https://github.com/DomenikIrrgang/wowlua/tree/ea50b8feaf991e45ac6d8ef2928ab390911c9149)          | MIT; recent release Nov 21, 2026. [Engine coverage](https://github.com/DomenikIrrgang/wowlua/blob/ea50b8feaf991e45ac6d8ef2928ab390911c9149/docs/emulator-coverage.md), [raw add-on adoption](https://github.com/DomenikIrrgang/wowlua/blob/ea50b8feaf991e45ac6d8ef2928ab390911c9149/docs/guide/agents.md) and [bag engine implementation](https://github.com/DomenikIrrgang/wowlua/blob/ea50b8feaf991e45ac6d8ef2928ab390911c9149/docs/reference/api/notes/C_Container.md). Real raw release packages started and responded to input, with no custom mocks. Provides the lowest integration effort: one binary and pinned UI sources, explicit limitations below. |
| [Wowless](https://github.com/wowless/wowless/tree/c695caab195f06367aec63b9c7ac86241b1f390d)                        | MIT for its own code; vendored components retain their licenses. Its [Forever product](https://github.com/wowless/wowless/blob/c695caab195f06367aec63b9c7ac86241b1f390d/data/products/wowf/build.yaml) actually declares interface 16001 / build 70888 but sets `test: false`. README explicitly calls the project pre-alpha and warns errors are likely harness defects. Docker builds, dependencies and Blizzard client loading require more setup. Not executed or accepted as verified Forever support in this comparison.                                                                                                                                   |
| [AKForeverBags tests](https://github.com/ajkatz/AKForeverBags/tree/bb6a7250ad2c32a0093f60beb8f6c4fbf4768d0c/tests) | MIT add-on with its own Lua scenario tests and a custom `wowmock.lua`. Useful engineering practice, including checks for layout, combat restrictions and taint, but the add-on author owns the emulated behavior and tests. Not an independent cross-add-on client baseline; not run for this experiment.                                                                                                                                                                                                                                                                                                                                                        |

The pinned wowlua API/FrameXML source describes Forever 1.60.1.70888. Its actual emulated `GetBuildInfo()` reports 1.60.1.70450 (interface 16001); [the implementation hard-codes this](https://github.com/DomenikIrrgang/wowlua/blob/ea50b8feaf991e45ac6d8ef2928ab390911c9149/crates/wowlua-engine-core/src/framescript.rs). We record both rather than treating this as exact build equivalence. The source also explicitly [accepts but does not implement native item search](https://github.com/DomenikIrrgang/wowlua/blob/ea50b8feaf991e45ac6d8ef2928ab390911c9149/crates/wowlua-engine/src/iteminfo.rs). We independently reproduce a native bag layout limitation: a clean fixture without an inventory add-on still has four rendered slots after the emulator's bag model grows to six. This prevents attributing a native resize discrepancy to the add-on. Neither supported startup nor a visible window establishes all real-game behavior or visual fidelity.

## Reproduce the small offline experiment

Requires Linux x86-64 with Docker, Python, Git, GitHub CLI and network access **only for acquisition**. No live game client, token, account or in-game bot is needed. Download artifacts into a dedicated public-input-only scratch directory, not a directory containing credentials or the project checkout. No non-project code is executed during acquisition.

```sh
work=$(mktemp -d)
cd "$work"
gh release download -R DomenikIrrgang/wowlua v0.13.17 \
  -p 'wowlua-v0.13.17-x86_64-unknown-linux-gnu.tar.gz*'
sha256sum -c wowlua-v0.13.17-x86_64-unknown-linux-gnu.tar.gz.sha256
tar -xzf wowlua-v0.13.17-x86_64-unknown-linux-gnu.tar.gz
cp wowlua-v0.13.17-x86_64-unknown-linux-gnu/wowlua ./wowlua
mkdir -p ui/camelot ui/strings
git -C ui/camelot init -q
git -C ui/camelot sparse-checkout set Interface/AddOns
git -C ui/camelot fetch --depth 1 --filter=blob:none \
  https://github.com/Gethe/wow-ui-source.git 4cd0ab752a77164f654ccbca9d0c1fe8dafceebe
git -C ui/camelot checkout --detach FETCH_HEAD
curl -fsSL \
  https://raw.githubusercontent.com/Ketho/BlizzardInterfaceResources/c5a49d394564f20c508c71014d6f60d9cd240c71/Resources/GlobalStrings/enUS.lua \
  -o ui/strings/c5a49d394564f20c508c71014d6f60d9cd240c71.lua
gh release download -R ajkatz/AKForeverBags v0.6.0 -p 'AKForeverBags-v0.6.0-forever.zip'
gh release download -R APGM82/BagsForever v1.00 -p '*.zip'
chmod a+rx wowlua
chmod -R a+rX ui/camelot/Interface ui/strings
docker pull ubuntu@sha256:29ac5e68db830ab61b7d77c1ffdb78c73f0631de88a5d77bf4399868f64f38dd
cd -
mkdir -p .cache/evidence
python scripts/probe-wowlua.py "$work" .cache/evidence/wowlua-transcript.jsonl \
  > .cache/evidence/inventory-wowlua.json
```

The acquisition command follows the current adapter release pins in `evidence/fixtures/wowlua/probe-packages.json`; replay older dated results with the repository revision containing their original pins. The adapter checks the binary and release archive SHA-256 values, the exact clean UI commit and global strings checksum, runs each fixture or release in a disposable container with no network, read-only root and bind mounts, cleared environment, non-root UID, all capabilities dropped, no new privileges, resource and wall-clock limits. Host mounts are read-only; transient container filesystems such as `/tmp` are writable. It checks the basic isolation invariants before invoking wowlua. No Docker socket or user home is mounted. The image digest is pinned because the Linux binary requires glibc 2.43; Ubuntu 24.04 could not start it.

Scenario v1 records actual RPC request/response pairs. The positive fixture clicks a button and reads `SmokeClicks == 1` (true); the deliberate negative control checks `SmokeClicks == 2` (false). The fresh-profile inputs define Linen Cloth and Refreshing Spring Water, put both in a 16-slot backpack, and use a 4-slot reagent bag; inventory change grows it to six. `B`, search text and documented slash commands are simulated inputs. A separate combined-bag scenario changes only the native view setting and observes the add-on’s diagnostic moved-slot count; this does not substitute for real-client visual verification. Unexpected assertions become unsupported rather than unsupported API behavior being classified as add-on failure; a broken control aborts publication. The offline output is dated, revision-bound and does not automatically modify checked-in evidence or score. Review it before publishing; preserve the older record.

- [Simulated result](../../evidence/behavior/inventory-wowlua.json)
- [Replay transcript](../../evidence/fixtures/wowlua/inventory-transcript.jsonl)

## Manual client verification for unsupported behavior

A consenting tester on the intended client build should install the exact release archive (verify its checksum), use a fresh test profile with other third-party add-ons disabled, record `GetBuildInfo`, and document configuration and observations with date and screenshots or logs. No live automation. First confirm the client without the add-on: open bags, enter search text with two known items, equip/change the reagent bag, and use combined and separate views. Repeat with each add-on, default settings first, then only the relevant combined-view setting for AKForeverBags. Record whether the release loads without UI errors, B opens the intended view, search materially distinguishes matching and non-matching items, reagent slots reflect the change, and advertised default behavior works. Note any blocked actions, client baseline failures, and missing prerequisites. Record pass/fail/unsupported per scenario; only genuine observations may be called in-game tested. This exercise does not demonstrate compatibility with other builds, classes, configurations, or add-ons.

### Additional action-bar pilot

The same runner can opt in to the action-bar profile. With the same pinned harness/API/strings inputs above, acquire Tidy's exact Forever release in the public-input scratch directory:

```sh
gh release download -R franlol/Tidy v0.3.5 -p 'Tidy-v0.3.5-forever.zip'
```

From the project checkout, run:

```sh
mkdir -p .cache/evidence
python scripts/probe-wowlua.py "$work" .cache/evidence/tidy-transcript.jsonl \
  --profile action-bars --addon Tidy --cache-dir .cache/evidence/probes \
  > .cache/evidence/tidy.json
```

The [profile record and incremental selection instructions](../architecture/behavior-evidence.md#opt-in-category-scenarios) distinguish this narrow release experiment from scheduled production assessment. For manual action-bar checks on the exact Forever client build, first verify that stock bars and a stock keybind work without the add-on. Install the pinned Tidy release with a fresh profile, record stock/replacement visibility, open `/tidy`, enable replacement using the visible control, unlock and move a bar, assign a key to a known spell and verify the expected action in an ordinary player's manually operated client. Record layout, binding, saved settings after reload, errors, and limitations; if baseline or API behavior is unavailable, report unsupported rather than incompatibility.
