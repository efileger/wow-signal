import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  assertAttemptSource,
  assertPinnedRelease,
  escapedText,
} from "./release-contract.mjs";
import { categoryLabels } from "./discover-addons.mjs";
import {
  catalogPagePath,
  catalogPageSize,
  notSeenNotice,
} from "../apps/web/src/lib/discovery-search.ts";
import {
  catalogScores,
  scoreText,
} from "../apps/web/src/lib/catalog-scores.ts";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { publicGroundedIds } from "./public-assessments.mjs";
import { assessEvidence } from "./assess-evidence.mjs";
import {
  loadBehaviorContract,
  assertBehaviorContent,
} from "./behavior-contract.mjs";
import behaviorProjects from "../evidence/behavior-projects.json" with { type: "json" };

const [base, revision] = process.argv.slice(2);
assert.ok(base, "Usage: node scripts/discovery-contract.mjs URL [SHA]");
const discoveryPointer = JSON.parse(
  await readFile(
    new URL("../evidence/discovery/published.json", import.meta.url),
    "utf8",
  ),
);
assert.match(discoveryPointer.snapshot, /^github-topics-[a-zA-Z0-9-]+\.json$/);
const snapshot = JSON.parse(
  await readFile(
    new URL(
      `../evidence/discovery/${discoveryPointer.snapshot}`,
      import.meta.url,
    ),
    "utf8",
  ),
);
// Release-specific facts must join only to the stable project identity, not
// confer a current revision, status, score or in-game result on discoveries.
const groundedPointer = JSON.parse(
  await readFile(
    new URL("../evidence/grounded/published.json", import.meta.url),
    "utf8",
  ),
);
assert.match(groundedPointer.snapshot, /^[a-zA-Z0-9-]+\.json$/);
const pinned = JSON.parse(
  await readFile(
    new URL(
      `../evidence/grounded/${groundedPointer.snapshot}`,
      import.meta.url,
    ),
    "utf8",
  ),
);
const published = JSON.parse(
  await readFile(
    new URL("../evidence/published.json", import.meta.url),
    "utf8",
  ),
);
const publishedInventory = JSON.parse(
  await readFile(
    new URL(`../evidence/${published.snapshot}`, import.meta.url),
    "utf8",
  ),
);
const inventoryRevisions = new Map(
  publishedInventory.addons.map((entry) => [
    entry.id,
    entry.revision.value.sha,
  ]),
);
const observations = JSON.parse(
  await readFile(
    new URL(`../evidence/${published.observations}`, import.meta.url),
    "utf8",
  ),
);
const manualAssessment = assessEvidence(publishedInventory, observations);
const releases = new Map(pinned.entries.map((entry) => [entry.addonId, entry]));
function documentationMethod(id) {
  return releases.get(id).documentation?.methodVersion ?? "grounded-facts-v1";
}
const groundedAssessments = new Map(
  assessGroundedEvidence(pinned).assessments.map((entry) => [
    entry.addonId,
    entry,
  ]),
);
const attempts = new Map(
  (pinned.assessmentAttempts ?? []).map((attempt) => [
    attempt.addonId,
    attempt,
  ]),
);
assert.equal(
  attempts.size,
  (pinned.assessmentAttempts ?? []).length,
  "Unique assessment attempt IDs",
);
const eligible = publicGroundedIds(
  pinned,
  snapshot,
  manualAssessment,
  groundedAssessments.values(),
);
const scored = new Set(
  manualAssessment.assessments
    .filter((a) => a.score !== null)
    .map((a) => a.addonId),
);
const expectedIds = [...new Set([...scored, ...eligible])].sort();
async function get(path) {
  const url = new URL(path, base);
  if (revision) url.searchParams.set("revision", revision);
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200, path);
  return response;
}
const index = await (await get("/catalog/search.json")).json();
assert.deepEqual(
  index.map(({ id }) => id).toSorted(),
  expectedIds,
  "Search index contains the complete catalog exactly once",
);
const pageCount = Math.max(1, Math.ceil(expectedIds.length / catalogPageSize));
const pages = [];
for (let page = 1; page <= pageCount; page++) {
  const path = catalogPagePath(page);
  const content = await (await get(path)).text();
  const cards = [
    ...content.matchAll(/<li\b[^>]*\bdata-discovery-row\b[^>]*>/g),
  ];
  assert.equal(
    cards.length,
    Math.min(
      catalogPageSize,
      expectedIds.length - (page - 1) * catalogPageSize,
    ),
  );
  assert.deepEqual(
    cards.map(([row]) => row.match(/\bdata-id="([^"]+)"/)?.[1]),
    index
      .slice((page - 1) * catalogPageSize, page * catalogPageSize)
      .map(({ id }) => id),
  );
  for (const [position, [row]] of cards.entries()) {
    const item = index[(page - 1) * catalogPageSize + position];
    assert.equal(item.href, `${path}#${encodeURIComponent(item.id)}`);
    assert.ok(row.includes(` id="${item.id}"`), "Search target exists");
    assert.deepEqual(
      item.categories,
      row
        .match(/data-categories="([^"]*)"/)?.[1]
        .split(" ")
        .filter(Boolean),
    );
    assert.ok(
      item.terms.includes(item.name.toLowerCase()),
      "Display name is searchable",
    );
  }
  if (page < pageCount)
    assert.ok(
      content.includes(`href="${catalogPagePath(page + 1)}"`),
      "Next page link",
    );
  if (page > 1)
    assert.ok(
      content.includes(`href="${catalogPagePath(page - 1)}"`),
      "Previous page link",
    );
  pages.push(content);
}
const html = pages.join("\n");
const rows = [...html.matchAll(/<li\b[^>]*\bdata-discovery-row\b[^>]*>/g)];
const ids = rows.map(([row]) => row.match(/\bdata-id="([^"]+)"/)?.[1]);
assert.deepEqual(
  ids.toSorted(),
  expectedIds,
  "Catalog contains exactly the scored and release-assessed projects",
);
const sprite = await fetch(new URL("/addon-art.svg", base), {
  signal: AbortSignal.timeout(10_000),
});
assert.equal(sprite.status, 200);
assert.match(sprite.headers.get("content-type") ?? "", /^image\/svg\+xml\b/);
const artwork = await sprite.text();
for (const [position, row] of rows.entries()) {
  const content = html.slice(
    row.index,
    rows[position + 1]?.index ?? html.length,
  );
  const categories =
    row[0].match(/data-categories="([^"]*)"/)?.[1].split(" ") ?? [];
  const category =
    categories.find((id) => Object.hasOwn(categoryLabels, id)) ?? "unmapped";
  const categoryArt = artwork.includes(`id="${category}"`)
    ? category
    : "unmapped";
  const variant = content.match(/data-art-variant="([^"]+)"/)?.[1];
  assert.ok(
    variant === categoryArt ||
      (inventoryRevisions.has(ids[position]) &&
        categories.includes("inventory") &&
        ["native", "unified", "organized"].includes(variant)),
    "Every card depicts its normalized category or assessed bag style",
  );
  assert.ok(content.includes(`href="/addon-art.svg#${variant}"`));
  assert.ok(
    artwork.includes(`id="${variant}"`),
    "Referenced illustration exists",
  );
  assert.ok(content.includes("Illustration · not a screenshot"));
  const searchEntry = index[position];
  assert.ok(
    content.includes(searchEntry.assessment),
    "Search result preserves evidence tier",
  );
  assert.ok(
    content.includes(searchEntry.support),
    "Search result preserves support limitations",
  );
  assert.equal(
    searchEntry.notice,
    content.includes(notSeenNotice) ? notSeenNotice : undefined,
    "Search result preserves not-seen warning",
  );
}
const searchById = new Map(index.map((entry) => [entry.id, entry]));
for (const project of snapshot.projects) {
  const item = searchById.get(project.id);
  if (!item) continue;
  assert.equal(
    item.notice,
    project.availability === "not-seen" ? notSeenNotice : undefined,
  );
  const terms = item.terms;
  for (const alias of [project.project, ...project.aliases])
    assert.ok(
      terms.includes(alias.toLowerCase()),
      "Repository and aliases are searchable",
    );
  assert.ok(ids.includes(project.id), `Missing project ${project.id}`);
  const index = ids.indexOf(project.id);
  const content = html.slice(
    rows[index].index,
    rows[index + 1]?.index ?? html.length,
  );
  for (const category of project.categories)
    assert.ok(
      rows[index][0]
        .match(/\bdata-categories="([^"]+)"/)?.[1]
        .split(" ")
        .includes(category),
      `Missing category ${category}`,
    );
  assert.ok(
    content.includes(`https://github.com/${project.project}`),
    "Project attribution present",
  );
  assert.ok(
    content.includes(
      `data-release-status="${project.latestRelease?.status ?? "unchecked"}"`,
    ),
    "Release observation status is explicit",
  );
  if (project.latestRelease) {
    assert.ok(
      content.includes(project.latestRelease.source.url),
      "Release source present",
    );
    assert.ok(
      content.includes("Package and client not verified."),
      "Release limitations visible",
    );
    if (project.latestRelease.status === "observed") {
      assert.ok(
        content.includes(`data-release-id="${project.latestRelease.id}"`),
        "Exact release identity present",
      );
      assert.ok(
        content.includes(project.latestRelease.permalink),
        "Release attribution present",
      );
    }
  }
}
const behavior = await loadBehaviorContract(manualAssessment, pinned.entries);
const simulated = expectedIds.filter((id) =>
  behavior[id]?.runs.some(
    (run) =>
      !run.stale &&
      run.scenarios.some(
        ({ outcome }) => outcome === "pass" || outcome === "fail",
      ),
  ),
);
const inGame = manualAssessment.assessments.filter(
  ({ addonId, compatibility }) =>
    searchById.has(addonId) &&
    compatibility.runtime.evidenceStatus === "current",
);
for (const page of pages) {
  const guide = page
    .match(/<summary\b[^>]*aria-label="Catalog guide".*?<\/details>/s)?.[0]
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const coverage = guide?.match(
    /Full catalog · (\d+) add-ons? with documented fit scores · (\d+) with manual estimates Independently tested · (\d+) in simulation · (\d+) in game\. Counts cover the assessed versions, including failed checks\./,
  );
  assert.deepEqual(
    coverage?.slice(1).map(Number),
    [
      expectedIds.length - scored.size,
      scored.size,
      simulated.length,
      inGame.length,
    ],
    "Every guide counts public projects by score basis and independent test coverage",
  );
}
for (const project of behaviorProjects) {
  const index = ids.indexOf(project.id);
  if (index === -1) continue;
  const content = html.slice(
    rows[index].index,
    rows[index + 1]?.index ?? html.length,
  );
  const expected = behavior[project.id];
  assert.ok(expected.runs.length, "Supplemental project has recorded behavior");
  assert.ok(
    rows[index][0]
      .match(/data-categories="([^"]+)"/)?.[1]
      .split(" ")
      .includes(project.category),
    "Supplemental project category",
  );
  assert.ok(
    content.includes(
      `https://github.com/${project.repository}/releases/tag/${encodeURIComponent(project.release)}`,
    ),
    "Observed release attribution",
  );
  if (!scored.has(project.id)) {
    assertBehaviorContent(content, expected);
    assert.match(content, /Current release and compatibility may differ/);
  }
}
const attemptLabels = {
  collected: "Release evidence collected",
  unchanged: "Release evidence unchanged",
};
const displayDate = (value) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
const directLinks = [];
for (const [position, id] of ids.entries()) {
  const content = html.slice(
    rows[position].index,
    rows[position + 1]?.index ?? html.length,
  );
  const attempt = eligible.has(id) ? attempts.get(id) : undefined;
  const assessment = groundedAssessments.get(id);
  const attr = content.match(
    /<p\b[^>]*data-assessment-attempt-id="([^"]+)"[^>]*data-assessment-attempt-status="([^"]+)"[^>]*data-assessment-attempt-at="([^"]+)"[^>]*>(.*?)<\/p>/s,
  );
  if (attempt && attempt.status !== "unavailable") {
    assert.deepEqual(
      attr?.slice(1, 4),
      [id, attempt.status, attempt.attemptedAt],
      "Exact attempt identity, status and date",
    );
    const details = attr[4];
    assert.ok(
      details.includes(attemptLabels[attempt.status]),
      "Attempt status visible",
    );
    assert.ok(details.includes(`datetime="${attempt.attemptedAt}"`));
    assert.ok(
      details.includes(displayDate(attempt.attemptedAt)),
      "Attempt date visible",
    );
    assertAttemptSource(details, attempt.source.url);
    assert.ok(
      details.includes(displayDate(attempt.source.observedAt)),
      "Source observation date visible",
    );
    assert.ok(details.includes("Not an in-game validation."));
  } else assert.equal(attr, null, "No fabricated assessment attempt");
  const item = searchById.get(id);
  assert.equal(item.inventoryComparison ?? false, scored.has(id));
  assert.equal(
    content.includes(`href="/#${encodeURIComponent(id)}"`),
    scored.has(id),
    "Only current scores link to Compare bags",
  );
  assert.equal(
    item.assessment,
    scored.has(id)
      ? "Manual estimate"
      : documentationMethod(id).replace("grounded-facts-", "Documented fit · "),
  );
  assert.equal(
    item.scoreSource,
    scored.has(id)
      ? `Reviews as of ${displayDate(manualAssessment.observationsAsOf)}`
      : `Release ${releases.get(id).release.tag} · Assessed ${displayDate(assessment.assessedAt)}`,
    "Date the scored evidence independently of discovery and rechecks",
  );
  assertScoreSource(content, item);
  const expected = catalogScores(
    manualAssessment.assessments.find((entry) => entry.addonId === id),
    manualAssessment.methodVersion,
    eligible.has(id)
      ? { ...assessment, documentationMethod: documentationMethod(id) }
      : undefined,
  );
  assert.ok(expected.length, "Every public add-on has a task score");
  assert.deepEqual(
    item.scores,
    expected,
    "Search index preserves score and basis",
  );
  const visibleScores = [
    ...content.matchAll(
      /<span\b[^>]*data-score-method="([^"]+)"[^>]*>([^<]+)<\/span>(?:<a href="([^"]+)")?/g,
    ),
  ].map(([, method, label, href], position) => {
    if (href) directLinks.push([id, expected[position].task, method, href]);
    return [method, label];
  });
  assert.deepEqual(
    visibleScores,
    expected.map((score) => [score.method, escapedText(scoreText(score))]),
    "Catalog shows the replayed task scores",
  );
  if (!scored.has(id)) {
    assert.equal(assessment?.tier, "assessed");
    const topics = assessment.tasks.flatMap((task) =>
      task.criteria.filter((c) => c.evidence).map((c) => c.label),
    );
    assert.ok(topics.length);
    for (const label of topics) assert.ok(item.summary.includes(label));
  }
  if (item.summary)
    assert.ok(
      content.includes(escapedText(item.summary)),
      "Search summary matches card",
    );
}
assert.equal(
  [...html.matchAll(/data-assessment-attempt-id=/g)].length,
  [...attempts.values()].filter(
    (a) => eligible.has(a.addonId) && a.status !== "unavailable",
  ).length,
  "Each applicable successful check joins once",
);
function assertScoreSource(card, item) {
  assert.equal(
    card.match(/<p class="score-source"[^>]*>([^<]+)<\/p>/)?.[1],
    escapedText(item.scoreSource),
    "Visible score source matches the search result",
  );
}

function assertReadmeSources(content, release, tasks) {
  const disclosure = content.match(
    /<summary\b[^>]*>\s*(?:Release evidence and limits|Read the mentions).*?<\/details>/s,
  )?.[0];
  assert.ok(disclosure, "README evidence disclosure");
  const links = [
    ...disclosure.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g),
  ].filter(
    ([, url]) => url.endsWith("#readme") || url.includes("/readme?ref="),
  );
  assert.deepEqual(
    links.map(([, href, label]) => [href, label.trim()]),
    [
      [
        `https://github.com/${release.repository}/tree/${release.revision}#readme`,
        "Release README",
      ],
      [release.documentation.source.url, "GitHub API"],
    ],
    "One readable README and API source at the assessed revision",
  );
  for (const { criteria } of tasks)
    for (const { evidence } of criteria)
      if (evidence)
        assert.ok(
          disclosure.includes(
            `>${escapedText(evidence.quote)}</q> · README line ${evidence.line}<`,
          ),
          "Cited README text paired with its source line",
        );
}

function assertReportedDefaults(content, tasks, revision) {
  const excerpts = tasks.flatMap((task) => task.reportedDefaults);
  const quotes = [
    ...content.matchAll(
      /<q\b[^>]*data-default-line="(\d+)"[^>]*>([^<]+)<\/q>/g,
    ),
  ];
  assert.deepEqual(
    quotes.map((match) => match.slice(1)),
    excerpts.map(({ line, quote }) => [String(line), escapedText(quote)]),
    "Only attributable README settings for the selected tasks",
  );
  if (excerpts.length) {
    const defaults = content.match(
      /<summary\b[^>]*>\s*Defaults reported in the README.*?<\/details>/s,
    )?.[0];
    assert.ok(defaults?.includes(`/tree/${revision}#readme"`));
    assert.ok(content.includes(`datetime="${excerpts[0].source.observedAt}"`));
    assert.match(content, /No independent verification of these defaults/);
  }
}

function assertReleaseRequirements(content, requirements) {
  const required = requirements?.required ?? [];
  const listed = content.match(
    /<strong\b[^>]*>Listed as required<\/strong> · ([^<]+)/,
  );
  assert.equal(
    listed?.[1] ?? "",
    escapedText(required.join(", ")),
    "Only current required dependencies",
  );
  if (required.length || requirements?.conflicting.length)
    assert.ok(
      content.includes(`href="${requirements.manifestUrl}"`),
      "Manifest source for release guidance",
    );
}

for (const entry of pinned.entries) {
  if (!eligible.has(entry.addonId)) continue;
  const assessment = groundedAssessments.get(entry.addonId);
  const index = ids.indexOf(entry.addonId);
  assert.notEqual(index, -1, `Missing pinned project ${entry.addonId}`);
  const content = html.slice(
    rows[index].index,
    rows[index + 1]?.index ?? html.length,
  );
  const known = inventoryRevisions.get(entry.addonId);
  const relation =
    known === undefined
      ? "current-release-unknown"
      : known === entry.revision
        ? "snapshot-match"
        : "different-revision";
  assert.ok(content.includes(`data-grounded-revision="${entry.revision}"`));
  assert.ok(content.includes(`data-grounded-relation="${relation}"`));
  assertPinnedRelease(content, entry.release.tag);
  assert.match(content, /Release evidence and limits \(not a quality score\)/);
  assert.equal(assessment.tier, "assessed");
  const stem = entry.manifestPath.match(
    /(?:^|\/)([a-z0-9][\w.-]*)\.toc$/i,
  )?.[1];
  if (assessment.compatibility.status === "declared" && stem)
    assert.ok(
      searchById.get(entry.addonId).terms.includes(stem.toLowerCase()),
      `Pinned manifest name is searchable for ${entry.addonId}`,
    );
  assertReadmeSources(content, entry, assessment.tasks);
  assert.doesNotMatch(content, /<strong\b[^>]*>Watch for:/);
  assertReleaseRequirements(content, assessment.requirements);
  assertReportedDefaults(content, assessment.tasks, entry.revision);
  if (assessment.requirements?.required.length) {
    const path = entry.manifestPath
      .split("/")
      .map(encodeURIComponent)
      .join("/");
    assert.ok(
      content.includes(
        `href="https://github.com/${entry.repository}/blob/${entry.revision}/${path}"`,
      ),
      "Link the exact manifest",
    );
  }
  assert.equal(
    (
      content.match(
        /<strong\b[^>]*>Check before choosing<\/strong> · No clear README match for/g,
      ) ?? []
    ).length,
    assessment.tasks.filter(
      ({ criteria }) =>
        criteria.some((criterion) => criterion.evidence) &&
        criteria.some((criterion) => !criterion.evidence),
    ).length,
    "Show open questions only for partially documented tasks",
  );
  if (known === undefined) {
    assert.match(
      content,
      /current release has not been established by discovery/,
    );
    assert.ok(
      content.includes(
        behavior[entry.addonId]?.runs.length
          ? behavior[entry.addonId].label
          : "No independent test recorded",
      ),
      "Grounded facts do not confer independent test evidence",
    );
  }
}
assert.equal(
  [...html.matchAll(/data-grounded-revision=/g)].length,
  eligible.size,
  "No grounded facts attached to unassessed projects",
);
assert.doesNotMatch(
  html,
  /Discovered · not assessed|Assessment attempted · evidence unavailable|Inventory assessment incomplete or stale|Reviewed release · assessment incomplete|Assessment attempt unavailable/,
);
if (!ids.length) assert.match(html, /No assessed add-ons available yet/);
assert.match(html, /<label for="search"/);
assert.match(html, /<label for="category"/);
console.log(
  `Assessed catalog contract passed (${ids.length} distinct projects)`,
);

// Reconcile comparisons against every score in the validated search index,
// including multi-task projects and evidence links beyond page one.
assert.match(html, /<nav\b[^>]*>\s*<a\b[^>]*href="\/compare\/"/);
const hub = await (await get("/compare/")).text();
const comparisonRows = index.flatMap(({ id, href, scores }) =>
  scores
    .filter((score) => "matched" in score)
    .map((score) => ({ id, href, ...score })),
);
const peers = Map.groupBy(comparisonRows, (row) =>
  JSON.stringify([row.task, row.method]),
);
const links = [
  ...hub.matchAll(
    /<a\b[^>]*data-task="([^"]+)" data-method="([^"]+)" href="([^"]+)"[^>]*>([^<]*)</g,
  ),
];
assert.equal(links.length, peers.size);
assert.equal(
  /<main\b[\s\S]*href="\/"[\s\S]*<\/main>/.test(hub),
  scored.size > 0,
);
const expectedLinks = [];
for (const [, task, method, path, label] of links) {
  const key = JSON.stringify([task, method]);
  const rows = peers.get(key);
  assert.ok(rows, "Each task and method appears once");
  peers.delete(key);
  assert.ok(label.startsWith(method.replace("documented-fit-", "") + " · "));
  if (rows.length === 1) {
    assert.equal(path, rows[0].href);
    assert.match(label, /only · view evidence/);
    continue;
  }
  assert.match(path, /^\/compare\/[a-z0-9-]+\/$/);
  assert.ok(label.endsWith(`${rows.length} add-ons`));
  const count = Math.ceil(rows.length / catalogPageSize);
  const pagePath = (n) => (n === 1 ? path : `${path}page/${n}/`);
  for (let n = 1; n <= count; n++) {
    const url = pagePath(n);
    const page = await (await get(url)).text();
    const navs = [
      ...page.matchAll(
        /<nav aria-label="Comparison pages"[^>]*>(.*?)<\/nav>/gs,
      ),
    ];
    assert.equal(
      navs.length,
      count > 1 ? 2 : 0,
      "Page controls above and below long comparisons",
    );
    for (const [, nav] of navs) {
      assert.ok(nav.includes(`>Page ${n} of ${count}<`));
      assert.deepEqual(
        [...nav.matchAll(/<a rel="([^"]+)" href="([^"]+)"/g)].map((match) =>
          match.slice(1),
        ),
        [
          ...(n > 1 ? [["prev", pagePath(n - 1)]] : []),
          ...(n < count ? [["next", pagePath(n + 1)]] : []),
        ],
      );
    }
    const slice = rows.slice((n - 1) * catalogPageSize, n * catalogPageSize);
    assert.ok(page.includes(`>${rows.length} add-ons<`));
    assertTaskPage(page, url, task, method, slice);
  }
}

function assertTaskPage(page, path, task, method, rows) {
  assert.ok(page.includes(`data-method="${method}"`));
  assert.match(page, /Scores measure README coverage/);
  assert.ok(page.includes(`>${escapedText(task)}</h1>`));
  const cards = [
    ...page.matchAll(
      /<article\b[^>]*data-id="([^"]+)"[^>]*>(.*?)<\/article>/gs,
    ),
  ];
  assert.deepEqual(
    cards.map((card) => card[1]),
    rows.map((row) => row.id),
  );
  for (const [position, [, id, card]] of cards.entries()) {
    const score = rows[position];
    expectedLinks.push([id, task, method, `${path}#${encodeURIComponent(id)}`]);
    assert.ok(
      cards[position][0].includes(` id="${id}" tabindex="-1"`),
      "Focusable project target",
    );
    assert.match(card, /Scores only count README topics/);
    assert.ok(card.includes(`href="${score.href}"`));
    assert.ok(card.includes(`>${score.score}/100<`));
    assertScoreSource(card, searchById.get(id));
    const assessment = groundedAssessments.get(id);
    assertReleaseRequirements(card, assessment.requirements);
    const selected = assessment.tasks.find((item) => item.task === task);
    assertReportedDefaults(card, [selected], assessment.revision);
    const { criteria } = selected;
    const rendered = [
      ...card.matchAll(/<dt\b[^>]*>([^<]+)<\/dt><dd\b[^>]*>([^<]+)<\/dd>/g),
    ];
    assert.deepEqual(
      rendered.map((match) => match.slice(1)),
      criteria.map((c) => [
        escapedText(c.label),
        c.evidence ? "Mentioned" : "Unknown",
      ]),
    );
    assertReadmeSources(card, releases.get(id), [selected]);
  }
}
assert.deepEqual(
  directLinks.toSorted(),
  expectedLinks.toSorted(),
  "Only matching peer groups link directly from each catalog score",
);
console.log(`Task comparisons passed (${links.length} groups)`);
