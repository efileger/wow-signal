import { expect, it } from "vitest";
import pilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import { loadGroundedCatalog, type GroundedSnapshot } from "./grounded-catalog";
import { catalogScores, scoreText } from "./catalog-scores";

const craft = pilot.entries[1];
const replay = (snapshot: GroundedSnapshot) =>
  loadGroundedCatalog(new Map(), snapshot).get(craft.addonId)!;

it("counts distinct pinned README topics per task and updates on replay", () => {
  const pin = replay(pilot);
  const scores = catalogScores(undefined, "v0.2", pin);
  expect(scores).toEqual([
    {
      task: "Level a profession efficiently",
      method: "documented-fit-v1",
      score: 100,
      matched: 5,
      total: 5,
    },
  ]);
  const changed = structuredClone(pilot);
  const entry = changed.entries[1];
  // Craft Ladder line 3 mentions prices, cost and materials. Repetition adds no points.
  entry.documentation.value = [
    craft.documentation.value[0],
    craft.documentation.value[0],
  ];
  expect(catalogScores(undefined, "v0.2", replay(changed))).toEqual([
    { ...scores[0], score: 60, matched: 3 },
  ]);
  entry.categories.push("quests", "inventory");
  entry.documentation.value.push({
    line: 200,
    quote: "A waypoint arrow and quest tracker.",
  });
  const multi = catalogScores(undefined, "v0.2", replay(changed));
  expect(multi.map(scoreText)).toEqual([
    "60/100 · Level a profession efficiently · 3/5 README topics",
    "66.7/100 · Find and progress quests · 2/3 README topics",
  ]);
  expect(catalogScores(undefined, "v0.2", replay(pilot))).toEqual(scores);
});

it("withholds missing, stale or conflicting documentation and rejects a wrong source", () => {
  const changed = structuredClone(pilot);
  const entry = changed.entries[1];
  entry.documentation.value = [];
  expect(catalogScores(undefined, "v0.2", replay(changed))).toEqual([]);
  entry.documentation = structuredClone(craft.documentation);
  Object.assign(entry.documentation, { status: "conflicting" });
  expect(catalogScores(undefined, "v0.2", replay(changed))).toEqual([]);
  entry.documentation = structuredClone(craft.documentation);
  entry.revision = "f".repeat(40);
  expect(catalogScores(undefined, "v0.2", replay(changed))).toEqual([]);
  entry.documentation.source.url = pilot.entries[0].documentation.source.url;
  expect(() => replay(changed)).toThrow(/revision-pinned/);
});

it("keeps a current bag estimate and range, falling back to documented fit only after expiry", () => {
  const pin = loadGroundedCatalog(new Map(), pilot).get(
    pilot.entries[0].addonId,
  )!;
  const manual = { score: 60, range: [54, 64] as [number, number] };
  expect(catalogScores(manual, "v0.2", pin).map(scoreText)).toEqual([
    "60/100 · Simple bags and search · Possible range 54–64",
  ]);
  expect(catalogScores({ ...manual, score: null }, "v0.2", pin)[0].method).toBe(
    "documented-fit-v1",
  );
});

it("versions each score by its own README extraction in a mixed snapshot", () => {
  const mixed: GroundedSnapshot = structuredClone(pilot);
  mixed.entries[1].documentation.methodVersion = "grounded-facts-v2";
  mixed.entries[2].documentation.methodVersion = "grounded-facts-v3";
  const pins = loadGroundedCatalog(new Map(), mixed);
  expect(
    catalogScores(undefined, "v0.2", pins.get(pilot.entries[2].addonId))[0]
      .method,
  ).toBe("documented-fit-v3");
  expect(
    catalogScores(undefined, "v0.2", pins.get(craft.addonId))[0].method,
  ).toBe("documented-fit-v2");
  expect(
    catalogScores(undefined, "v0.2", pins.get(pilot.entries[0].addonId))[0]
      .method,
  ).toBe("documented-fit-v1");
});
