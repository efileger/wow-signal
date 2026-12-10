import { describe, expect, it } from "vitest";
import pilot from "../../../../evidence/discovery/github-topics-pilot.json";
import { loadDiscoveryCatalog } from "./discovery-catalog";

describe("supplemental behavior catalog", () => {
  it("joins later topic discovery to independent test evidence without duplicating or replacing provider facts", () => {
    const observed = pilot.projects[0];
    const project = {
      ...observed,
      id: "github:1454614865",
      project: "renamed/Tidy",
      aliases: ["former/Tidy"],
      categories: ["utility"],
      topics: ["wow-forever", "wow-addon", "utility"],
      client: "declared",
      availability: "seen",
    };
    const result = loadDiscoveryCatalog({
      ...pilot,
      projects: [...pilot.projects, project],
    });
    const entries = result.entries.filter(({ id }) => id === project.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      project: project.project,
      aliases: ["former/Tidy", "franlol/Tidy"],
      categories: ["utility", "action-bars"],
      topics: project.topics,
      client: "declared",
      availability: "seen",
      sources: project.sources,
      assessment: "Independent simulation · not ranked",
      inventoryComparison: false,
      behavior: { status: "stale" },
    });
  });
});
