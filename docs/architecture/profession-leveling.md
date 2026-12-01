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

For the matched fixtures in [#58](https://github.com/efileger/wow-signal/issues/58),
use the scenario inputs and seven criteria defined in the cohort file.
Hold client, recipe/rank prerequisites, starting skill, inventory, prices,
quantity and planner settings constant; vary one input for contrasting
controls. Report purchase spending and owned-material opportunity cost
separately, along with expected craft count/skill gain, acquisition feasibility,
shopping quantities, vendor proceeds, conditional resale and time/travel.
A missing price is unknown rather than free. Distinguish a feasible but
more expensive route from an impossible or unconfirmed one. Synthetic fixture
values and real dated realm samples must remain separate.

Independent observed comparisons are [#59](https://github.com/efileger/wow-signal/issues/59);
until then neither a maintainer claim nor a recipe data file is a verified
route result. Use the existing manual client protocol when offline simulation
cannot exercise the actual profession interface.
