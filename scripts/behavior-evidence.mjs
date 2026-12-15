import assert from "node:assert/strict";
import packages from "../evidence/fixtures/wowlua/probe-packages.json" with { type: "json" };
import launch from "../evidence/snapshots/inventory-launch.json" with { type: "json" };

const text = (value) => typeof value === "string" && value.trim().length > 0;
const validTime = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
    value,
  ) &&
  Number.isFinite(Date.parse(value));
const validSource = (value) => {
  if (!text(value)) return false;
  const url = URL.parse(value);
  return url && url.protocol === "https:" && !url.username && !url.password;
};

const labels = {
  missing: "No independent test yet",
  stale: "Independent results are for a different revision",
  unsupported: "Independent test unavailable",
  conflicting: "Simulated results disagree",
  failed: "Simulated test found a failed scenario",
  passed: "Recorded simulated scenarios passed",
  partial: "Some simulated scenarios passed; others unavailable",
};

function summarize(runs) {
  const current = runs.filter((run) => !run.stale);
  if (!current.length) return runs.length ? "stale" : "missing";
  const byScenario = new Map();
  for (const run of current) {
    for (const { id, outcome } of run.scenarios) {
      // Unsupported scenarios are not failures and cannot contradict a result.
      // Retain all runs; report conflicting comparable outcomes instead of choosing a winner.
      const key = JSON.stringify([
        run.client.build ?? null,
        run.client.apiBuild ?? null,
        run.harness.name,
        run.harness.revision,
        run.harness.version ?? null,
        run.scenarioVersion,
        id,
      ]);
      if (!byScenario.has(key)) byScenario.set(key, new Set());
      byScenario.get(key).add(outcome);
    }
  }
  const groups = [...byScenario.values()];
  if (groups.some((group) => group.has("pass") && group.has("fail")))
    return "conflicting";
  if (groups.some((group) => group.has("fail"))) return "failed";
  if (!groups.some((group) => group.has("pass"))) return "unsupported";
  if (groups.some((group) => !group.has("pass"))) return "partial";
  return "passed";
}

// Older grounded reports retain only names. Require the same ZIP ID too
// whenever the daily collector has observed it.
function matchesGroundedZip(release, name, id) {
  return (
    Array.isArray(release?.assetNames) &&
    release.assetNames.includes(name) &&
    (release.zipAssets === undefined ||
      (Array.isArray(release.zipAssets?.value) &&
        release.zipAssets.value.some(
          (zip) => zip?.name === name && zip.id === id,
        )))
  );
}

// Legacy revision-only records have no package claim. For packaged runs
// compare the actual tested asset, ignoring changing counts and timestamps.
function matchesPackage(run, target) {
  if (
    run.release === undefined &&
    run.assetId === undefined &&
    run.archiveSha256 === undefined
  )
    return true;
  const { release, revision, pin } = target;
  if (!text(run.release) || run.release !== release?.tag) return false;
  if (
    revision &&
    (revision.kind !== "release-tag" || revision.ref !== run.release)
  )
    return false;
  const probe = Object.values(packages).find(
    (p) =>
      p.addonId === run.addonId &&
      p.revision === run.revision &&
      p.release === run.release,
  );
  if (
    probe &&
    ((run.archiveSha256 !== undefined &&
      probe.archiveSha256 !== run.archiveSha256) ||
      (run.assetId !== undefined && probe.assetId !== run.assetId))
  )
    return false;

  if (!revision)
    return !!probe && matchesGroundedZip(release, probe.archive, probe.assetId);

  // Original launch runs predate assetId. The matching snapshot pins a
  // single ZIP even after the probe manifest advances to a newer release.
  const original = launch.addons.find(
    (a) =>
      a.id === run.addonId &&
      a.revision.value.sha === run.revision &&
      a.release.value?.tag === run.release,
  )?.release.value;
  if (
    original &&
    (release.id !== original.id || release.publishedAt !== original.publishedAt)
  )
    return false;
  const zips = original?.assets.filter((a) => /\.zip$/i.test(a.name));
  const legacy = zips?.length === 1 ? zips[0] : null;
  const id = run.assetId ?? probe?.assetId ?? legacy?.id;
  const name = probe?.archive ?? legacy?.name;
  return (
    Number.isSafeInteger(id) &&
    id > 0 &&
    Array.isArray(release.assets) &&
    release.assets.some(
      (a) =>
        a.id === id &&
        (name ? a.name === name : /\.zip$/i.test(a.name)) &&
        (!pin ||
          (pin.release?.tag === run.release &&
            matchesGroundedZip(pin.release, a.name, a.id))),
    )
  );
}

// Evidence is supplemental to the existing scoring and real-client compatibility
// contract. This file accepts only the v1 simulated-run format.
export function summarizeBehaviorEvidence(
  catalog,
  documents,
  projects = [],
  pins = [],
) {
  const grounded = new Map(pins.map((pin) => [pin.addonId, pin]));
  const targets = new Map(
    catalog.assessments.map(({ addonId, revision, compatibility, score }) => [
      addonId,
      {
        // Unscored inventory projects can have a displayed grounded release.
        // Its identity must also agree with the inventory archive.
        pin: score === null ? grounded.get(addonId) : undefined,
        sha: revision.value.sha,
        revision: revision.value,
        release: compatibility?.release?.value,
      },
    ]),
  );
  const projectIds = new Set();
  for (const project of projects) {
    assert.ok(
      /^github:[1-9][0-9]*$/.test(project.id) &&
        /^[\w.-]+\/[\w.-]+$/.test(project.repository) &&
        project.repository
          .split("/")
          .every((part) => part !== "." && part !== "..") &&
        project.category === "action-bars" &&
        validTime(project.observedAt) &&
        text(project.release) &&
        /^[a-f0-9]{40}$/.test(project.revision) &&
        !projectIds.has(project.id),
      "Invalid or duplicate supplemental behavior project",
    );
    projectIds.add(project.id);
    // Compare the simulation to the displayed revision, keeping the original
    // supplemental observation for projects without a release assessment.
    if (!targets.has(project.id)) {
      const pin = grounded.get(project.id);
      targets.set(project.id, {
        sha: pin ? pin.revision : project.revision,
        release: pin ? pin.release : { tag: project.release },
      });
    }
  }
  const byAddon = new Map([...targets.keys()].map((id) => [id, []]));
  const sources = new Set();
  for (const { source, data } of documents) {
    assert.ok(
      /^evidence\/behavior\/[a-zA-Z0-9_-]+\.json$/.test(source) &&
        !sources.has(source),
      "Expected a unique behavior evidence source file",
    );
    sources.add(source);
    assert.ok(
      data?.schemaVersion === 1 &&
        data.evidenceKind === "simulated" &&
        data.scenarioVersion === 1 &&
        validTime(data.observedAt),
      `Invalid behavior evidence format or timestamp: ${source}`,
    );
    assert.ok(
      data.client?.name === catalog.client.name &&
        data.client.interface === catalog.client.interface &&
        (data.client.build == null || text(data.client.build)) &&
        (data.client.apiBuild == null || text(data.client.apiBuild)),
      `Behavior evidence targets a different client: ${source}`,
    );
    assert.ok(
      text(data.harness?.name) &&
        text(data.harness.revision) &&
        validSource(data.harness.sourceUrl) &&
        (data.harness.version == null || text(data.harness.version)),
      `Invalid harness provenance: ${source}`,
    );
    assert.ok(
      Array.isArray(data.results) && data.results.length > 0,
      `Missing behavior results: ${source}`,
    );
    const seen = new Set();
    for (const result of data.results) {
      assert.ok(
        targets.has(result.addonId) &&
          !seen.has(result.addonId) &&
          typeof result.revision === "string" &&
          /^[a-f0-9]{40}$/.test(result.revision),
        `Unknown or invalid add-on revision: ${source}`,
      );
      seen.add(result.addonId);
      assert.ok(
        Array.isArray(result.scenarios) &&
          result.scenarios.length > 0 &&
          Array.isArray(result.limitations) &&
          result.limitations.length > 0 &&
          result.limitations.every(text),
        `Missing behavior scenarios or limitations: ${source}`,
      );
      const scenarioIds = new Set();
      for (const scenario of result.scenarios) {
        assert.ok(
          text(scenario.id) &&
            /^[a-z0-9-]+$/.test(scenario.id) &&
            !scenarioIds.has(scenario.id) &&
            text(scenario.label) &&
            text(scenario.detail) &&
            ["pass", "fail", "unsupported"].includes(scenario.outcome),
          `Invalid or duplicate behavior scenario: ${source}`,
        );
        assert.ok(
          scenario.outcome === "unsupported" || text(data.client.build),
          `Executed results require the target build: ${source}`,
        );
        scenarioIds.add(scenario.id);
      }
      const target = targets.get(result.addonId);
      const sameRevision =
        result.revision === target.sha &&
        (!target.pin || result.revision === target.pin.revision);
      const packageUnconfirmed =
        sameRevision && !matchesPackage(result, target);
      byAddon.get(result.addonId).push({
        ...result,
        source,
        observedAt: data.observedAt,
        client: data.client,
        harness: data.harness,
        scenarioVersion: data.scenarioVersion,
        packageUnconfirmed,
        stale: !sameRevision || packageUnconfirmed,
      });
    }
  }
  return Object.fromEntries(
    [...byAddon.entries()].map(([id, runs]) => {
      runs.sort(
        (a, b) =>
          Date.parse(a.observedAt) - Date.parse(b.observedAt) ||
          a.source.localeCompare(b.source),
      );
      const status = summarize(runs);
      const label =
        status === "stale" && runs.some((r) => r.packageUnconfirmed)
          ? "Historical simulation · Current package unconfirmed"
          : labels[status];
      return [id, { status, label, runs }];
    }),
  );
}
