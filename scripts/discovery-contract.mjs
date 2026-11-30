import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { categoryLabels } from "./discover-addons.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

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
const url = new URL("/catalog/", base);
if (revision) url.searchParams.set("revision", revision);
const response = await fetch(url, {
  cache: "no-store",
  signal: AbortSignal.timeout(10_000),
});
assert.equal(response.status, 200);
const html = await response.text();
const rows = [...html.matchAll(/<li\b[^>]*\bdata-discovery-row\b[^>]*>/g)];
const ids = rows.map(([row]) => row.match(/\bdata-id="([^"]+)"/)?.[1]);
assert.equal(
  new Set(ids).size,
  ids.length,
  "Catalog identities are deduplicated",
);
assert.deepEqual(
  ids.toSorted(),
  [
    ...new Set(
      [...snapshot.projects, ...inventory.addons].map((entry) => entry.id),
    ),
  ].sort(),
  "Catalog contains both complete pilot and inventory cohorts",
);
const sprite = await fetch(new URL("/addon-art.svg", base), {
  signal: AbortSignal.timeout(10_000),
});
assert.equal(sprite.status, 200);
assert.match(sprite.headers.get("content-type") ?? "", /^image\/svg\+xml\b/);
const artwork = await sprite.text();
for (const [index, row] of rows.entries()) {
  const content = html.slice(row.index, rows[index + 1]?.index ?? html.length);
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
      (inventory.addons.some((entry) => entry.id === ids[index]) &&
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
}
for (const project of snapshot.projects) {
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
    else assert.match(content, /Discovered · not assessed/);
    assert.match(
      content,
      /current release has not been established by discovery/,
    );
    assert.match(content, /No independent test recorded/);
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
