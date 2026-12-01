import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

// The cohort is a benchmark input, not a new method for ranking the catalog.
export function replayProfessionCohort(cohort, grounded) {
  assert.ok(
    cohort.schemaVersion === 1 &&
      cohort.methodVersion === "profession-leveling-task-v1" &&
      cohort.clientInterface === grounded.clientInterface,
    "Unsupported profession cohort contract",
  );
  assert.deepEqual(cohort.professions, ["Tailoring", "Enchanting", "Cooking"]);
  const { assessments } = assessGroundedEvidence(grounded);
  const ids = new Set();
  const candidates = cohort.candidates.map((candidate) => {
    const { addonId, revision, repository, releaseTag, asset, coverage } =
      candidate;
    assert.ok(!ids.has(addonId), "Duplicate profession project");
    ids.add(addonId);
    assert.ok(
      /^github:\d+$/.test(addonId) &&
        /^[\w.-]+\/[\w.-]+$/.test(repository) &&
        /^[a-f0-9]{40}$/.test(revision) &&
        Number.isSafeInteger(asset.id) &&
        asset.id > 0 &&
        asset.name.endsWith(".zip") &&
        asset.source ===
          `https://api.github.com/repos/${repository}/releases/tags/${releaseTag}` &&
        /^[a-f0-9]{64}$/.test(asset.sha256),
      "Expected exact release and package pins",
    );
    assert.deepEqual(coverage.professions, cohort.professions);
    assert.ok(
      coverage.kind === "declared-data" &&
        coverage.source.startsWith(
          `https://api.github.com/repos/${repository}/`,
        ) &&
        coverage.source.endsWith(`?ref=${revision}`),
      "Expected revision-pinned profession declaration",
    );
    const entry = grounded.entries.find((entry) => entry.addonId === addonId);
    const assessment = assessments.find((entry) => entry.addonId === addonId);
    const tasks = assessment?.tasks.find(
      ({ category }) => category === "professions",
    );
    const pinned = entry?.revision === revision;
    const matches =
      pinned &&
      entry.repository === repository &&
      entry.release?.tag === releaseTag &&
      entry.release.assetNames.includes(asset.name);
    const signals = matches ? (tasks?.criteria ?? []) : [];
    const declared = matches && assessment.compatibility.status === "declared";
    return {
      addonId,
      revision,
      releaseTag,
      asset,
      name: entry?.name ?? repository,
      status: !entry
        ? "missing"
        : !pinned
          ? "stale"
          : !matches
            ? "conflicting"
            : declared && signals.some(({ status }) => status === "mentioned")
              ? "candidate"
              : "unconfirmed",
      evidenceTier: matches ? assessment.tier : "discovered",
      compatibility: matches ? assessment.compatibility.status : "unknown",
      topics: signals,
      exceptions: matches ? assessment.exceptions : [],
      observedBehavior: "missing",
      score: null,
    };
  });
  for (const other of cohort.otherCandidates) {
    if (!other.addonId) continue;
    assert.ok(!ids.has(other.addonId), "Duplicate profession project");
    ids.add(other.addonId);
  }
  return { methodVersion: cohort.methodVersion, candidates };
}

if (process.argv[1]?.endsWith("/profession-cohort.mjs")) {
  const cohort = JSON.parse(
    await readFile("evidence/professions/cohort-v1.json", "utf8"),
  );
  const grounded = JSON.parse(await readFile(cohort.groundedInput, "utf8"));
  console.log(
    JSON.stringify(replayProfessionCohort(cohort, grounded), null, 2),
  );
}
