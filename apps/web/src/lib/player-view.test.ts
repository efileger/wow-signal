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

  it("keeps the launch keyring observation without ruling out grey-item sales", () => {
    const reviewed = buildCatalog(snapshot, observations).assessments.find(
      (entry) => entry.addonId === "github:1351558104",
    )!;
    expect(playerProfile(reviewed)?.tradeoff).toBe(
      "Keyring is hidden initially.",
    );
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

  it.each(["retag", "reissue", "repackage", "rename", "withdraw", "publish"])(
    "withholds old guidance on a same-commit %s without changing scores",
    (change) => {
      const changed = structuredClone(snapshot);
      const packaged = changed.addons.find((a) => a.release.value)!;
      const branch = changed.addons.find((a) => !a.release.value)!;
      const addon = change === "publish" ? branch : packaged;
      const release = packaged.release.value!;
      switch (change) {
        case "retag":
          release.tag = addon.revision.value.ref = "new-tag";
          break;
        case "reissue":
          release.id++;
          break;
        case "repackage":
          release.assets[0].id++;
          break;
        case "rename":
          release.assets[0].name = "different.zip";
          break;
        case "withdraw":
          addon.release.value = null;
          addon.revision.value.kind = "default-branch";
          addon.revision.value.ref = "main";
          break;
        case "publish":
          addon.release.value = release;
          addon.revision.value.kind = "release-tag";
          addon.revision.value.ref = release.tag;
      }
      const result = buildCatalog(changed, observations).assessments;
      const scores = (rows: typeof result) =>
        rows.map((r) => [r.addonId, r.score]);
      expect(scores(result)).toEqual(
        scores(buildCatalog(snapshot, observations).assessments),
      );
      expect(
        playerProfile(result.find((r) => r.addonId === addon.id)!),
      ).toBeNull();
    },
  );

  it("retains guidance after a recheck, asset reorder or download change", () => {
    const changed = structuredClone(snapshot);
    const addon = changed.addons.find(
      (a) => (a.release.value?.assets.length ?? 0) > 1,
    )!;
    addon.release.source.observedAt = "2026-12-13T12:00:00Z";
    addon.release.value!.assets.reverse()[0].downloads++;
    const result = buildCatalog(changed, observations).assessments;
    expect(
      playerProfile(result.find((r) => r.addonId === addon.id)!),
    ).not.toBeNull();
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
