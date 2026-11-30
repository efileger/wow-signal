import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { expandFixtures, changeRevisions } from "./benchmark-catalog.mjs";
import { assessEvidence } from "./assess-evidence.mjs";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";

const read = (path) =>
  JSON.parse(
    readFileSync(new URL(`../evidence/${path}`, import.meta.url), "utf8"),
  );
const snapshot = read("snapshots/inventory-launch.json");
const observations = read("observations/inventory-launch-v0.2.json");
const behavior = read("behavior/inventory-wowlua.json");

it("expands a real fixture shape with distinct synthetic identities, not real catalog records", () => {
  const fixture = expandFixtures(snapshot, observations, behavior, 100);
  expect(fixture).toEqual(
    expandFixtures(snapshot, observations, behavior, 100),
  );
  expect(new Set(fixture.snapshot.addons.map(({ id }) => id)).size).toBe(100);
  expect(
    fixture.snapshot.addons.every(({ id }) => id.startsWith("synthetic:")),
  ).toBe(true);
  expect(
    fixture.snapshot.addons.every(({ repository }) =>
      repository.value.url.startsWith("https://example.invalid/"),
    ),
  ).toBe(true);
  const result = assessEvidence(fixture.snapshot, fixture.observations);
  expect(result.assessments).toHaveLength(100);
  expect(result.assessments.every(({ score }) => score !== null)).toBe(true);
  const results = summarizeBehaviorEvidence(result, [
    {
      source: "evidence/behavior/inventory-wowlua.json",
      data: fixture.behavior,
    },
  ]);
  expect(
    Object.values(results).filter(({ runs }) => runs.length > 0),
  ).toHaveLength(fixture.behavior.results.length);
});

it("makes exactly the deterministic subset of revised fixtures stale without modifying the old evidence", () => {
  const fixture = expandFixtures(snapshot, observations, behavior, 100);
  const revised = changeRevisions(fixture.snapshot, 3);
  const result = assessEvidence(revised, fixture.observations);
  expect(result.assessments.filter(({ score }) => score === null)).toHaveLength(
    3,
  );
  expect(fixture.snapshot.addons[0].revision.value.sha).not.toBe(
    revised.addons[0].revision.value.sha,
  );
  expect(fixture.snapshot.addons[3]).toEqual(revised.addons[3]);
});
