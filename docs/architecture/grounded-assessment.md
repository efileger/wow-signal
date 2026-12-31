# Replay grounded catalog signals

The `grounded-facts-v3` assessment is an offline, deterministic method separate
from the manually calibrated v0.1/v0.2 inventory score. It identifies documented
player-task topics and shared engineering facts, not feature implementation,
default behavior, compatibility observed in the client, or an overall quality
rating. The published engine's 60/40 weights and observations are unchanged.

Replay the four released, revision-pinned samples:

```sh
mkdir -p .cache/assessment
node scripts/grounded-assessment.mjs evidence/grounded/pilot-2026-11-29.json \
  > .cache/assessment/grounded.json
node scripts/grounded-assessment.mjs evidence/grounded/pilot-2026-11-29.json \
  .cache/assessment/grounded.json
```

The second command reuses all four assessments. Hold on to the exact input
evidence and output for replay. External Git object IDs can be full lowercase
SHA-1 or SHA-256; commit and tree IDs must agree on width, and check IDs
must match their pinned revision’s width. Evidence paths use the entire ID.
The cache key includes stable identity,
revision, categories, method, client, evidence values and source URLs.
Re-observing unchanged values does not change the previous assessment time.
Changes to any of these inputs re-evaluate only affected entries. Corrupt
cached records are recomputed. A change to the method or criterion patterns
requires a new method version and collection of appropriate README excerpts.

## Interpret a release assessment

The daily collector records `documentation.methodVersion` with each README
sample, even for empty results. A mixed snapshot reports the newest version
present and replays each entry using its own version. Missing versions use
the original three v1 profiles.

V3 recognizes “search and sort your bags” as both item search and bag
organization. V2 already retained that line for organization. V3 also
excludes checklist entries starting with a version such as `[x] **v0.4.5**`.
These can describe removed features, even in quoted lists. The rule looks
for a number prefixed by `v` or `Version`, or a three-part number like
`1.2.3`. A bare decimal like `1.5` may be a price. Ordinary completed
checklist items and independent instructions remain eligible. The rule
cannot resolve contradictions in general prose.

At the next due check for an unchanged release, the daily collector
recollects v1 pins and v2 pins whose saved quotes match either change.
Other current pins keep their evidence and dates. The quote and sample
limits are unchanged.

| Category    | Player task                                | Evidence topics                                                                               |
| ----------- | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Inventory   | Find stored items and equipment            | Bag organization, search, categories, equipment                                               |
| Professions | Plan crafting and gathering                | Skill-up routes and costs, auction inputs, recipes, shopping, crafters, gathering and fishing |
| Quests      | Find and progress quests                   | Discovery, objectives, navigation, management and rewards                                     |
| Action bars | Arrange abilities and see when to use them | Layout, key bindings, spell sequences, timing and range cues                                  |
| Unit frames | Monitor players and targets                | Health, resources, casts, layout, healing, names and portraits                                |
| Navigation  | Locate destinations on the map             | Map pins, waypoints and layout                                                                |
| Economy     | Compare prices and plan sales              | Price evidence, auction searches, margins and selling                                         |
| Utility     | Simplify everyday controls and alerts      | Merchants, chat, shortcuts, loot and combat alerts                                            |

- `discovered`: no current task-specific document signal.
- `assessed`: at least one current revision-pinned task-topic signal, with
  separate manifest and provider check facts. The raw replay leaves `score` null.
- Independently tested results require [independent behavior evidence](behavior-evidence.md);
  third-party CI results and documentation do not establish that tier.

A TOC containing the Forever interface makes compatibility provisional. An
unrecognized or missing declaration remains unknown; it is not evidence of
incompatibility. Dependencies are those declared in the selected manifest,
not an exhaustive runtime dependency audit. Provider check results describe
only recorded completed jobs at the exact commit; a packaging success does
not establish passing tests or full CI coverage. The source sample preserves
skipped jobs, separate failures and total check count (at most 100 returned).
A positive and negative outcome for one named check is conflicting;
successes alongside other failed jobs are mixed. Pending, cancelled or
stale runs and truncated samples are incomplete, while skipped or neutral jobs establish no
passing evidence. Stale or conflicting sources and non-passing recorded
checks generate an exception.

A document signal is an attributed, bounded README line that mentions a
category-specific topic (even a stated limitation can mention a topic).
The v2 and v3 extractors skip Markdown headings, common placeholders and link
destinations. A missing match leaves the criterion unknown. The generated
summary describes matches. “Check before choosing” lists unmatched topics
only for tasks with at least one match. Cached assessments with the older
generic advice are replayed from saved inputs.

Each catalog and comparison disclosure links to the README at the assessed
commit and its GitHub API response. Line numbers refer to the source text.
The rendered README may display different formatting.

Some release READMEs list several add-ons in a table. When the selected
quote is a row with a CurseForge add-on link, a description and a GitHub
Issues link for another repository, the catalog summary and matching task
comparison name the topic and the linked repository. This check ignores
the pinned repository, current project and known aliases. The link alone
cannot establish which add-on offers the feature. Scores and citations stay
unchanged.

Catalog cards link required dependencies to the selected release manifest
and its observation date. Optional integrations stay in the evidence
disclosure. A name listed as both required and optional is an open question.
Missing, stale or conflicting manifests supply no dependency guidance.
A declaration cannot establish runtime behavior or defaults. New releases
need no written caution or profile.

For v2 and v3 README samples, catalog cards and task comparisons can quote
an explicit starting setting or opt-in requirement. The rule accepts narrow
sentence or named table formats that match one task. It skips ambiguous
statements and withholds competing declarations unless they are distinct
named rows. A bounded sample cannot rule out conflicting context elsewhere.
Check the linked revision for the full README. These statements carry no
independent test credit and have no effect on scores.

The profession task does not
assume that a cost-minimizing calculation is optimal with real prices, rank
prerequisites, inventory, or skill-up probabilities.

## Compare citation context offline

Save the GitHub JSON response from an active pin’s `documentation.source.url`
locally. Run `node scripts/citation-context.mjs github:<id> <response.json>`
using its numeric repository ID. The command checks the repository, revision,
file size and Git blob ID, then reproduces the saved v3 or reusable v2 excerpts.
A mismatch stops the trial. Missing, stale, conflicting and unsupported
documentation yields no comparisons.

For each matched criterion, `readme-context-v1` shows the original line and
the first saved match whose entire blank-line-delimited block fits in 320
UTF-16 units. The context gives the matching line, inclusive line range and
verbatim block. A null context means no complete block fit in the sample.
Lists and tables can exceed the limit even with useful rows. A short block
can still omit qualifications elsewhere or describe another add-on. This
diagnostic leaves catalog evidence and scores unchanged.

## Collect the same type of evidence

`collectGroundedEvidence(entries, get)` in
`scripts/collect-grounded-evidence.mjs` accepts an already resolved GitHub
repository, stable add-on ID, name, release SHA, selected manifest path and
category list for each entry. The caller must confirm public visibility
from repository metadata and explicitly supply `repositoryVisibility: "public"`
and its dated `repositorySource` API URL; other identities are rejected before
retrieval. Each fetched source must
match the exact API origin, repository, field endpoint and observed revision.
Optional supplied release metadata stays with the inputs. It uses the caller's GitHub request adapter
`get(path, optional)`, requiring a response of the form
`{ value, source: { url, observedAt } }`. It makes three serial observations
per entry: the manifest at its SHA, README at its SHA, and check-runs at its
SHA. The manifest retains interface and dependency headers; the README retains
up to 80 matching complete lines of at most 320 characters from its first
131,072 UTF-16 code units (dropping any partly sampled line); check-runs retains
their sampled names, head SHAs and outcomes.
A missing source yields unknown, while a request or malformed response error
rejects the collection rather than returning a partial result. This function
does not execute any add-on code.

The [pilot input](../../evidence/grounded/pilot-2026-11-29.json) contains real
released samples: BetterBags v0.9.5, Craft Ladder v1.12.2, SkillUp Forever
v1.15.6 and Polestar v0.4.3.1. Repository IDs, release tags and asset names,
resolved commit SHAs, exact source URLs and observation timestamps are
recorded in it. Collection used read-only GitHub REST requests via the
authenticated CLI: 12 identity/release-resolution requests and 12 additional
manifest/README/check requests; the latter took about 4.7 seconds on the
Codex Cloud checkout. Four additional repository metadata reads confirmed
public visibility. There are no model calls or paid API costs.

On the unchanged BetterBags revision, declaration and check-run evidence
agree with the v0.2 manual observation, and the README mentions both search
and category organization. The deterministic method does not determine
default-path simplicity, documentation quality, maintenance responsiveness,
or the resulting manual score of 60; it must not replace that assessment.
The Craft Ladder sample records one successful release job; the SkillUp
Forever sample records successful jobs and a failed visual-proof job.
Both document all five profession topics, which is useful for finding
candidates but does not prove equivalent functionality or optimal routes.

## Which assessments appear on the site

The bag comparison includes current inventory scores. The catalog and search
also include release assessments with at least one documented task criterion.
`scripts/public-assessments.mjs` joins releases by stable ID. A mismatched
inventory revision, newer observation of a different stable release tag or
subsequent unavailable attempt withholds that pin until a successful recheck.
Even at the same commit, a newer inventory check withholds a release pin if
it finds only a source branch, a different tag or a missing pinned ZIP.
A successful recheck of the same repository ID and tag takes precedence over
older package metadata. Use the time the source was observed. A later batch
completion or an attempt retained for a different tag cannot reconfirm the pin.
A current manual score qualifies independently. Only these cards link to
the bag comparison. Source dates, documented topics and limitations stay
visible. Simulations alone do not qualify a project.

Discovery and failed checks stay in the evidence snapshots for replay and
retry. A failed collection leaves the last complete deployment intact.

Run `npm run test:unit` to exercise the pinned samples, selective replay,
missing/stale/conflicting evidence, collection failure behavior and release
identity joins. The discovery artifact contract checks row identity, pinned
revision, relation and visible evidence. Further task-profile coverage, scoring calibration and representative-player validation remain part of
[issue #42](https://github.com/efileger/wow-signal/issues/42).

## Documented fit scores

At build time [catalog-scores.ts](../../apps/web/src/lib/catalog-scores.ts)
uses the extraction version of each eligible README. For example, a
`grounded-facts-v3` pin uses `documented-fit-v3`. The three versions can
coexist in one snapshot.
Each task receives 100 times the number of its criteria with a current,
attributed README mention divided by the full number of criteria for that
task, rounded to one decimal. Each criterion counts once. For example,
Craft Ladder v1.12.2 under v1 mentions five of five profession topics (100/100).
Line 3 alone covers cost, prices and materials (3/5 or 60/100).

A missing topic remains unknown. A mention can describe a limitation. A
task with no qualifying mentions receives no score, including when its
README is missing, stale or conflicting. Multiple tasks have separate scores.
Compare scores only within a task, method and version. They measure documented
coverage and cannot establish feature quality or in-game behavior.

A current manual bag estimate and range take precedence. If that estimate
expires, only a separately qualifying release can supply a documented fit
score. The catalog remains alphabetical. The reviewed bag comparison retains its manual
60/40 method. Each build derives scores from the active snapshots without
changing saved evidence. Run `npm run task -- verify` to replay and check
the method, score and basis on the static cards and in `/catalog/search.json`.

## Refresh released pins

From the repository root, check currently pinned entries with a read-only
`GITHUB_TOKEN`; optional stable IDs restrict the run to selected entries:

```sh
snapshot=$(node -p 'require("./evidence/grounded/published.json").snapshot')
node --use-env-proxy scripts/refresh-grounded.mjs "evidence/grounded/$snapshot"
```

Each selected entry uses up to three serialized GitHub requests: confirm public
repository identity by stable numeric ID (resolving renamed or transferred
repositories without following redirects), read the latest stable release,
and resolve its tag to a commit when a ZIP asset exists. A missing release
(404) or a stable release without a ZIP retains the prior historical pin
and reports a dated collection exception without blocking other entries. Asset names identify
provider metadata, not the binary contents or same-name reuploads. A changed release or repository path collects the three additional pinned
sources; unchanged entries preserve their evidence and
assessment dates. The previous snapshot is replayed locally to validate the
input and distinguish changed assessments from reuse. The latest stable release need not target Forever; inspect
the selected manifest and release assets before promotion. This is a
release-change check, not a fresh probe of check runs or missing fields at an
unchanged revision.

A complete changed run writes a new replayable snapshot in
`.cache/assessment/` and prints request, duration, changed/reused records and
exception metrics. A no-op writes nothing. On any failed or malformed request,
no candidate is written; the published pointer and all previous snapshots
remain untouched. Inspect the exact pins, declared interface, attribution
and assessment exceptions. Copy a reviewed candidate under a new
`evidence/grounded/refresh-<timestamp>.json` name, point
`evidence/grounded/published.json` at it, and follow the ordinary reviewed PR
and delivery workflow. The original pilot remains available for replay.
Discovery still does not establish the current release or independent client
behavior.

## Dedicated daily assessment

The **Grounded assessment** workflow runs daily at 09:47 UTC, or by manual
dispatch from `main`. It is separate from [Evidence refresh](refresh.md):
assessment failure cannot prevent ordinary inventory or discovery refresh.
Both workflows serialize publication and use the existing scoped publisher
identity, required verification, and production delivery; no new service or
credential is required.

The budget is up to 50 distinct repository identities per UTC day.
Set `dailyLimit` in `evidence/grounded/published.json` through a reviewed change
to adjust the budget (1–50). Set it to 10 to restore the previous budget.
Older pointers without a limit use 10.
Selection takes turns among new projects, changed releases observed
since the last check, and regular rechecks due after seven UTC
days (including unavailable attempts). The first turn rotates by UTC day.
Empty groups are skipped. Both recheck groups start with the oldest check.
New discoveries must declare Forever and match at least one of the eight
task profiles above. For retained projects missing from the latest bounded
search, the current public identity, project name, categories and Forever
topics must still agree. Projects with a known release go first.

The same queue includes unscored curated inventory projects with a Forever
declaration and a stable ZIP release, even without a discovery topic. Join
by repository ID and prefer the curated TOC when the pinned tree confirms
a regular file. A newly observed declaration at a different commit can
trigger an early recheck even if the tag is unchanged. Ordinary inventory
refresh continues to check for releases on projects without a ZIP. Grounded
evidence never restores an expired manual score.

For [supplemental projects](../../evidence/behavior-projects.json) outside
both cohorts, the reviewed ID and category also seed the queue. Each check
confirms the public repository name by ID. A listing requires a stable ZIP
release, a pinned TOC declaring Forever and a documented task match. A newer
observation of a different release or a failed availability check withholds
the listing until a successful check of the exact repository and tag.
Compare simulations with the assessed
revision, even when the separate manual release observation is older.

A candidate records each successfully checked
identity's latest dated attempt and outcome, including expected source
absence or ambiguity. Before publication, every new collected or unchanged
attempt must link to the exact repository ID and encoded release tag checked.
Replay checks this binding while the dedicated collector's manifest tree
proof remains. A manual pin change removes that proof and retains the
historical attempt with its original link. Previous snapshot bytes remain
available for replay.
A same-day rerun makes no requests after publication unless the limit
increases. One additional batch may use just the added slots. It skips all
identities already attempted that UTC day, including unavailable results.
The pointer records the published batch limit and whether this was a top-up.
Review `limit`, `alreadyAttempted`, new attempts, due projects deferred by
the cap (`deferred`), changed pins, reuse, exceptions, total `requests`
(including `retries`) and duration.
An attempt alone does not establish a usable assessment.

The dedicated batch has a budget of seven serial GitHub reads per selected
identity, up to 350 total. A read that hits its 15-second deadline or
returns HTTP 502, 503 or 504 can retry once after one second. The batch
allows at most two retries and only spends savings from completed identities.
After counting the retry, seven reads must remain for every unfinished
identity, including the current one. The first identity has no spare budget.
An immediate retry requires no `Retry-After` header and either an absent
`X-RateLimit-Remaining` header or a single positive integer without leading
zeros. Other network errors, authentication failures and malformed responses
abort the batch.

One project can be deferred if its latest-release read returns HTTP 503
after any permitted retry. Every failed read of that release must be a
503 with the same header restrictions as a retry. The collector stops
retrying for the rest of the batch. Another project must be collected
or confirmed unchanged after the failure. If only an earlier project
qualified, one unused read from the failed slot must confirm its exact
latest-release response again. A lone failure, a second failed project,
an inconclusive confirmation or any other unrecovered error aborts
publication and leaves the prior snapshot active.

Check the Actions warning and artifact metrics. `failed` counts failed
identities in this run, included in `attempted` and omitted from the
dated observations in `batch`. The UTC day's `partial`
flag and `failure` identify the affected project and reason even on a
same-day rerun. Its pin, pending checks and previous attempt stay intact.
Only the protected pointer records `lastBatchFailedId` to prevent repeating
that slot on a same-day top-up. The next UTC day it is eligible again
under the normal queue rules.

A README 404 leaves task evidence unknown. At the next due check, even
an unchanged release goes through the bounded collection again if its README
was unavailable. A successfully read README with no matching topics remains
reusable.

The daily queue records ZIP names in `release.assetNames` and their provider
identities in `release.zipAssets`. Its `source` dates the latest-release API
observation by repository ID. Its `value` contains one `{id, name}` pair per
ZIP, sorted by name. IDs must be distinct positive safe integers and names
must be unique. The ZIP observation cannot predate publication or the
release observation, or postdate the recorded assessment check. Invalid
metadata aborts the batch. Reordering assets and changing download counts
leave the stored evidence unchanged.

The next due check fills in missing identities on historical name-only
pins. Replacing a ZIP under the same name, tag and commit updates this
dated metadata without rereading reusable source or changing the fit score.
The [simulation check](behavior-evidence.md) can then flag a different
package. The collector never downloads or runs the archive.

A due check of an unchanged release normally takes three requests. For
pins collected by this queue with unfinished jobs, one more request reads
check runs at that commit. A newer complete sample must account for the
prior jobs by name, URL and SHA, preserve completed outcomes and resolve
pending jobs. Each job needs a distinct HTTPS URL and a recognized outcome.
Otherwise the original check evidence and its date remain.
The next due check retries. A check update alone preserves the earlier
manifest and README and does not affect documented fit.

The batch resolves public stable repository identity, current stable
release metadata and exact commit, and selects a pinned source manifest
only when it can do so unambiguously: preserve a prior reviewed regular
manifest path, otherwise select a single regular TOC or unique explicit
Forever/Camelot variant in a complete bounded tree. When there are multiple
TOCs and no such variant, every ZIP name must independently match exactly
one and the same top-level manifest (`Name.toc` or `Name/Name.toc`, allowing a
version suffix on the ZIP).

If several explicit variants exist, apply the same ZIP test to those
variants after removing their client suffix. All variants must be at the
root or in matching top-level folders. Each other module name must start
with the selected name plus an underscore. For example, `Name-1.zip` can
identify `Name_Camelot.toc` alongside `Name_Data/Name_Data_Camelot.toc`.
A matching `Name.toc` can accompany the variant in the same folder.
Another matching stem, folder or client variant leaves the choice
ambiguous. A filename cannot establish client support or package contents.

Above 10,000 tree entries only a previously reviewed exact regular path
can qualify. Truncated trees never qualify. A missing release or ambiguous
manifest is an assessment exception. The collector never installs or runs
packages and leaves the manual v0.2 score unchanged.

Check the hosted **Grounded assessment** run, candidate artifact, data-only
PR and resulting main Delivery run. The artifact contains the pointer,
immutable snapshot and run metrics. Recovery uses the existing protected
publication and rollback procedure. Retry a failed collection after
the reported provider reset. To exercise the full batch in a disposable
checkout with read-only repository access:

```sh
node --use-env-proxy scripts/assess-discovered-published.mjs
```

This command edits the active grounded pointer and writes a new snapshot on
success. Do not use it to alter a production working tree outside the reviewed
publication path. Monitor the [capacity trial](https://github.com/efileger/wow-signal/issues/83)
for provider headroom, exception rates, usable assessments and publication time.
