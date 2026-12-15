import { compareTrials, evaluateBags } from "./bag-assessment.mjs";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { collectGroundedEvidence } from "./collect-grounded-evidence.mjs";
import { expect, it } from "vitest";
import {
  calibrateBags,
  evaluateRelease,
  collectTrial,
} from "./bag-calibration.mjs";
import snapshot from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };

it("compares exact releases, disclosing both common and expanded denominators", () => {
  const result = calibrateBags();
  expect(result.rows).toHaveLength(12);
  expect(result.before).toMatchObject({
    paired: 3,
    match: 7,
    higher: 0,
    lower: 4,
    falsePositiveRate: null,
    unknownReviewed: 46,
  });
  expect(result.summary).toMatchObject({
    paired: 5,
    pairedCriteria: 16,
    match: 13,
    lower: 3,
    unknownReviewed: 41,
    positiveAgainstZero: 0,
    comparableZeroes: 1,
    falsePositiveRate: 0,
    criteria: {
      defaultPath: { match: 2, paired: 2, unknown: 10 },
      documentation: { match: 3, paired: 3, unknown: 9 },
    },
  });
  expect(result.summary.meanAbsoluteError).toBeCloseTo(7.222);
  expect(result.common.paired).toBe(3);
  expect(result.common.before).toBeCloseTo(8.148);
  expect(result.common.after).toBeCloseTo(8.148);
  expect(result.rows.filter((r) => r.exclusion)).toHaveLength(3);
  expect(result.summary.weightedCoverage).toBeGreaterThan(
    result.before.weightedCoverage,
  );
  expect(result.rows.every((row) => row.clientObservation === "unknown")).toBe(
    true,
  );
});

it("does not inherit an old supplemental judgment or restore an expired review", () => {
  const trial = calibrateBags();
  const without = evaluateRelease({ method: trial.method, snapshot });
  expect(
    without.every(
      (t) => t.ratings.defaultPath === null && t.ratings.documentation === null,
    ),
  ).toBe(true);
  const altered = globalThis.structuredClone(snapshot);
  altered.entries[0].release.tag = "another";
  expect(() =>
    calibrateBags({ method: trial.method, snapshot: altered }),
  ).toThrow(/reviewed release/);
  expect(() => evaluateRelease({ method: "unknown", snapshot })).toThrow(
    /method/,
  );
});

it("collects a new identity and rechecks merchant activation on the next pin", async () => {
  const repository = "example/Packs";
  const base = "/repositories/789";
  const observe = (path) => ({
    url: "https://api.github.com" + path,
    observedAt: "2026-12-15T12:00:00Z",
  });
  const release = async (tag, enabled) => {
    const revision = tag.repeat(40);
    const file = (path, text) => ({
      path,
      type: "file",
      size: text.length,
      encoding: "base64",
      content: Buffer.from(text).toString("base64"),
      sha: createHash("sha1")
        .update(`blob ${text.length}\0${text}`)
        .digest("hex"),
      html_url: `https://github.com/${repository}/blob/${revision}/${path}`,
    });
    const provider = {
      [base]: {
        id: 789,
        full_name: repository,
        private: false,
        visibility: "public",
      },
      [base + "/contents/Packs.toc?ref=" + revision]: file(
        "Packs.toc",
        "## Interface: 16001\nCore.lua",
      ),
      [base + "/contents/Core.lua?ref=" + revision]: file(
        "Core.lua",
        `
      local defaults = { autoRepair=${enabled} }
      for k,v in pairs(defaults) do if db[k]==nil then db[k]=v end end
      Watch("MERCHANT_SHOW",function() if db.autoRepair then RepairAllItems() end end)
    `,
      ),
      [base + "/readme?ref=" + revision]: file(
        "README.md",
        "Unified bags.\nItem search.\nSells your junk.",
      ),
      [base + "/commits/" + revision + "/check-runs?per_page=100"]: {
        total_count: 0,
        check_runs: [],
      },
      [base + "/git/commits/" + revision]: null,
    };
    const get = async (path) => {
      expect(Object.hasOwn(provider, path)).toBe(true);
      return { value: provider[path], source: observe(path) };
    };
    const input = await collectGroundedEvidence(
      [
        {
          addonId: "github:789",
          name: "Packs",
          repository,
          repositoryVisibility: "public",
          repositorySource: observe(base),
          stableRepositoryPaths: true,
          revision,
          categories: ["inventory"],
          manifestPath: "Packs.toc",
          release: { tag, assetNames: ["Packs.zip"] },
        },
      ],
      get,
    );
    return collectTrial(input, get);
  };
  const first = await release("1", true);
  const next = await release("2", false);
  expect(first.requests).toBe(5);
  expect(evaluateRelease(first)[0]).toMatchObject({
    score: null,
    ratings: { defaultPath: 1, scope: 2 },
  });
  expect(evaluateRelease(next)[0]).toMatchObject({
    score: null,
    ratings: { defaultPath: null },
    rationale: {
      defaultPath: { facts: { repair: { activation: "setting-required" } } },
    },
  });
  expect(
    evaluateRelease({ ...next, merchants: first.merchants })[0].ratings
      .defaultPath,
  ).toBeNull();
  await expect(
    collectTrial(next.snapshot, async () => {
      throw new Error("503");
    }),
  ).rejects.toThrow("503");
  expect(evaluateRelease(first)[0].ratings.defaultPath).toBe(1);
});

it("rejects stale trial joins and unbound extra README lines", () => {
  const trials = evaluateBags(snapshot);
  for (const patch of [{ revision: "a".repeat(40) }, { tag: "different" }]) {
    const copy = globalThis.structuredClone(trials);
    Object.assign(copy[0], patch);
    expect(() => compareTrials(snapshot, copy, "test", [])).toThrow(
      /trial pin/,
    );
  }
  const input = globalThis.structuredClone(snapshot);
  const pin = input.entries.find(
    (p) => p.documentation.additionalLines?.length,
  );
  const doc = pin.documentation;
  const bundle = { method: "bag-trial-v2", snapshot: input };
  const source = { ...doc.source, blob: doc.blob };
  doc.additionalSource = source;
  expect(evaluateRelease(bundle)).toHaveLength(trials.length);
  for (const patch of [
    { url: source.url.replace(pin.revision, "b".repeat(40)) },
    { blob: "a".repeat(40) },
    { observedAt: "unknown" },
  ]) {
    doc.additionalSource = { ...source, ...patch };
    expect(() => evaluateRelease(bundle)).toThrow(/README supplement/);
  }
  delete doc.additionalSource;
  doc.additionalLines[0].quote = "Different content.";
  expect(() => evaluateRelease(bundle)).toThrow(/README supplement/);
});
