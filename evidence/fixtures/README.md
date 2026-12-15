# Assessment fixtures

`assessment-v0.1.json` is an independent oracle for [issue #12](https://github.com/efileger/wow-signal/issues/12), derived from the accepted [issue #10 calibration](https://github.com/efileger/wow-signal/issues/10) on November 27, 2026. It is not a snapshot of engine output or a replacement for the evidence schema. No engine implementation was used to produce the expected values.

## Numeric assertions

Map the six ratings, in the listed criterion order, onto the engine's accepted input contract. The respective weights are 25, 20, 15 (purpose), and 20, 10, 10 (engineering). `null` denotes unresolved evidence; zero denotes an assessed adverse result. Scores, coverage and missing-weight range endpoints are percentages on a 0–100 scale. Compare unrounded numbers with an absolute tolerance of `1e-6`; if an interface exposes rounded numbers, test rounding separately. Do not round intermediate pillar calculations.

The four `calibration-*` cases are the owner's hand-calibrated simple unified bags/search judgments. Their IDs join to the checked-in schema-v1 evidence snapshot. Their ordinal judgments and supporting sources come from #10, not from GitHub metadata alone. All four have declared Forever support, not an independent runtime pass. Other cases are synthetic. The `expected` values are fixed literals; do not regenerate them from the scorer.

Independent arithmetic examples:

- AK: purpose contributes 140/3, engineering contributes 320/9, so the estimate is 740/9. Known weight is 90 and the possible full-score range is 220/3 to 250/3.
- Asymmetric sparse: purpose contributes 60; engineering contributes 80/9 (verification 1, documentation 0). Known weight is 50 and the full-score range is 80/3 to 230/3. A global known-weight mean would instead give 160/3, which is incorrect.
- Unknown default: remaining criteria are strong; the estimate is 100, but only 75% of total weight is covered. Replacing unknown with observed zero gives 75 with full coverage.

## Combined offline calibration

Run `node scripts/bag-calibration.mjs` to compare `bag-trial-v2` with
[the original experiment](https://github.com/efileger/wow-signal/issues/142)
on all twelve launch reviews. The fixed inputs combine documented scope,
merchant source paths, publisher checks and reader instructions under the
same v0.2 weights. The comparison joins judgments **after** assessment,
checking identity, revision, release metadata and assets. A project without
a packaged release stays in the report with an exclusion reason. Simulations
and actual client observations are separate from these estimates.

`before` and `summary` count agreement only where both sides rated the
criterion. `unknownReviewed` includes reviewed criteria on excluded releases.
`weightedCoverage` averages known weight over eligible releases, including
those without a score. A false positive is a positive rating against a
reviewed zero. Without comparable zeros the rate is undefined. Compare
`common` for score error on identical pairs. A lower mean across an expanded
sample does not demonstrate lower error on the original pairs. The
`standardInputs` and `withJobDetails` counts still describe the original
trial's input variants.

Read `pairwise` in `before`, `summary` and the two `common` samples
to compare the order of point estimates for the same task. Each unordered
pair needs estimates from both the trial and the review for both projects.
Differences up to one millionth of a point count as ties. The report
counts ties on each side separately from reversals and agreements.
`separated` counts pairs whose trial ranges have a gap larger than that
tolerance. Touching or overlapping ranges leave the order uncertain.
These ranges describe missing criterion weight. They do not measure
statistical confidence or player preference.

To recollect supplements for the fixed release evidence, set
`GITHUB_TOKEN` for the read-only GitHub requests and choose a new file.

```sh
node --use-env-proxy scripts/bag-calibration.mjs --collect \
  evidence/fixtures/bag-assessment-v1.json .cache/calibration.json
node scripts/bag-calibration.mjs --compare .cache/calibration.json
```

For another grounded snapshot, substitute its path at collection and use
`--evaluate` instead of `--compare` to omit the historical join. The command
reuses successful repository and README reads within a run and caps the
combined collection at 350 requests in addition to individual limits below.
It writes only after successful collection and refuses to replace a file.
Observation timestamps can change input hashes between collections. Retain
the bundle for exact replay. Job records can expire.

For another collection, optionally reuse completed merchant source inspections
from a prior local bundle. Supply the original grounded snapshot (or a newer
one) and a different output path.

```sh
node --use-env-proxy scripts/bag-calibration.mjs --collect \
  evidence/fixtures/bag-assessment-v1.json .cache/repeat.json \
  --reuse .cache/calibration.json
```

Reuse requires current eligibility, a fresh public repository identity check
and a matching SHA-256 digest of the input entry, trial and extractor versions
and nonempty extracted sample. This detects accidental changes. Use only your
own trusted bundles. Reused citations retain their actual observation dates.
Missing samples remain retryable. Reader guides, README supplements and
publisher checks follow the fresh collection path. Omit `--reuse` to force
a complete refresh.

Fresh bundles also contain `documentedOptIns`. Inspect that array directly
for dated README quotes about junk selling and repairs. The
`merchant-opt-in-v1` rule accepts a single explicit instruction in plain
prose or a bullet with at most one continuation line. It keeps grouped
instructions intact. A statement about a helper can leave the exact trigger
unspecified. The collector skips ambiguous passages, repeated action
mentions outside the passage and unsupported markup. An empty result
leaves the setting unknown.

Use the linked line range, commit and blob to check the publisher's claim.
Compare with the same release's [source declarations](#offline-merchant-setting-declarations)
and activation evidence separately. A quote cannot establish what runs,
whether an emulator exercised it or what a player saw. This array is
recollected from the existing README read and is outside the score inputs.

This small development sample lacks independent client testing and leaves
most criteria unresolved, including differentiation and maintenance.
Keep these estimates out of public scores and scheduled publication.

## Offline documentation bounds

Run `node scripts/reader-evidence.mjs` to add `bag-reader-bounds-v1` alone
to the original bag trial. Compare the resulting documentation ratings,
coverage and score differences on matching revisions. This experiment
does not feed the site or measure readability or actual gameplay.

The [saved evidence](reader-evidence.json) binds each inspection to the
commit, complete tree, manifest and README blob. Use its one-based README
line numbers to check the cited instructions and installation section.
The [v0.2 reader checks](../../docs/architecture/README.md#v02-documentation-and-developer-experience)
permit two narrow deductions.

- A README consisting solely of a CI badge, with no other player guide or
  changelog in the tree, supplies no player instructions (0).
- A single guide with a Forever inventory purpose, an installation path,
  search instructions and a command table for opening, settings and reset
  supports a player range of 2–3. Without a documented contributor setup
  and validation path, the contributor range is 0–1. These bounds force 2.

The check treats code, assets, licenses, CI configuration and bundled
library notices separately from add-on guides. It withholds on additional
guide paths, contributor signals, unsupported command forms, unavailable
files or incomplete trees. A missing README never earns a zero. This
bounded English-language rule cannot resolve arbitrary prose or verify
that the commands work.

To collect another sample using the existing read-only GitHub adapter,
choose a new output path. Collection checks at most 50 eligible pins, six
requests per pin, 10,000 tree entries and 128 KiB per document, including
up to two distinct changelog blobs. Pass the parsed result and corresponding
snapshot entry to `readerRating(pin, evidence)`.

```sh
node --use-env-proxy scripts/reader-evidence.mjs \
  evidence/fixtures/bag-assessment-v1.json .cache/readers.json
```

## Contract scenarios

The `behaviorCases` describe additional assertions for the assessment adapter and comparison contract once they exist. They are scenario inputs, not the production observation schema; adapt them rather than forcing engine internals to match the fixture layout. `example.invalid` URLs and symbolic revisions are synthetic. The stale release case borrows a rating vector only; it makes no claim about the real Bagnon project. Keep the evidence links, dates, and source types from actual observations when replaying calibration cases.

Test stale or mismatched revision evidence without inventing an age threshold: v0.1 requires exposing stale evidence and unresolved judgments but does not specify a fixed expiry interval. Similarly, compatibility gating is outside the weighted estimate; ranking uncertainty is not a mandated tie-break algorithm. An absent pillar withholds the estimate; the range remains the mathematical possible interval, not an estimate or statistical confidence interval.

The numeric vectors run as pure unit tests and the behavior cases as narrow evidence/comparison contract tests in `scripts/assess-evidence.test.mjs`. Run `npm run test:unit`. The fixtures require no provider calls, in-game claims, added dependencies, or live service.

## Merchant defaults in the offline trial

Run `node scripts/bag-assessment.mjs --merchant-defaults` to compare
`bag-trial-merchant-v1` with the same reviews as the original trial below.
The [source sample](merchant-defaults-v1.json) records blob IDs, acquisition
URLs and dates. Follow the cited file path at the reported revision. Line
numbers identify the setting, initialization, event, guard and API call.
The trial uses luaparse 0.3.1 for static Lua 5.1 syntax. It runs no add-on
code and never feeds public scores or cautions. Recollect older samples
before replay. The reader requires `merchant-paths-v4` in the evidence.
The combined collector automatically refreshes older source inspections
even with `--reuse`.

The method checks for replaced owners, database assignments, registration
overrides and returns before registration. An existing-profile return is
accepted only at the start of initialization. An AceDB profile requires
a matching direct initializer call in `OnInitialize`. Across files,
both methods must use the second add-on argument as their namespace.
The profile file lists direct owner fields to flag conflicting lifecycle
methods or callbacks. The shared name and call are source evidence. Runtime identity and
execution remain unverified.

The rule checks bindings, initialization and transaction conditions. It
accepts only narrow tests for capability, positive repair cost, sufficient
funds, item quality, sale value or junk availability. It checks an early
return in the opposite direction to a transaction guard. For example,
`money < cost` can skip an unaffordable repair but cannot establish a repair
path when it guards the call itself. Escaped setting keys, unsupported
arithmetic and ambiguous comparisons prevent activation claims. If an
empty-list check gates the action, only a producer that directly appends
records to a local table qualifies. A filtered loop can still leave an
enabled declaration with unknown activation.

A limited default-path rating (1) requires a literal enabled default,
a recognizable fresh-profile copy or AceDB initialization, and a matching
positive setting check around a transaction in a merchant-open handler.
A matching disabled guard requires enabling the setting on that path.
Declarations alone do not establish activation. A disabled flag cannot
establish usability. Dynamic settings, contradictory writes, unsupported
syntax or missing inputs leave gaps. This bounded inspection cannot prove
reachability, resolve arbitrary aliases, inspect every override or establish
runtime outcomes. The [original trial](#offline-bag-comparison) still runs
without this evidence.

To collect a new sample at eligible pins, use a new output path and the
existing read-only GitHub environment. Change the input to a grounded
snapshot to sample new inventory releases.

```sh
node --use-env-proxy scripts/collect-merchant-defaults.mjs \
  evidence/fixtures/bag-assessment-v1.json .cache/merchants.json
```

Pass the parsed snapshot and collected object to `evaluateBags(snapshot, sources)`.
Collection checks public identity, reads the selected manifest and samples
up to eight directly listed core, configuration and merchant Lua files
(256 KiB per file). It skips XML includes and library folders. Limit a run
to 50 eligible entries, at most 500 serial reads. A provider error aborts
before writing output. Unavailable files withhold that project's sample.

## Check executable Lua suites offline

Run `node scripts/executable-verification.mjs` to compare release verification
before and after `lua-suite-v1` on the [bag trial](#offline-bag-comparison).
It replays [saved citations](executable-verification.json) without changing
the original trial, public ratings or publishing jobs.

To collect fresh citations from a trial snapshot containing successful job
steps, use a new output path.

```sh
node --use-env-proxy scripts/executable-verification.mjs --collect \
  evidence/fixtures/bag-assessment-v1.json .cache/suite-evidence.json
```

The collector checks up to two candidate jobs per release and stops at 100
GitHub reads. It requires a successful push run at the public repository
and commit, an unmodified checkout step and a direct, required Lua test
command. The source check looks for an inventory assertion, a failure
helper and a final nonzero failure exit. It parses up to 64 KiB of workflow
and 1 MiB of suite source per job without running third-party code. It
retains blob IDs and line references. To evaluate another trial, pass each
`evaluateBags` row and the parsed citation array to `executableVerification`.
The SHA-256 digest binds each citation to the original trial input key, job,
step, command, source blobs and lines. A changed snapshot entry or job
record, even a new observation time, requires fresh collection for that
entry. A complete rerun costs at most six reads per eligible entry within
the shared 100-read limit. A supported job earns 3. Missing or unsupported evidence leaves the previous
rating unchanged, including unknowns. Static inspection cannot establish
every code path, coverage, packaging order or in-game behavior.

## Offline bag comparison

Run `node scripts/bag-assessment.mjs` from the repository root to print the
`bag-trial-v1` report as JSON. It reads only checked-in files. The trial
computes its ratings before joining the [v0.2 reviews](../observations/inventory-launch-v0.2.json).
Match by repository ID, commit, tag, publication date and package names.
The reference covers all twelve [launch projects](../snapshots/inventory-launch.json).
Three had only source revisions. These remain in the report without a release
estimate. See [#142](https://github.com/efileger/wow-signal/issues/142) for results.

The [trial fixture](bag-assessment-v1.json) preserves the nine packaged pins
and the dates of the later public GitHub observations. For each numeric
repository ID, public identity was checked before using
[the release collector](../../scripts/collect-grounded-evidence.mjs) to read
the pinned TOC, README and commit checks. The file blob IDs identify the
source bytes. A missing README stays unknown. The sample retains the standard
inventory v3 excerpts. Separate `additionalLines` contain short search and
vendor excerpts from the same README for the trial only. The topic baseline
uses the original v3 excerpts and the [catalog scorer](../../apps/web/src/lib/catalog-scores.ts).
The `jobs` map records the successful step names for successful Actions jobs
at the matching commit, keyed by the check run's job URL. The ordinary
refresh does not collect these extra step details. Compare `standardInputs`
(ordinary fields), `withJobDetails` (also successful steps) and `paired`
(both supplements) for the number of estimates on the same pins.

| Criterion            | Trial rule and limits                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Default path         | Unknown. Requires fresh-profile settings and evidence of first use, including vendor side effects. Feature claims cannot establish defaults.                                                                                   |
| Scope                | 2 for a documented bag replacement or single view with search and broader category or vendor features. Otherwise unknown. Matching lines are listed in that order. Silence cannot establish focused scope.                     |
| Differentiation      | Unknown without a comparable task against the stock UI.                                                                                                                                                                        |
| Release verification | Require a complete passing check sample at the exact commit. Give 1 for packaging alone, 2 for lint plus packaging or a named test step with Lua setup in the same job. Step names alone cannot establish test contents for 3. |
| Maintenance          | Unknown without dated maintenance and issue-response evidence.                                                                                                                                                                 |
| Documentation        | Unknown without the player and contributor paths required by [v0.2](../../docs/architecture/README.md#v02-documentation-and-developer-experience).                                                                             |

The existing 60/40 calculation requires evidence in both pillars. Even a
paired estimate covers only 40% of the full weights. The range shows what
the missing weights could change. A positive rating against a reviewed zero
counts as a false positive. With no comparable zeros the rate is undefined.
A missing review is excluded from agreement counts. Simulations and real
client results are reported separately and contribute no points. The rules
were developed on this sample, so agreement here cannot establish accuracy
on unseen releases. The public site and scheduled jobs never import the trial.

### Recollect the trial supplements

To rebuild the extra inputs from public GitHub, use a fresh output path.
The [collector](../../scripts/collect-bag-inputs.mjs) discards prior supplements
and keeps the grounded release pins fixed. Set `GITHUB_TOKEN` if needed.

```sh
node --use-env-proxy scripts/collect-bag-inputs.mjs \
  evidence/fixtures/bag-assessment-v1.json .cache/bag-trial.json
node --input-type=module <<'JS'
import trial from "./.cache/bag-trial.json" with { type: "json" };
import { compareBags } from "./scripts/bag-assessment.mjs";
console.log(compareBags(trial).summary);
JS
```

For other releases, pass a grounded snapshot instead and use
`evaluateBags(trial)` from the same module. Only the original cohort can
be paired with the historical reviews.

The command reports duration and requests (100 serial reads maximum).
It confirms public repository identity, checks pinned README bytes and
existing excerpts, and reads jobs from passing check samples at the commit.
It saves at most 24 extra search and merchant lines of 320 characters each
and 64 successful step names of 160 characters each per job. Larger samples
or READMEs over 131,072 UTF-16 code units lose that supplement. Checklist
items are skipped. A candidate with brackets or a URL withholds the extra
README sample because a link can hide a contradiction. Missing files
and jobs leave the original facts intact. Provider errors and mismatched
evidence abort collection before writing. Keep the output for offline
replay since historical jobs may expire.

## Offline merchant setting declarations

Use a grounded snapshot and a new output file to inspect literal configuration
on packaged inventory and utility releases. Set `GITHUB_TOKEN` for read-only
GitHub requests.

```sh
node --use-env-proxy scripts/merchant-settings.mjs \
  evidence/fixtures/bag-assessment-v1.json .cache/merchant-settings.json
```

The `junkSale` and `repair` fields in `merchant-settings-v1` report
**declarations only**. Each non-null result identifies a boolean
literal in a default table, settings row, feature registration or named
module. Inspect the cited source, blob and one-based line at the given
revision. A false value describes that declaration only.
Presets, initialization, extra conditions or other files can override a value.
The command neither infers merchant behavior nor contributes to any score.

Check the separate `branches` list for `merchant-branches-v1` source
structure. In a file with a literal `MERCHANT_SHOW` registration call, the
diagnostic looks for paired `RepairAllItems` or local `:Sell` calls that
start adjacent `if` and `elseif` arms in one function. It records the guard
and call lines and distinguishes no argument from literal `true`. Follow
the cited blob at that revision to review both arms. The registration
may be unrelated. The same name need not reach the same runtime target.
The parser checks the two guards but does not trace conditions outside
their function. This evidence cannot establish reachability, settings,
activation or client outcomes. An empty list leaves those questions open.

The collector reads up to 50 eligible releases and eight selected, explicit
Lua paths per manifest. It includes configuration and merchant filenames,
skipping libraries, tests, tools and translations. Each file is limited to
256 KiB. A missing file, invalid syntax, ambiguous match or unsupported
configuration leaves the affected result unknown. Collection never runs
add-on code. Run again on each new release. The command does not reuse prior
reports and refuses to overwrite an existing file.
