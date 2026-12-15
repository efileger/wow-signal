import { expect, it } from "vitest";
import discovery from "../../../../evidence/discovery/github-topics-pilot.json";
import pilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import { loadDiscoveryCatalog } from "./discovery-catalog";
import { comparisons } from "./comparisons";
import type { GroundedSnapshot } from "./grounded-catalog";

it("offers only scored tasks, separating versions and recalculating peers on withdrawal", () => {
  const snapshot: GroundedSnapshot = structuredClone(pilot);
  const craft = snapshot.entries[1];
  craft.categories.push("quests", "inventory");
  craft.documentation.value.push({
    line: 200,
    quote: "A waypoint arrow and quest tracker.",
  });
  const choices = () => {
    const model = loadDiscoveryCatalog(discovery, snapshot);
    // No current manual bag estimates.
    model.entries = model.entries.filter((entry) => !entry.inventoryComparison);
    return comparisons(model);
  };
  const { groups, manual } = choices();
  expect(manual).toEqual([]);
  const tasks = groups.filter((group) =>
    group.rows.some(({ entry }) => entry.id === craft.addonId),
  );
  expect(tasks.map(({ task, rows }) => [task, rows.length])).toEqual([
    ["Find and progress quests", 2],
    ["Level a profession efficiently", 2],
  ]);
  snapshot.entries[3].documentation.methodVersion = "grounded-facts-v2";
  expect(
    choices()
      .groups.filter((group) => group.task === "Find and progress quests")
      .map((group) => group.rows.length),
  ).toEqual([1, 1]);
  craft.documentation.value = [];
  expect(
    choices().groups.some((group) =>
      group.rows.some(({ entry }) => entry.id === craft.addonId),
    ),
  ).toBe(false);
  expect(
    comparisons({ ...loadDiscoveryCatalog(discovery, pilot), entries: [] }),
  ).toEqual({ groups: [], manual: [] });
});
