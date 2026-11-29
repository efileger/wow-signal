import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assessEvidence } from "./assess-evidence.mjs";
import { collectEvidence } from "./collect-evidence.mjs";
import { compareRefresh, prepareRefresh } from "./refresh-evidence.mjs";
import { evidenceIsStale, evidenceStaleAfter } from "./freshness.mjs";

const read = async (path) =>
  JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8"));
const publishedSnapshot = await read(
  "evidence/snapshots/inventory-launch.json",
);
const publishedObservations = await read(
  "evidence/observations/inventory-launch.json",
);
const refreshedAt = "2026-12-06T17:00:00Z";
const previous = {
  snapshot: publishedSnapshot,
  observations: publishedObservations,
  assessment: assessEvidence(publishedSnapshot, publishedObservations),
};
const directories = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});
async function outputDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "wow-refresh-"));
  directories.push(directory);
  return directory;
}
function refreshedSnapshot() {
  const snapshot = globalThis.structuredClone(publishedSnapshot);
  snapshot.collectedAt = refreshedAt;
  for (const addon of snapshot.addons) {
    for (const field of Object.values(addon)) {
      if (field?.source) field.source.observedAt = refreshedAt;
    }
  }
  return snapshot;
}

describe("reviewable refresh cycle", () => {
  it("preserves the complete input and replay, re-observing unchanged values", async () => {
    const directory = await outputDirectory();
    const snapshot = refreshedSnapshot();
    const filename = await prepareRefresh({
      directory,
      publishedSnapshot,
      publishedObservations,
      collect: async () => snapshot,
    });
    const result = JSON.parse(await readFile(filename, "utf8"));
    expect(result.snapshot).toEqual(snapshot);
    expect(result.observations).toEqual(publishedObservations);
    expect(result.assessment).toEqual(
      assessEvidence(snapshot, publishedObservations),
    );
    expect(result.changes).toEqual({
      previousCollectedAt: publishedSnapshot.collectedAt,
      previousMethodVersion: previous.assessment.methodVersion,
      providerValuesChanged: false,
      manualObservationInputChanged: false,
      methodChanged: false,
      changedRevisionAddonIds: [],
    });
    expect(result.assessment.evidenceCollectedAt).toBe(refreshedAt);
    expect(result.assessment.observationsAsOf).toBe(publishedObservations.asOf);
  });

  it("replays the first actual refresh without claiming a reviewed new revision", async () => {
    const snapshot = await read(
      "evidence/snapshots/2026-11-29-inventory-refresh.json",
    );
    const assessment = assessEvidence(snapshot, publishedObservations);
    expect(
      compareRefresh(previous, {
        snapshot,
        observations: publishedObservations,
        assessment,
      }),
    ).toMatchObject({
      providerValuesChanged: true,
      manualObservationInputChanged: false,
      methodChanged: false,
      changedRevisionAddonIds: ["github:905553"],
    });
    expect(assessment.evidenceCollectedAt).toBe("2026-11-29T16:59:20.816Z");
    expect(
      assessment.assessments.filter(({ score }) => score !== null),
    ).toHaveLength(11);
    expect(
      assessment.assessments.find(({ addonId }) => addonId === "github:905553")
        .score,
    ).toBeNull();
  });

  it("retains the previous complete checkpoint on real collector provider failure", async () => {
    const directory = await outputDirectory();
    const options = { directory, publishedSnapshot, publishedObservations };
    const filename = await prepareRefresh({
      ...options,
      collect: async () => refreshedSnapshot(),
    });
    const bytes = await readFile(filename, "utf8");
    await expect(
      prepareRefresh({
        ...options,
        collect: () =>
          collectEvidence({
            fetcher: async () => new globalThis.Response("", { status: 503 }),
          }),
      }),
    ).rejects.toThrow("503");
    expect(await readdir(directory)).toHaveLength(1);
    expect(await readFile(filename, "utf8")).toBe(bytes);
    expect(
      evidenceIsStale(refreshedAt, Date.parse("2026-12-21T00:00:00Z")),
    ).toBe(true);
  });

  it("marks mismatched revision observations stale instead of carrying forward ratings", async () => {
    const directory = await outputDirectory();
    const snapshot = refreshedSnapshot();
    snapshot.addons[0].revision.value.sha = "b".repeat(40);
    const filename = await prepareRefresh({
      directory,
      publishedSnapshot,
      publishedObservations,
      collect: async () => snapshot,
    });
    const result = JSON.parse(await readFile(filename, "utf8"));
    expect(result.changes).toMatchObject({
      providerValuesChanged: true,
      manualObservationInputChanged: false,
      methodChanged: false,
      changedRevisionAddonIds: [snapshot.addons[0].id],
    });
    const addon = result.assessment.assessments.find(
      ({ addonId }) => addonId === snapshot.addons[0].id,
    );
    expect(addon.score).toBeNull();
    expect(addon.dimensions.every(({ status }) => status === "stale")).toBe(
      true,
    );
  });

  it("rejects a partial cohort without publishing a checkpoint", async () => {
    const directory = await outputDirectory();
    const snapshot = refreshedSnapshot();
    // Remove a candidate and its judgments, so only the completeness guard catches it.
    const removed = snapshot.addons.pop();
    const observations = globalThis.structuredClone(publishedObservations);
    observations.addons = observations.addons.filter(
      ({ addonId }) => addonId !== removed.id,
    );
    await expect(
      prepareRefresh({
        directory,
        publishedSnapshot,
        publishedObservations,
        observations,
        collect: async () => snapshot,
      }),
    ).rejects.toThrow("entire published cohort");
    expect(await readdir(directory)).toEqual([]);
  });

  it("distinguishes the actual v0.1 and v0.2 methods on identical provider evidence", async () => {
    const observations = await read(
      "evidence/observations/inventory-launch-v0.2.json",
    );
    const next = {
      snapshot: publishedSnapshot,
      observations,
      assessment: assessEvidence(publishedSnapshot, observations),
    };
    expect(compareRefresh(previous, next)).toMatchObject({
      methodChanged: true,
      providerValuesChanged: false,
      manualObservationInputChanged: true,
      changedRevisionAddonIds: [],
    });
  });

  it("distinguishes a method revision from underlying provider and manual input change", () => {
    const snapshot = refreshedSnapshot();
    const observations = { ...publishedObservations, methodVersion: "v-next" };
    const next = {
      snapshot,
      observations,
      assessment: { ...previous.assessment, methodVersion: "v-next" },
    };
    expect(compareRefresh(previous, next)).toMatchObject({
      methodChanged: true,
      providerValuesChanged: false,
      manualObservationInputChanged: false,
    });
    const changed = globalThis.structuredClone(next);
    changed.observations.addons[0].criteria.documentation.rationale =
      "Reviewed rationale";
    expect(compareRefresh(previous, changed)).toMatchObject({
      methodChanged: true,
      providerValuesChanged: false,
      manualObservationInputChanged: true,
    });
  });
});

describe("source freshness", () => {
  it("becomes stale exactly fourteen days after collection", () => {
    const collectedAt = "2026-11-29T17:00:00Z";
    expect(evidenceStaleAfter(collectedAt)).toBe("2026-12-13T17:00:00.000Z");
    expect(
      evidenceIsStale(collectedAt, Date.parse("2026-12-13T16:59:59.999Z")),
    ).toBe(false);
    expect(
      evidenceIsStale(collectedAt, Date.parse("2026-12-13T17:00:00Z")),
    ).toBe(true);
  });
});
