import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replayProfessionCohort } from "./profession-cohort.mjs";

const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const cohort = read("../evidence/professions/cohort-v1.json");
const grounded = read(`../${cohort.groundedInput}`);
const replay = (input = grounded) =>
  replayProfessionCohort(cohort, input).candidates;

describe("profession leveling cohort", () => {
  it("replays two distinct pinned candidates, not verified route quality or scores", () => {
    const result = replay();
    expect(result).toHaveLength(2);
    expect(replay()).toEqual(result);
    for (const candidate of result) {
      expect(candidate).toMatchObject({
        status: "candidate",
        compatibility: "declared",
        evidenceTier: "assessed",
        observedBehavior: "missing",
        score: null,
      });
      expect(candidate.topics).toHaveLength(5);
      expect(
        candidate.topics.every(({ status }) => status === "mentioned"),
      ).toBe(true);
    }
    expect(result[0].exceptions).toContain("non-passing check runs");
  });

  it("retains missing, stale and conflicting identity and claims separately", () => {
    const changed = JSON.parse(JSON.stringify(grounded));
    const skillUp = changed.entries.find(
      ({ addonId }) => addonId === cohort.candidates[0].addonId,
    );
    skillUp.documentation.status = "conflicting";
    expect(replay(changed)[0]).toMatchObject({
      status: "unconfirmed",
      evidenceTier: "discovered",
      observedBehavior: "missing",
      score: null,
    });
    expect(
      replay(changed)[0].topics.every(({ status }) => status === "conflicting"),
    ).toBe(true);
    skillUp.documentation = null;
    expect(
      replay(changed)[0].topics.every(({ status }) => status === "unknown"),
    ).toBe(true);
    skillUp.revision = "a".repeat(40);
    expect(replay(changed)[0]).toMatchObject({
      status: "stale",
      topics: [],
      score: null,
    });
    skillUp.revision = cohort.candidates[0].revision;
    skillUp.release.tag = "other";
    expect(replay(changed)[0].status).toBe("conflicting");
    changed.entries = changed.entries.filter((entry) => entry !== skillUp);
    expect(replay(changed)[0].status).toBe("missing");
  });

  it("rejects accidental duplicate candidates and mismatched coverage pins", () => {
    const changed = JSON.parse(JSON.stringify(cohort));
    changed.candidates.push(changed.candidates[0]);
    expect(() => replayProfessionCohort(changed, grounded)).toThrow(
      /Duplicate/,
    );
    changed.candidates.pop();
    changed.candidates[0].coverage.source += "wrong";
    expect(() => replayProfessionCohort(changed, grounded)).toThrow(
      /revision-pinned/,
    );
  });
});
