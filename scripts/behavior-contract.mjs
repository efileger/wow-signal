import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";
import projects from "../evidence/behavior-projects.json" with { type: "json" };

export async function loadBehaviorContract(catalog, pins = []) {
  const directory = new URL("../evidence/behavior/", import.meta.url);
  let files;
  try {
    files = await readdir(directory);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    files = [];
  }
  const documents = await Promise.all(
    files
      .filter((file) => file.endsWith(".json"))
      .map(async (file) => ({
        source: `evidence/behavior/${file}`,
        data: JSON.parse(await readFile(new URL(file, directory), "utf8")),
      })),
  );
  return summarizeBehaviorEvidence(catalog, documents, projects, pins);
}

export function assertBehaviorContent(content, expected) {
  const summary = content.match(
    /<p\b[^>]*\bdata-behavior-status="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/p>/,
  );
  assert.equal(summary?.[1], expected.status, "Simulated evidence status");
  assert.equal(
    summary?.[2],
    expected.label,
    "Visible independent evidence label",
  );
  const runs = [
    ...content.matchAll(
      /<[^>]*\bdata-behavior-run="([^"]+)"[^>]*\bdata-behavior-stale="([^"]+)"[^>]*>/g,
    ),
  ];
  assert.deepEqual(
    runs.map(([, source, stale]) => ({ source, stale })),
    expected.runs.map(({ source, stale }) => ({
      source,
      stale: stale ? "yes" : "no",
    })),
    "Rendered simulated evidence source and revision currency",
  );
  const scenarios = [
    ...content.matchAll(
      /<li\b[^>]*\bdata-behavior-scenario="([^"]+)"[^>]*\bdata-behavior-outcome="([^"]+)"[^>]*>\s*<strong\b[^>]*>\s*[^<]+: (Passed|Failed|Unavailable)\s*<\/strong>/g,
    ),
  ];
  const visible = {
    pass: "Passed",
    fail: "Failed",
    unsupported: "Unavailable",
  };
  assert.deepEqual(
    scenarios.map(([, id, outcome, label]) => ({ id, outcome, label })),
    expected.runs.flatMap(({ scenarios }) =>
      scenarios.map(({ id, outcome }) => ({
        id,
        outcome,
        label: visible[outcome],
      })),
    ),
    "Rendered simulated scenario results",
  );
}
