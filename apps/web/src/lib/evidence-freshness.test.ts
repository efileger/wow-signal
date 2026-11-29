import { describe, expect, it } from "vitest";
import { freshnessText } from "./evidence-freshness";

describe("player-facing freshness", () => {
  const collectedAt = "2026-11-29T17:00:00Z";

  it("keeps a dated no-script warning in the artifact", () => {
    expect(freshnessText(collectedAt)).toBe(
      "Source checks may be outdated from Dec 13, 2026.",
    );
  });

  it("shows explicit stale status on a later visit without rebuilding", () => {
    expect(
      freshnessText(collectedAt, Date.parse("2026-12-20T00:00:00Z")),
    ).toContain("14 days old or more");
  });
});
