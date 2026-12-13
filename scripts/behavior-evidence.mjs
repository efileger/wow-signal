import assert from "node:assert/strict";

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

// Evidence is supplemental to the existing scoring and real-client compatibility
// contract. This file accepts only the v1 simulated-run format.
export function summarizeBehaviorEvidence(
  catalog,
  documents,
  projects = [],
  pins = [],
) {
  const revisions = new Map(
    catalog.assessments.map(({ addonId, revision }) => [
      addonId,
      revision.value.sha,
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
    if (!revisions.has(project.id)) {
      const pin = pins.find((entry) => entry.addonId === project.id);
      revisions.set(project.id, pin?.revision ?? project.revision);
    }
  }
  const byAddon = new Map([...revisions.keys()].map((id) => [id, []]));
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
        revisions.has(result.addonId) &&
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
      byAddon.get(result.addonId).push({
        ...result,
        source,
        observedAt: data.observedAt,
        client: data.client,
        harness: data.harness,
        scenarioVersion: data.scenarioVersion,
        stale: result.revision !== revisions.get(result.addonId),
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
      return [id, { status, label: labels[status], runs }];
    }),
  );
}
