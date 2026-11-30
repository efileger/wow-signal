import { describe, expect, it } from "vitest";
import { assessEvidence } from "../../../../scripts/assess-evidence.mjs";
import snapshot from "../../../../evidence/snapshots/2026-11-25T21-31-27.043Z-3a21de7f-58fb-4098-b450-c63033edcc37.json";
import cohort from "../../../../evidence/snapshots/inventory-launch.json";
import observations from "../../../../evidence/observations/2026-11-25-inventory-calibration.json";
import {
  buildCatalog,
  loadCatalog,
  evidenceDate,
  formatNumber,
  sourceUrl,
} from "./catalog";

describe("comparison data", () => {
  it("publishes the current method while retaining historical replay", () => {
    const current = loadCatalog();
    expect(current.methodVersion).toBe("v0.2");
    expect(current.assessments.length).toBeGreaterThanOrEqual(12);
    expect(new Set(current.assessments.map(({ addonId }) => addonId))).toEqual(
      new Set(cohort.addons.map(({ id }) => id)),
    );
    expect(buildCatalog(snapshot, observations).methodVersion).toBe("v0.1");
  });

  it("retains engine assessments, eligibility, order and sources unchanged", () => {
    const expected = assessEvidence(snapshot, observations);
    const { assessments, ...metadata } = buildCatalog(snapshot, observations);
    expect(metadata).toEqual(
      Object.fromEntries(
        Object.entries(expected).filter(([key]) => key !== "assessments"),
      ),
    );
    expect(
      assessments.map(({ source, ...assessment }) => ({ source, assessment })),
    ).toEqual(
      expected.assessments.map((assessment: { addonId: string }) => ({
        assessment,
        source: snapshot.addons.find((entry) => entry.id === assessment.addonId)
          ?.repository.value.url,
      })),
    );
  });

  it("does not turn unassessed entries into zero scores", () => {
    const result = buildCatalog(snapshot, { ...observations, addons: [] });
    expect(result.assessments.every((addon) => addon.score === null)).toBe(
      true,
    );
    expect(
      result.assessments.every((addon) => addon.coverage.overall === 0),
    ).toBe(true);
  });

  it("rejects unsafe source URLs", () => {
    expect(() => sourceUrl("javascript:alert(1)")).toThrow();
    expect(() => sourceUrl("https://user:pass@example.com")).toThrow();
  });

  it("requires HTTPS project links without narrowing the evidence URL contract", () => {
    const evidence = structuredClone(snapshot);
    evidence.addons[0].repository.value.url = "http://example.com/addon";
    expect(() => buildCatalog(evidence, observations)).toThrow(
      "Add-on project source must be an HTTPS URL",
    );
    expect(sourceUrl("http://example.com/evidence")).toBe(
      "http://example.com/evidence",
    );
  });

  it("formats exact zero, fractional scores and dates consistently", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(66.66666)).toBe("66.7");
    expect(evidenceDate("2026-11-25T00:00:00Z")).toBe("Nov 25, 2026");
  });
});
