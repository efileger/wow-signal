import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import pilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import published from "../../../../evidence/grounded/published.json";
import { groupGroundedCriteria, loadGroundedCatalog } from "./grounded-catalog";

const betterBags = "github:716469792";
const craftLadder = "github:1416961253";
const skillUp = "github:1379474234";
const polestar = "github:1417882268";

describe("release-specific catalog evidence", () => {
  it("renders the active published pins independently of historical replay", () => {
    const snapshot = JSON.parse(
      readFileSync(
        new URL(
          `../../../../evidence/grounded/${published.snapshot}`,
          import.meta.url,
        ),
        "utf8",
      ),
    ) as typeof pilot;
    const results = loadGroundedCatalog(new Map());
    expect([...results.keys()].sort()).toEqual(
      snapshot.entries.map(({ addonId }) => addonId).sort(),
    );
    for (const entry of snapshot.entries) {
      expect(results.get(entry.addonId)).toMatchObject({
        revision: entry.revision,
        releaseTag: entry.release.tag,
        relation: "current-release-unknown",
        score: null,
      });
    }
  });
  it("joins the real pinned assessment by stable numeric repository ID", () => {
    const results = loadGroundedCatalog(new Map(), pilot);
    expect([...results.keys()].sort()).toEqual(
      [betterBags, craftLadder, skillUp, polestar].sort(),
    );
    expect(results.get("saintmodx/craft-ladder")).toBeUndefined();
    expect(results.get(craftLadder)).toMatchObject({
      releaseTag: "v1.12.2",
      tier: "assessed",
      relation: "current-release-unknown",
      score: null,
    });
    expect(results.get(skillUp)?.engineering.verification.status).toBe("mixed");
    expect(results.get("github:0")).toBeUndefined();
  });

  it("uses the declared manifest stem for a generic name, independent of ZIP names", () => {
    const snapshot = structuredClone(pilot);
    const entry = snapshot.entries.find(
      (item) => item.addonId === craftLadder,
    )!;
    const view = () =>
      loadGroundedCatalog(new Map(), snapshot).get(craftLadder)!;
    expect(view().name).toBe("Craft Ladder");
    entry.name = "Addon";
    entry.release.assetNames = ["desktop-Windows.zip", "app-macOS.zip"];
    expect(view()).toMatchObject({
      addonId: craftLadder,
      name: "CraftLadder",
      revision: entry.revision,
      repository: entry.repository,
    });
    expect(entry.name).toBe("Addon");

    entry.manifest.revision = "b".repeat(40);
    entry.manifest.source.url = entry.manifest.source.url.replace(
      entry.revision,
      entry.manifest.revision,
    );
    expect(view().name).toBe("Addon");
  });

  it("lists every task criterion without repeating the same source line", () => {
    const criteria = loadGroundedCatalog(new Map(), pilot).get(craftLadder)!
      .tasks[0].criteria;
    const groups = groupGroundedCriteria(criteria);
    expect(groups.flatMap(({ labels }) => labels).sort()).toEqual(
      criteria.map(({ label }) => label).sort(),
    );
    expect(groups).toHaveLength(3);
    expect(groups.find(({ evidence }) => evidence?.line === 3)?.labels).toEqual(
      [
        "Estimated leveling cost",
        "Auction price inputs",
        "Shopping and owned materials",
      ],
    );
  });

  it("only distinguishes matching and historical pins when a published revision is known", () => {
    const matching = loadGroundedCatalog(
      new Map([[betterBags, "a1116a1a583aaea382335be4a618217c2c9d0e65"]]),
      pilot,
    );
    expect(matching.get(betterBags)?.relation).toBe("snapshot-match");
    expect(matching.get(craftLadder)?.relation).toBe("current-release-unknown");

    const different = loadGroundedCatalog(
      new Map([[betterBags, "b".repeat(40)]]),
      pilot,
    );
    expect(different.get(betterBags)?.relation).toBe("different-revision");
    expect(different.get(betterBags)?.revision).toBe(
      "a1116a1a583aaea382335be4a618217c2c9d0e65",
    );
    expect(different.get(betterBags)?.score).toBeNull();
  });
});
