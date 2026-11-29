import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assessEvidence } from "./assess-evidence.mjs";
import {
  assertBehaviorContent,
  loadBehaviorContract,
} from "./behavior-contract.mjs";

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
    [
      "snapshots/inventory-launch.json",
      "observations/inventory-launch-v0.2.json",
    ].map(async (path) =>
      JSON.parse(
        await readFile(new URL(`../evidence/${path}`, import.meta.url), "utf8"),
      ),
    ),
  );
  const expected = assessEvidence(snapshot, observations);
  const behavior = await loadBehaviorContract(expected);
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
    assertBehaviorContent(
      content,
      behavior[expected.assessments[index].addonId],
    );
    const detailsStart = content.indexOf("<details");
    assert.ok(detailsStart > 0, "Assessment details are disclosed on demand");
    assert.match(content.slice(0, detailsStart), /View add-on project/);
    assert.match(content.slice(0, detailsStart), /Estimated score/);
    const status = expected.assessments[index].compatibility.status;
    const statusLabels = {
      verified: "In-game tested · worked",
      declared: "Marked for Forever · not tested in game",
      incompatible: "In-game issue · incompatible",
      unknown: "Forever support uncertain",
    };
    assert.ok(
      content.slice(0, detailsStart).includes(statusLabels[status]),
      "Player-facing compatibility label reflects evidence",
    );
    assert.ok(
      !content.slice(0, detailsStart).includes("Evidence coverage"),
      "Detailed evidence metrics are progressively disclosed",
    );
    assert.match(row[0], /data-style="(?:unified|native|organized|unknown)"/);
    for (const pattern of [
      /<h3\b[^>]*>[^<]+<\/h3>/,
      /Estimated score/,
      /<details\b[^>]*>[^]*Possible score range[^]*Evidence coverage/,
      /<a\b[^>]*href="https?:\/\/[^"]+"[^>]*>\s*Revision evidence\s*<\/a>/,
    ])
      assert.match(
        content,
        pattern,
        `Assessment row ${index + 1} is missing visible content`,
      );
  }
  assert.doesNotMatch(
    body,
    /id="compatibility"/,
    "No redundant client evidence filter",
  );
  assert.ok(body.includes(expected.methodVersion), "Method version");
  if (expected.methodVersion === "v0.2") {
    assert.match(
      body,
      /whether contributors can locate relevant setup and testing\s+guidance/,
      "Visible reader-centered documentation method",
    );
  }
  assert.match(
    body,
    /data-evidence-freshness\b[^>]*>\s*Source checks may be outdated from/,
    "Static freshness warning stays visible without JavaScript",
  );
  assert.ok(
    body.includes(`data-collected-at="${expected.evidenceCollectedAt}"`),
    "Displayed freshness uses the original collection timestamp",
  );
  assert.match(body, /href="https:\/\/github\.com\//, "Evidence source link");
}

const release = await fetch(endpoint("/release.json"), options);
assert.equal(release.status, 200, "Release metadata status");
assert.match(release.headers.get("content-type") ?? "", /^application\/json\b/);
assert.deepEqual(await release.json(), { revision });
console.log(
  `${mode ? "Health check" : "Catalog contract"} passed for ${revision}`,
);
