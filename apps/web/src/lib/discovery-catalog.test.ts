import { describe, expect, it } from "vitest";
import pilot from "../../../../evidence/discovery/github-topics-pilot.json";
import { publicGroundedIds } from "../../../../scripts/public-assessments.mjs";
import { assessGroundedEvidence } from "../../../../scripts/grounded-assessment.mjs";
import { loadDiscoveryCatalog } from "./discovery-catalog";
import groundedPilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import type { AssessmentAttempt, GroundedSnapshot } from "./grounded-catalog";

const craft = "github:1416961253";
const skill = "github:1379474234";
const polestar = "github:1417882268";
const adventure = "github:1383966873";
const recent = "2026-12-10T19:55:27.789Z";
function attempt(
  addonId: string,
  status: AssessmentAttempt["status"],
): AssessmentAttempt {
  return {
    addonId,
    status,
    attemptedAt: recent,
    reason: status === "unavailable" ? "No eligible release" : null,
    source: {
      url: `https://api.github.com/repositories/${addonId.slice(7)}${status === "unavailable" ? "/releases/latest" : "/commits/v1"}`,
      observedAt: recent,
    },
  };
}

describe("public assessments", () => {
  it("omits discoveries, simulation-only projects and their unique filters", () => {
    const result = loadDiscoveryCatalog(
      {
        ...pilot,
        projects: [
          { ...pilot.projects[0], id: adventure, categories: ["action-bars"] },
        ],
      },
      groundedPilot,
    );
    expect(result.entries.map(({ id }) => id)).not.toContain(adventure);
    expect(result.entries.map(({ id }) => id)).not.toContain(
      "github:1454614865",
    );
    expect(result.categories.map(([id]) => id)).not.toContain("action-bars");
    expect(
      result.entries.every(
        (entry) =>
          entry.inventoryComparison || entry.grounded?.tier === "assessed",
      ),
    ).toBe(true);
  });

  it("withdraws unavailable and incomplete assessments and restores a successful recheck", () => {
    const snapshot: GroundedSnapshot = {
      ...groundedPilot,
      entries: groundedPilot.entries.map((entry) =>
        entry.addonId === polestar
          ? { ...entry, documentation: { ...entry.documentation, value: [] } }
          : entry,
      ),
      assessmentAttempts: [
        attempt(craft, "unavailable"),
        attempt(skill, "unchanged"),
        attempt(polestar, "collected"),
        attempt(adventure, "unavailable"),
      ],
    };
    const entries = loadDiscoveryCatalog(pilot, snapshot).entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.size).toBe(entries.length);
    for (const id of [craft, polestar, adventure])
      expect(byId.has(id)).toBe(false);
    expect(byId.get(skill)).toMatchObject({
      assessment: "Documented fit · v1",
      scores: [
        { score: 100, matched: 5, total: 5, method: "documented-fit-v1" },
      ],
      assessmentAttempt: { status: "unchanged" },
      grounded: { tier: "assessed", score: null },
    });
    snapshot.assessmentAttempts = [attempt(craft, "unchanged")];
    expect(
      loadDiscoveryCatalog(pilot, snapshot).entries.find(
        (entry) => entry.id === craft,
      )?.grounded?.tier,
    ).toBe("assessed");
  });

  it("requires the exact inventory revision for unscored bags, even outside topic discovery", () => {
    const { addonId, revision } = groundedPilot.entries[0];
    const assessments = assessGroundedEvidence(groundedPilot).assessments;
    function included(sha: string) {
      const inventory = {
        assessments: [{ addonId, score: null, revision: { value: { sha } } }],
      };
      return publicGroundedIds(
        groundedPilot,
        { projects: [] },
        inventory,
        assessments,
      ).has(addonId);
    }
    expect(included(revision)).toBe(true);
    expect(included("b".repeat(40))).toBe(false);
  });

  it("withholds a superseded pin until a newer assessment check", () => {
    const discovery = {
      ...pilot,
      projects: pilot.projects.map((project) =>
        project.id === craft
          ? {
              ...project,
              latestRelease: {
                status: "observed" as const,
                id: 123,
                tag: "v2",
                publishedAt: "2026-12-02T00:00:00Z",
                permalink:
                  "https://github.com/saintmodx/craft-ladder/releases/tag/v2",
                source: {
                  url: "https://api.github.com/repositories/1416961253/releases/latest",
                  observedAt: "2026-12-03T00:00:00Z",
                },
              },
            }
          : project,
      ),
    };
    expect(
      loadDiscoveryCatalog(discovery, groundedPilot).entries.some(
        (entry) => entry.id === craft,
      ),
    ).toBe(false);
    const broken = structuredClone(groundedPilot);
    broken.entries.find(
      (entry) => entry.addonId === craft,
    )!.release.source.observedAt = "invalid";
    expect(() => loadDiscoveryCatalog(discovery, broken)).toThrow(
      "Invalid release observation",
    );
    const brokenDiscovery = structuredClone(discovery);
    const observed = brokenDiscovery.projects.find(
      (project) => "latestRelease" in project,
    );
    if (observed && "latestRelease" in observed)
      observed.latestRelease.source.observedAt = "invalid";
    expect(() => loadDiscoveryCatalog(brokenDiscovery, groundedPilot)).toThrow(
      "Invalid release observation",
    );
    const rechecked = {
      ...groundedPilot,
      assessmentAttempts: [attempt(craft, "unchanged")],
    };
    expect(
      loadDiscoveryCatalog(discovery, rechecked).entries.some(
        (entry) => entry.id === craft,
      ),
    ).toBe(true);
  });
});
