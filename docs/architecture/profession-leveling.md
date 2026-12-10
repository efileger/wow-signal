# Compare profession leveling routes

The `profession-leveling-task-v1` [cohort](../../evidence/professions/cohort-v1.json)
defines a bounded experiment for choosing a leveling planner for Tailoring,
Enchanting and Cooking. It links two public, GPL-3.0 Forever release candidates
to the immutable grounded refresh snapshot and records asset IDs and provider SHA-256
digests, declared profession coverage and known limitations. Package bytes
have not been downloaded or executed for this cohort. The cohort fixes the
selected revisions rather than automatically changing with the published pointer;
recheck and version the cohort before testing a different release.

Replay the cohort from the repository root:

```sh
node scripts/profession-cohort.mjs
npm run test:unit -- scripts/profession-cohort.test.mjs
```

`candidate` means the release identity and pinned documentation/manifest
support selecting it for a controlled test, not that its routes work. The
replay preserves the underlying task signals, flags stale, missing or
conflicting identities and does not assign a quality score. Both planners
document cost and shopping assistance; the claimed tradeoffs must be tested.
SkillUp Forever's check-run sample is mixed. Craft Ladder's release job does
not independently test player behavior. The existing inventory method and
engineering assurance remain unchanged.

The cohort also records bounded discovery-only candidates and unresolved
names. These are not penalized for lack of a confirmed distributed package or
reviewed license. A guide-style comparison candidate is Forever Profession
Trainer; use an independent fixed feasible route as the initial control
instead of accepting a guide's advertised optimum. Extend the cohort only
after confirming identity, release and source permissions.

## Matched controls and reference calculations

Replay [scenarios-v1.json](../../evidence/professions/scenarios-v1.json)
from [#58](https://github.com/efileger/wow-signal/issues/58):

```sh
node scripts/profession-scenarios.mjs
npm run test:unit -- scripts/profession-scenarios.test.mjs
```

These are **synthetic controls**, not real realm prices, claims about live
Forever recipe chances or observed planner outputs. The recipe IDs, names,
reagents and outputs are transcribed from the cohort's pinned SkillUp data
(which declares beta build 1.60.1.71139), not separately established in the
client. The fixture preserves the exact source hash. All prices, quantities,
starting attributes, known recipes, rank prerequisites, fees and independent
per-craft skill probabilities are assumptions. No authenticated realm
auction feed or human-operated client observation is established; a dated
real sample remains a separate input for the matched comparison, not a
substitute for the synthetic controls.

For each case the fixed baseline and bounded alternatives have hand-computed
reference outputs in the fixture. Monetary units are integral copper.
Tailoring 30–32: buy two bolts and thread (24 copper gross), craft one bolt
(14 gross), or craft both (12 gross). All make two cloaks with 22 assumed
vendor copper; the latter two consume 8 copper of owned cloth. Their economic
net costs are 2, 0 and −2 respectively for 2, 3 and 4 crafts. This covers
the possible bolt sourcing choices for exactly two cloaks, not a global
optimum. Enchanting 10–12: two certain attempts (24 copper) versus four
half-probability attempts (18 cash plus 6 owned value); the latter yields
two expected points but may not reach the target. Cooking 74–76: two crafts
(32 copper) plus modeled training (20 copper) reach the target under the
assumptions; skipping training cannot reach it even if nominal cost is lower.

To compare a captured planner recommendation, map it to ordered
`{ craft: spellId, count: positiveInteger }` and `{ train: true }` steps,
then pass those steps and the unmodified scenario to
`evaluateRoute(scenario, steps)` in `scripts/profession-scenarios.mjs`.
Use a new explicitly identified fixture for a changed client, stock, price,
recipe, rank or probability; keep the original for replay.

- `consumed` totals reagents, including intermediates;
  `shopping` is purchases after consuming crafted intermediates and then
  owned stock. `ownedUsed` and remaining quantities reconcile the inventory.
- `grossCopper` includes required purchases and rank fees.
  `ownedCopper` is foregone initial stock valued at the assumed unit
  purchase quote as a proxy, not new cash. Missing prices yield null totals
  rather than zero. `netCopper` subtracts modeled guaranteed vendor
  receipts for leftover crafted items only. `economicCopper` adds
  `ownedCopper` to net; do not charge intermediate materials again.
  Conditional auction and disenchant proceeds are separate alternatives,
  never summed together or added to vendor receipts. A zero means no
  proceeds were modeled for that alternative, not that the item is worthless. No value in these fields establishes that a real sale occurred.
- `crafts` is a fixed planned attempt count; expected/minimum/maximum
  skill gains respect the modeled rank cap. A stochastic outcome is not
  a guaranteed target. No adaptive stopping policy, live skill threshold
  curve, travel time, acquisition other than the selected rank training,
  real sale, or full planner optimizer is modeled.
- `feasible` means the whole proposed route fits the **assumed** inputs
  and guarantees the target under the chosen probability model, with
  known prices. Compare costs only for like-for-like feasible routes.
  `infeasible` means a demonstrated supply, prerequisite or progress
  failure in the model. `unknown` marks missing prices/supply or uncertain
  prerequisites/progress. For fully replayed routes `targetOutcome`
  separates possible, guaranteed and unreachable progress from price
  uncertainty. Early rejection returns status and reason without
  pretending to calculate a complete route cost.

Independent observed comparisons are [#59](https://github.com/efileger/wow-signal/issues/59);
until then neither a maintainer claim nor a recipe data file is a verified
route result. Use the existing manual client protocol when offline simulation
cannot exercise the actual profession interface.
