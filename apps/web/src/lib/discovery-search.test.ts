import { describe, expect, it } from "vitest";
import {
  catalogPagePath,
  catalogPageSize,
  filterDiscovery,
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
