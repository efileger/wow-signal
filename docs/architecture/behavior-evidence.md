# Independent behavior evidence

The add-on comparison reads checked-in `evidence/behavior/*.json` at build time. Each file is a preserved simulated-run record, not a claim of runtime compatibility. The existing assessment method is unchanged: simulation cannot independently establish real-client compatibility, override an incompatible client, or automatically earn points for fit or release verification. Scoring these checks would require a new calibrated method to avoid counting the same evidence more than once.

## Publish a result

Use the pinned harness and scenario instructions from [#32](https://github.com/efileger/wow-signal/issues/32). Keep each run in its own JSON file; do not replace a prior record. Schema v1 accepts only `evidenceKind: "simulated"`. A record identifies the target client/interface, emulated build and API source build (when known), harness source/version/revision, scenario version, collection time, and each add-on’s catalog ID and exact SHA. Each scenario has an ID, human-readable label, outcome (`pass`, `fail`, `unsupported`), and detail. Each add-on record has explicit limitations. An executable pass or fail requires an identified emulated build; an unavailable scenario can have an unknown build.

The static build rejects malformed or different-client inputs. A different add-on revision is retained and shown as stale; it cannot determine the current status. For matching revisions, contradictory pass and fail records from the same harness revision, emulated/API build and scenario are flagged separately. Unsupported results cannot contradict a pass or fail, and an unavailable test does not mean incompatible. Records retain both outcomes and their source. Changes to collection freshness do not change the result's assessed revision or observation date.

Run `npm run test:unit` to exercise the validation and selection rules. The existing artifact/production HTTP contract replays the checked-in records and verifies that visible simulated evidence status, outcome, and revision currency match those records. No add-on code executes in the Astro build or production.

## Manual in-game verification

Where an emulator cannot answer a player decision, obtain permission and use an actual Forever client with the exact recorded build and pinned released add-on. Use a clean test profile, back up existing settings, and disable unrelated add-ons. Follow the documented installation instructions and record load errors. Open the bags, search for an existing known item (or the documented equivalent), move an inventory/reagent item, and exercise the documented default path. Record the expected and observed behavior for each task, the date, exact add-on revision, client build, configuration, reproduction steps, and source for the observation. Mark unsupported or unperformed steps as unknown rather than failing the add-on. Do not automate live gameplay.

Only genuine observed in-client evidence may support the existing separate runtime observation in the assessment engine, after review against the target client and version. A simulation, maintainer statement, source inspection, or manifest declaration is not an in-game observation.
