import { describe, expect, it } from "vitest";
import { groupGroundedCriteria, loadGroundedCatalog } from "./grounded-catalog";

const betterBags = "github:716469792";
const craftLadder = "github:1416961253";
const skillUp = "github:1379474234";
const polestar = "github:1417882268";

describe("release-specific catalog evidence", () => {
  it("joins the real pinned assessment by stable numeric repository ID", () => {
    const results = loadGroundedCatalog(new Map());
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

  it("lists every task criterion without repeating the same source line", () => {
    const criteria = loadGroundedCatalog(new Map()).get(craftLadder)!.tasks[0]
      .criteria;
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
    );
    expect(matching.get(betterBags)?.relation).toBe("snapshot-match");
    expect(matching.get(craftLadder)?.relation).toBe("current-release-unknown");

    const different = loadGroundedCatalog(
      new Map([[betterBags, "b".repeat(40)]]),
    );
    expect(different.get(betterBags)?.relation).toBe("different-revision");
    expect(different.get(betterBags)?.revision).toBe(
      "a1116a1a583aaea382335be4a618217c2c9d0e65",
    );
    expect(different.get(betterBags)?.score).toBeNull();
  });
});
