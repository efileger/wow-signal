import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  expandFixtures,
  changeRevisions,
  expandDiscoveryFixtures,
  discoveryScratchInputs,
  assertSyntheticDiscoveryRows,
  publishedCoverage,
  buildSucceeded,
} from "./benchmark-catalog.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { assessEvidence } from "./assess-evidence.mjs";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";

const read = (path) =>
  JSON.parse(
    readFileSync(new URL(`../evidence/${path}`, import.meta.url), "utf8"),
  );
const snapshot = read("snapshots/inventory-launch.json");
const observations = read("observations/inventory-launch-v0.2.json");
const behavior = read("behavior/inventory-wowlua.json");

it("returns a failed JSON sample when the CLI cannot create a scratch directory", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "catalog-benchmark-"));
  const cwd = directory.path;
  for (const path of ["scripts", "evidence"])
    cpSync(new URL(`../${path}`, import.meta.url), join(cwd, path), {
      recursive: true,
    });
  writeFileSync(join(cwd, ".cache"), "not a directory");
  const { status, stdout } = spawnSync(
    process.execPath,
    ["scripts/benchmark-catalog.mjs", "--published", "--browser"],
    { cwd, encoding: "utf8" },
  );
  expect(status).toBe(1);
  expect(JSON.parse(stdout).build.error).toContain(".cache");
});

it("requires successful requested measurements and the full browser journey", () => {
  const build = { seconds: 1, artifactBytes: 1000 };
  const browser = { detailOpened: true, horizontalOverflow: false };
  expect(buildSucceeded(build, false)).toBe(true);
  expect(buildSucceeded({ ...build, browser }, true)).toBe(true);
  expect(buildSucceeded(undefined, false)).toBe(false);
  expect(buildSucceeded({ ...build, error: "build failed" }, false)).toBe(
    false,
  );
  expect(buildSucceeded(build, true)).toBe(false);
  for (const result of [
    { ...browser, error: "browser failed" },
    { ...browser, skipped: "page too large" },
    { ...browser, failure: { stage: "open matching evidence card" } },
    { ...browser, horizontalOverflow: true },
    { ...browser, detailOpened: false },
    { detailOpened: true },
    { horizontalOverflow: false },
  ]) {
    expect(buildSucceeded({ ...build, browser: result }, true)).toBe(false);
  }
});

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

it("expands discovery shapes into distinct synthetic projects with assessable task categories", () => {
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
        /^github:[1-9]\d+$/.test(id) &&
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
  const pins = targets["evidence/grounded/pilot-2026-11-29.json"];
  const { assessments } = assessGroundedEvidence(pins);
  expect(
    assessments
      .filter(({ tier }) => tier === "assessed")
      .map(({ addonId }) => addonId),
  ).toEqual(fixture.projects.map(({ id }) => id));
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

it("checks only public IDs against both cards and index, while retaining input counts", () => {
  const fixture = {
    snapshot: { addons: [{ id: "github:1" }] },
    discovery: {
      projects: [
        { id: "github:1" },
        { id: "github:2", availability: "not-seen" },
      ],
    },
    supplemental: [{ id: "github:3" }],
    publicIds: new Set(["github:1"]),
  };
  const page = (id) =>
    globalThis.Buffer.from(`<li data-discovery-row data-id="${id}"></li>`);
  const pages = [page("github:1")];
  const index = [{ id: "github:1", assessment: "Assessed" }];
  expect(publishedCoverage(fixture, pages, index)).toEqual({
    catalogEntries: 1,
    discoveryProjects: 2,
    curatedInventoryEntries: 1,
    supplementalBehaviorProjects: 1,
    overlap: 1,
    notSeen: 1,
    evidenceTiers: { Assessed: 1 },
  });
  for (const id of ["github:1", "github:2", "github:3"]) {
    expect(() =>
      publishedCoverage(fixture, [...pages, page(id)], index),
    ).toThrow(/render every actual/);
    expect(() => publishedCoverage(fixture, pages, [...index, { id }])).toThrow(
      /index every actual/,
    );
  }
  expect(() => publishedCoverage(fixture, [], index)).toThrow(
    /render every actual/,
  );
  expect(() => publishedCoverage(fixture, pages, [])).toThrow(
    /index every actual/,
  );
});
