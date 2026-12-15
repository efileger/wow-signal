import { expect, it } from "vitest";
import discovery from "../../../../evidence/discovery/github-topics-pilot.json";
import pilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import { loadDiscoveryCatalog } from "./discovery-catalog";
import {
  comparisons,
  peerRoutes,
  peerLink,
  indexPeerRoutes,
  comparisonPages,
} from "./comparisons";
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

it("links to the scored version only while a peer remains", () => {
  const snapshot: GroundedSnapshot = structuredClone(pilot);
  const current = () => {
    const model = loadDiscoveryCatalog(discovery, snapshot);
    return indexPeerRoutes(peerRoutes(model), model.entries);
  };
  const model = loadDiscoveryCatalog(discovery, snapshot);
  const craft = model.entries.find(
    (entry) => entry.id === pilot.entries[1].addonId,
  )!;
  const routes = indexPeerRoutes(peerRoutes(model), model.entries);
  expect(peerLink(routes, craft, craft.scores[0])).toMatchObject({
    href: "/compare/professions-documented-fit-v1/#github%3A1416961253",
    label: "Compare with 1 other",
  });
  expect(
    peerLink(routes, craft, {
      ...craft.scores[0],
      method: "documented-fit-v2",
    }),
  ).toBeUndefined();
  expect(
    peerLink(routes, craft, {
      task: craft.scores[0].task,
      method: craft.scores[0].method,
      score: 50,
      range: [40, 60],
    }),
  ).toBeUndefined();
  snapshot.entries[2].documentation.methodVersion = "grounded-facts-v2";
  expect(peerLink(current(), craft, craft.scores[0])).toBeUndefined();
  snapshot.entries[2].documentation.value = [];
  expect(peerLink(current(), craft, craft.scores[0])).toBeUndefined();
});

it("uses the full group's order for static and filtered links around page boundaries", () => {
  const model = loadDiscoveryCatalog(discovery, pilot);
  const source = model.entries.find(
    (entry) => entry.id === pilot.entries[1].addonId,
  )!;
  const root = "/compare/professions-documented-fit-v1/";
  for (const [count, sizes] of [
    [0, []],
    [1, []],
    [40, [40]],
    [41, [40, 1]],
    [81, [40, 40, 1]],
  ] as const) {
    const entries = Array.from({ length: count }, (_, i) => ({
      ...source,
      id: "github:" + (i + 1),
    }));
    const catalog = { ...model, entries };
    const { groups } = comparisons(catalog);
    const pages = groups.flatMap(comparisonPages);
    expect(pages.map((page) => page.rows.length)).toEqual(sizes);
    const summaries = peerRoutes(catalog);
    const routes = indexPeerRoutes(summaries, entries);
    expect(routes.length).toBe(count > 1 ? 1 : 0);
    for (const [position, entry] of entries.entries()) {
      const page = 1 + Math.floor(position / 40);
      const path = page === 1 ? root : root + "page/" + page + "/";
      const link = peerLink(routes, entry, entry.scores[0]);
      expect(link?.href).toBe(
        count < 2 ? undefined : path + "#github%3A" + (position + 1),
      );
    }
    if (count > 1) {
      const [first] = entries;
      expect(indexPeerRoutes(summaries, entries.slice(1))).toEqual([]);
      const reversed = indexPeerRoutes(summaries, entries.toReversed());
      expect(peerLink(reversed, first, first.scores[0])?.href).toBe(
        (count <= 40 ? root : root + "page/" + pages.length + "/") +
          "#github%3A1",
      );
    }
  }
});

it("targets independent pages for two tasks of the same project", () => {
  const snapshot: GroundedSnapshot = structuredClone(pilot);
  const craft = snapshot.entries[1];
  craft.categories.push("quests");
  craft.documentation.value.push({
    line: 200,
    quote: "A waypoint arrow and quest tracker.",
  });
  const model = loadDiscoveryCatalog(discovery, snapshot);
  const item = model.entries.find((entry) => entry.id === craft.addonId)!;
  const copies = Array.from({ length: 40 }, (_, i) => ({
    ...item,
    id: "github:" + (i + 1),
    scores: item.scores.filter(
      (score) => score.task === "Find and progress quests",
    ),
  }));
  model.entries = [...copies, item, { ...item, id: "github:100" }];
  const routes = indexPeerRoutes(peerRoutes(model), model.entries);
  expect(
    item.scores.map((score) => peerLink(routes, item, score)?.href).sort(),
  ).toEqual([
    "/compare/professions-documented-fit-v1/#github%3A1416961253",
    "/compare/quests-documented-fit-v1/page/2/#github%3A1416961253",
  ]);
});
