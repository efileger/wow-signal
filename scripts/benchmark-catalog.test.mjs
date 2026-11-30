import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  expandFixtures,
  changeRevisions,
  expandDiscoveryFixtures,
  discoveryScratchInputs,
  assertSyntheticDiscoveryRows,
} from "./benchmark-catalog.mjs";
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

it("expands discovery shapes into distinct synthetic projects with the real category mix", () => {
  const pilot = read("discovery/github-topics-pilot.json");
  const fixture = expandDiscoveryFixtures(pilot, 100);
  expect(fixture).toEqual(expandDiscoveryFixtures(pilot, 100));
  expect(new Set(fixture.projects.map(({ id }) => id)).size).toBe(100);
  expect(new Set(fixture.projects.map(({ project }) => project)).size).toBe(
    100,
  );
  expect(
    fixture.projects.every(
      ({ id, project, sources }) =>
        id.startsWith("synthetic:discovery:") &&
        project.startsWith("benchmark-synthetic/") &&
        sources.every(({ url }) => url.startsWith("https://example.invalid/")),
    ),
  ).toBe(true);
  expect(fixture.projects[0].categories).toEqual(pilot.projects[0].categories);
  expect(
    fixture.projects.filter(({ categories }) =>
      categories.includes("professions"),
    ).length,
  ).toBeGreaterThan(1);
});

it("pins scratch discovery inputs after pointer rotation and refuses a build missing synthetic rows", () => {
  const pilot = read("discovery/github-topics-pilot.json");
  const fixture = expandDiscoveryFixtures(pilot, 100);
  const targets = Object.fromEntries(discoveryScratchInputs(fixture));
  expect(targets["evidence/discovery/published.json"]).toEqual({
    snapshot: "github-topics-pilot.json",
    refreshDays: 1,
  });
  expect(targets["evidence/discovery/github-topics-pilot.json"]).toBe(fixture);
  const html = fixture.projects
    .map(
      ({ id }) =>
        `<li data-discovery-row data-id="${id}"><h2>Mock card</h2></li>`,
    )
    .join("");
  expect(
    assertSyntheticDiscoveryRows(
      html + '<li data-discovery-row data-id="github:123"></li>',
      fixture,
    ),
  ).toBe(100);
  expect(() =>
    assertSyntheticDiscoveryRows(
      '<li data-discovery-row data-id="github:123"></li>',
      fixture,
    ),
  ).toThrow(/every intended synthetic discovery identity/);
  expect(() => assertSyntheticDiscoveryRows(html + html, fixture)).toThrow(
    /exactly once/,
  );
});
