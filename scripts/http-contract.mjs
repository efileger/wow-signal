import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assessEvidence } from "./assess-evidence.mjs";

const [baseUrl, revision, mode] = process.argv.slice(2);
assert.ok(
  baseUrl && revision,
  "Usage: node scripts/http-contract.mjs URL SHA [--health]",
);
assert.ok(mode === undefined || mode === "--health", "Unknown check mode");

const options = { cache: "no-store", signal: AbortSignal.timeout(10_000) };
function endpoint(path) {
  const url = new URL(path, baseUrl);
  url.searchParams.set("revision", revision);
  return url;
}

const page = await fetch(endpoint("/"), options);
assert.equal(page.status, 200, "Catalog page status");
assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/);
const body = await page.text();
assert.match(body, /<h1\b[^>]*>WoW Signal<\/h1>/);
if (mode !== "--health") {
  const [snapshot, observations] = await Promise.all(
    ["snapshots", "observations"].map(async (kind) =>
      JSON.parse(
        await readFile(
          new URL(`../evidence/${kind}/inventory-launch.json`, import.meta.url),
          "utf8",
        ),
      ),
    ),
  );
  const expected = assessEvidence(snapshot, observations);
  assert.ok(
    expected.assessments.filter(
      ({ score, compatibility }) =>
        score !== null && compatibility.recommendation !== "ineligible",
    ).length >= 12,
    "At least 12 distinct rankable score estimates",
  );
  const rows = [
    ...body.matchAll(/<[^>]+\bdata-assessment-row(?:="[^"]*")?[^>]*>/g),
  ];
  const actual = rows.map(([row]) => ({
    addonId: row.match(/\bdata-addon-id="([^"]+)"/)?.[1],
    score: row.match(/\bdata-score="([^"]+)"/)?.[1],
    compatibility: row.match(/\bdata-compatibility="([^"]+)"/)?.[1],
  }));
  assert.deepEqual(
    actual,
    expected.assessments.map(({ addonId, score, compatibility }) => ({
      addonId,
      score: score === null ? undefined : String(score),
      compatibility: compatibility.status,
    })),
    "Rendered inventory rows match replayed engine results and order",
  );
  for (const [index, row] of rows.entries()) {
    const content = body.slice(
      row.index,
      rows[index + 1]?.index ?? body.length,
    );
    for (const pattern of [
      /<h3\b[^>]*>[^<]+<\/h3>/,
      /Estimated score/,
      /Possible score range/,
      /Evidence coverage/,
      /<details\b/,
      /<a\b[^>]*href="https?:\/\/[^"]+"[^>]*>\s*Revision evidence\s*<\/a>/,
    ])
      assert.match(
        content,
        pattern,
        `Assessment row ${index + 1} is missing visible content`,
      );
  }
  assert.ok(body.includes(expected.methodVersion), "Method version");
  assert.match(body, /href="https:\/\/github\.com\//, "Evidence source link");
}

const release = await fetch(endpoint("/release.json"), options);
assert.equal(release.status, 200, "Release metadata status");
assert.match(release.headers.get("content-type") ?? "", /^application\/json\b/);
assert.deepEqual(await release.json(), { revision });
console.log(
  `${mode ? "Health check" : "Catalog contract"} passed for ${revision}`,
);
