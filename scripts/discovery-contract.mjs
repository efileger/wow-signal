import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { categoryLabels } from "./discover-addons.mjs";
import {
  catalogPagePath,
  catalogPageSize,
  notSeenNotice,
} from "../apps/web/src/lib/discovery-search.ts";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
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
const inventory = JSON.parse(
  await readFile(
    new URL("../evidence/snapshots/inventory-launch.json", import.meta.url),
    "utf8",
  ),
);
const expectedIds = [
  ...new Set(
    [...snapshot.projects, ...inventory.addons, ...behaviorProjects].map(
      (entry) => entry.id,
    ),
  ),
].sort();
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
const pageCount = Math.ceil(expectedIds.length / catalogPageSize);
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
  "Catalog contains both complete cohorts",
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
      (inventory.addons.some((entry) => entry.id === ids[position]) &&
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
const behavior = await loadBehaviorContract(
  assessEvidence(publishedInventory, observations),
);
for (const project of behaviorProjects) {
  const index = ids.indexOf(project.id);
  assert.notEqual(index, -1, "Supplemental project is included");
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
  if (!inventoryRevisions.has(project.id)) {
    assertBehaviorContent(content, expected);
    assert.match(content, /not ranked/);
    assert.match(content, /Current release and compatibility may differ/);
  }
}
const groundedAssessments = new Map(
  assessGroundedEvidence(pinned).assessments.map((entry) => [
    entry.addonId,
    entry,
  ]),
);
for (const entry of pinned.entries) {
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
  assert.ok(content.includes(entry.release.tag), "Pinned release tag visible");
  assert.match(content, /Release evidence and limits \(not a quality score\)/);
  if (assessment.tier === "assessed") assert.match(content, /README line \d+/);
  else assert.doesNotMatch(content, /README line \d+/);
  if (known === undefined) {
    if (assessment.tier === "assessed")
      assert.match(content, /Pinned release facts assessed · not ranked/);
    else
      assert.ok(
        content.includes(
          behavior[entry.addonId]?.runs.length
            ? "Independent simulation · not ranked"
            : "Discovered · not assessed",
        ),
        "Discoveries without assessed pinned facts preserve independent evidence tier",
      );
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
  pinned.entries.length,
  "No grounded facts attached to unassessed projects",
);
assert.match(html, /Discovered · not assessed/);
assert.match(
  html,
  /Assessed for simple bags and search|Inventory assessment incomplete or stale/,
);
assert.match(html, /No independent test recorded/);
assert.match(html, /not the whole add-on ecosystem or a ranking/);
assert.match(html, /<label for="search"/);
assert.match(html, /<label for="category"/);
console.log(
  `Discovery catalog contract passed (${ids.length} distinct projects)`,
);
