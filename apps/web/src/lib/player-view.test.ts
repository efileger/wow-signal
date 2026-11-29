import { describe, expect, it } from "vitest";
import snapshot from "../../../../evidence/snapshots/inventory-launch.json";
import observations from "../../../../evidence/observations/inventory-launch.json";
import { buildCatalog } from "./catalog";
import { compatibilityLabels, playerProfile } from "./player-view";

describe("player decision guides", () => {
  it("covers every launch add-on with a useful style and revision-pinned tradeoff", () => {
    const profiles = buildCatalog(snapshot, observations).assessments.map(
      playerProfile,
    );
    expect(profiles.every((profile) => profile?.fit && profile.tradeoff)).toBe(
      true,
    );
    expect(new Set(profiles.map((profile) => profile?.style))).toEqual(
      new Set(["native", "unified", "organized"]),
    );
    expect(
      profiles.find((profile) => profile?.fit.includes("reagent"))?.style,
    ).toBe("native");
    expect(
      profiles.some((profile) =>
        profile?.tradeoff.toLowerCase().includes("automatically sells"),
      ),
    ).toBe(true);
  });

  it("does not present an old feature or default as a current fact", () => {
    const addon = structuredClone(
      buildCatalog(snapshot, observations).assessments[0],
    );
    addon.revision.value.sha = "changed";
    expect(playerProfile(addon)).toBeNull();
    addon.revision.value.sha = buildCatalog(
      snapshot,
      observations,
    ).assessments[0].revision.value.sha;
    const defaultPath = addon.dimensions.find(
      (dimension) => dimension.id === "defaultPath",
    )!;
    defaultPath.status = "conflicting";
    expect(playerProfile(addon)).toBeNull();
  });

  it("distinguishes actual incompatibility, game testing and untested claims", () => {
    expect(compatibilityLabels.verified).toBe("In-game tested · worked");
    expect(compatibilityLabels.incompatible).toBe(
      "In-game issue · incompatible",
    );
    expect(compatibilityLabels.declared).toBe(
      "Marked for Forever · not tested in game",
    );
    expect(compatibilityLabels.unknown).toBe("Forever support uncertain");
  });
});
