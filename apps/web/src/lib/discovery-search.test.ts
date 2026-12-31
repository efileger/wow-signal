import { describe, expect, it } from "vitest";
import {
  catalogPagePath,
  catalogPageSize,
  filterDiscovery,
  movedProject,
  resultRange,
  type SearchEntry,
} from "./discovery-search";

describe("bounded discovery search", () => {
  const entries: SearchEntry[] = Array.from({ length: 101 }, (_, position) => ({
    id: String(position),
    name: `Project ${position}`,
    terms: `project ${position} owner/alias-${position}`,
    categories: position % 2 === 0 ? ["inventory", "professions"] : ["quests"],
    categoryLabels: [],
    href: `${catalogPagePath(Math.floor(position / catalogPageSize) + 1)}#${position}`,
    assessment: "Documented fit · v1",
    scoreSource: "Release v1 · Assessed Nov 30, 2026",
    scores: [
      {
        task: "Find needed items in bags",
        method: "documented-fit-v1",
        score: 33.3,
        matched: 1,
        total: 3,
      },
    ],
    support: "Unknown",
  }));

  it("searches names and aliases across later pages without losing category scope", () => {
    expect(filterDiscovery(entries, " ALIAS-100 ", "professions")).toEqual([
      entries[100],
    ]);
    expect(entries[100].href).toBe("/catalog/page/3/#100");
    expect(filterDiscovery(entries, "alias-100", "quests")).toEqual([]);
    expect(filterDiscovery(entries, "", "all")).toEqual(entries);
    expect(filterDiscovery(entries, "", "professions")).toHaveLength(51);
  });

  it("matches typed apostrophes in display names without changing results", () => {
    const addon = { ...entries[0], terms: "bleakfiber’s bags" };
    expect(filterDiscovery([addon], "Bleakfiber's", "inventory")).toEqual([
      addon,
    ]);
  });

  it("finds a hyphenated package by dotted title, repository and aliases", () => {
    const addon = {
      ...entries[0],
      name: "thott-bot-chat",
      terms: "thott-bot-chat thott-bot/addon former-owner/addon",
      categories: ["economy"],
    };
    for (const query of [
      "thott-bot-chat",
      "Thott.Bot",
      "thott-bot/addon",
      "former-owner/addon",
    ]) {
      expect(filterDiscovery([addon], query, "economy")).toEqual([addon]);
    }
    expect(filterDiscovery([addon], "thott.bot", "inventory")).toEqual([]);
    expect(filterDiscovery([addon], "former.owner", "all")).toEqual([]);
  });

  it("bounds rendered results, including a partial final page and no results", () => {
    expect(resultRange(101, 1)).toEqual({ start: 0, end: 40, totalPages: 3 });
    expect(resultRange(101, 3)).toEqual({ start: 80, end: 101, totalPages: 3 });
    expect(resultRange(0, 1)).toEqual({ start: 0, end: 0, totalPages: 1 });
  });
});

describe("catalog bookmarks", () => {
  const index = Array.from({ length: catalogPageSize + 1 }, (_, position) => ({
    id: `github:${position + 1}`,
    href: `${catalogPagePath(position < catalogPageSize ? 1 : 2)}#github%3A${position + 1}`,
  }));
  const last = index.at(-1)!;

  it("finds the current page for plain and encoded project IDs", () => {
    expect(movedProject(index, `#${last.id}`, "/catalog/")).toEqual(last);
    expect(movedProject(index, "#github%3A1", "/catalog/page/2/")).toEqual(
      index[0],
    );
    expect(movedProject(index, "#github%3a1", "/catalog/page/2/")).toEqual(
      index[0],
    );
    expect(movedProject(index, "#github:1", "/catalog/")).toBeUndefined();
  });

  it("leaves ambiguous project IDs alone", () => {
    const duplicate = [...index, index[0]];
    expect(
      movedProject(duplicate, "#github:1", "/catalog/page/2/"),
    ).toBeUndefined();
  });

  it.each(["", "#results", "#github%ZZ1", "#github:1/2", "#github:999"])(
    "ignores a missing or unrelated project (%s)",
    (hash) => {
      expect(movedProject(index, hash, "/catalog/page/2/")).toBeUndefined();
    },
  );

  it.each([
    "//example.org/catalog/#github%3A1",
    "https://example.org/catalog/#github%3A1",
    "/catalog/page/3/#github%3A1",
    "/catalog/#github%3A2",
    "/catalog/?q=other#github%3A1",
    "/#github%3A1",
  ])("ignores a mismatched index link (%s)", (href) => {
    const stale = [{ ...index[0], href }, ...index.slice(1)];
    expect(
      movedProject(stale, "#github:1", "/catalog/page/2/"),
    ).toBeUndefined();
  });
});
