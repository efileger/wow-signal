import { describe, expect, it } from "vitest";
import pilot from "../../../../evidence/discovery/github-topics-pilot.json";
import { loadDiscoveryCatalog } from "./discovery-catalog";
import groundedPilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import type { AssessmentAttempt, GroundedSnapshot } from "./grounded-catalog";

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
      latestRelease: {
        status: "observed" as const,
        id: 123,
        tag: "v0.5.0",
        publishedAt: "2026-12-10T00:00:00Z",
        permalink: "https://github.com/renamed/Tidy/releases/tag/v0.5.0",
        source: {
          url: "https://api.github.com/repositories/1454614865/releases/latest",
          observedAt: "2026-12-10T00:00:00Z",
        },
      },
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
      latestRelease: project.latestRelease,
      assessment: "Independent simulation · not ranked",
      inventoryComparison: false,
      behavior: { status: "stale" },
    });
  });
});

describe("assessment attempt states", () => {
  const craft = "github:1416961253";
  const skill = "github:1379474234";
  const polestar = "github:1417882268";
  const adventure = "github:1383966873";
  const untouched = "github:1450236257";
  const better = "github:716469792";
  const tidy = "github:1454614865";
  const recent = "2026-12-10T19:55:27.789Z";
  const attempt = (
    addonId: string,
    status: AssessmentAttempt["status"],
    reason: string | null = null,
  ): AssessmentAttempt => ({
    addonId,
    status,
    attemptedAt: recent,
    reason,
    source: {
      url: `https://api.github.com/repositories/${addonId.slice(7)}${status === "unavailable" ? "/releases/latest" : "/commits/v1"}`,
      observedAt: recent,
    },
  });

  it("retains the legacy pin and unattempted labels without manufacturing attempt data", () => {
    const entries = loadDiscoveryCatalog(pilot, groundedPilot).entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get(craft)?.assessment).toBe(
      "Pinned release facts assessed · not ranked",
    );
    expect(byId.get(adventure)).toMatchObject({
      assessment: "Discovered · not assessed",
      assessmentAttempt: undefined,
      grounded: undefined,
    });
    expect(entries.every((entry) => !entry.assessmentAttempt)).toBe(true);
  });

  it("joins stable attempt identities, distinguishes incomplete and unavailable, preserves pins and stronger evidence", () => {
    const historical = groundedPilot.entries.find(
      ({ addonId }) => addonId === craft,
    )!;
    const unavailable = 'No eligible release <for this client> & "reviewed"';
    const snapshot: GroundedSnapshot = {
      ...groundedPilot,
      entries: groundedPilot.entries.map((entry) =>
        entry.addonId === polestar
          ? { ...entry, documentation: { ...entry.documentation, value: [] } }
          : entry,
      ),
      assessmentAttempts: [
        attempt(craft, "unavailable", unavailable),
        attempt(skill, "unchanged"),
        attempt(polestar, "collected"),
        attempt(adventure, "unavailable", unavailable),
        attempt(better, "unavailable", unavailable),
        attempt(tidy, "unavailable", unavailable),
      ],
    };
    const baseline = loadDiscoveryCatalog(pilot, groundedPilot).entries;
    const entries = loadDiscoveryCatalog(pilot, snapshot).entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
    expect(byId.get(craft)).toMatchObject({
      assessment:
        "Pinned release facts assessed · refresh unavailable · not ranked",
      assessmentAttempt: snapshot.assessmentAttempts![0],
      grounded: {
        revision: historical.revision,
        score: null,
        relation: "current-release-unknown",
      },
    });
    expect(byId.get(skill)).toMatchObject({
      assessment: "Pinned release facts assessed · not ranked",
      assessmentAttempt: { status: "unchanged" },
    });
    expect(byId.get(polestar)).toMatchObject({
      assessment: "Reviewed release · assessment incomplete",
      assessmentAttempt: { status: "collected" },
      grounded: { tier: "discovered", score: null },
    });
    expect(byId.get(adventure)).toMatchObject({
      assessment: "Assessment attempted · evidence unavailable",
      grounded: undefined,
      assessmentAttempt: { status: "unavailable", reason: unavailable },
    });
    expect(byId.get(untouched)?.assessment).toBe("Discovered · not assessed");
    for (const id of [better, tidy]) {
      expect(byId.get(id)?.assessment).toBe(
        baseline.find((entry) => entry.id === id)?.assessment,
      );
      expect(byId.get(id)?.test).toBe(
        baseline.find((entry) => entry.id === id)?.test,
      );
      expect(byId.get(id)?.assessmentAttempt?.status).toBe("unavailable");
    }
  });
});
