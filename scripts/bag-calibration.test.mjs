import { compareTrials, evaluateBags } from "./bag-assessment.mjs";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { collectGroundedEvidence } from "./collect-grounded-evidence.mjs";
import { describe, expect, it } from "vitest";
import {
  calibrateBags,
  compareEstimates,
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
    pairedCriteria: 15,
    match: 12,
    lower: 3,
    unknownReviewed: 42,
    positiveAgainstZero: 0,
    comparableZeroes: 1,
    falsePositiveRate: 0,
    criteria: {
      defaultPath: { match: 1, paired: 1, unknown: 11 },
      documentation: { match: 3, paired: 3, unknown: 9 },
    },
  });
  expect(result.summary.meanAbsoluteError).toBeCloseTo(9.444);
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

describe("offline release collection", () => {
  const repository = "example/Packs";
  const observe = (path) => ({
    url: "https://api.github.com" + path,
    observedAt: "2026-12-15T12:00:00Z",
  });
  const release = async (
    tag,
    enabled,
    previous,
    change = () => {},
    number = 789,
  ) => {
    const base = "/repositories/" + number;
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
        id: number,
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
          addonId: "github:" + number,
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
    change(input.entries[0], provider, base);
    return collectTrial(input, get, previous);
  };
  const id = "github:789";

  it("reuses complete merchant evidence only for matching public pins", async () => {
    const first = await release("1", true);
    // Public identity, README and unavailable reader commit stay live.
    const repeat = await release("1", true, first);
    expect(repeat.requests).toBe(3);
    expect(repeat.reusedMerchants).toBe(1);
    expect(repeat.merchants).toEqual(first.merchants);
    const transfer = await release("1", false, first, undefined, 987);
    expect(transfer.requests).toBe(5);
    expect(transfer.merchants[id]).toBeUndefined();
    expect(evaluateRelease(transfer)[0].ratings.defaultPath).toBeNull();
    expect(evaluateRelease(repeat)).toEqual(evaluateRelease(first));
    for (const change of [
      (pin) => (pin.release.tag = "retagged"),
      (pin) => (pin.release.assetNames = ["new.zip"]),
      (pin) => (pin.manifest.value.optionalDependencies = ["Example"]),
    ])
      expect((await release("1", true, first, change)).requests).toBe(5);
    const removed = await release(
      "1",
      true,
      first,
      (pin) => (pin.categories = ["utility"]),
    );
    expect(removed.merchants).toEqual({});
    await expect(
      release("1", true, first, (_, provider, base) => {
        provider[base].private = true;
      }),
    ).rejects.toThrow(/public repository/);
  });

  it("invalidates the offline cache on a same-name ZIP replacement", async () => {
    const zip = (id) => (pin, _, base) => {
      pin.release.source = observe(base + "/releases/latest");
      pin.release.publishedAt = pin.release.source.observedAt;
      pin.release.zipAssets = {
        source: pin.release.source,
        value: [{ id, name: "Packs.zip" }],
      };
    };
    const first = await release("1", true, undefined, zip(1));
    const repack = await release("1", true, first, zip(2));
    expect(repack).toMatchObject({ requests: 5, reusedMerchants: 0 });
    const repeat = await release("1", true, repack, zip(2));
    expect(repeat).toMatchObject({ requests: 3, reusedMerchants: 1 });
    expect(evaluateRelease(repeat)).toEqual(evaluateRelease(repack));
  });

  it("recollects damaged, obsolete and previously unavailable samples", async () => {
    const first = await release("1", true);
    for (const damage of [
      (prior) => (prior.method = "old"),
      (prior) => (prior.merchants[id].extractor = "old"),
      (prior) => (prior.merchants[id].files[0].settings[0].value = false),
      (prior) => delete prior.merchantKeys,
      (prior) => delete prior.merchants[id].files,
    ]) {
      const prior = globalThis.structuredClone(first);
      damage(prior);
      const recovered = await release("1", true, prior);
      expect(recovered.requests).toBe(5);
      expect(recovered.merchants).toEqual(first.merchants);
    }
    const missing = await release("1", true, null, (_, provider, base) => {
      provider[base + "/contents/Core.lua?ref=" + "1".repeat(40)] = null;
    });
    expect(missing.merchants[id]).toBeUndefined();
    expect((await release("1", true, missing)).requests).toBe(5);
  });

  it("rechecks merchant activation on the next pin and preserves earlier evidence on failure", async () => {
    const first = await release("1", true);
    const next = await release("2", false, first);
    expect(first.requests).toBe(5);
    expect(next.requests).toBe(5);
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
      collectTrial(
        next.snapshot,
        async () => {
          throw new Error("503");
        },
        next,
      ),
    ).rejects.toThrow("503");
    expect(evaluateRelease(first)[0].ratings.defaultPath).toBe(1);
  });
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

describe("ordering of matched estimates", () => {
  const row = (manual, score, range = [score, score]) => ({
    review: { score: manual },
    trial: { score, range },
  });
  it("compares unordered pairs once and keeps the common cohort separate", () => {
    const { before, summary, common } = calibrateBags();
    expect(before.pairwise).toEqual({
      pairs: 3,
      agreed: 2,
      reversed: 0,
      trialTieOnly: 1,
      reviewTieOnly: 0,
      bothTied: 0,
      separated: 0,
    });
    expect(summary.pairwise).toEqual({
      ...before.pairwise,
      pairs: 10,
      agreed: 4,
      reversed: 3,
      trialTieOnly: 3,
    });
    expect(common.pairwise).toEqual({
      before: before.pairwise,
      after: before.pairwise,
    });
    const rows = [
      row(0, 20, [10, 40]),
      row(30, 60, [40, 80]),
      row(60, 10, [0, 20]),
    ];
    expect(compareEstimates(rows)).toMatchObject({
      pairs: 3,
      agreed: 1,
      reversed: 2,
      separated: 1,
    });
    expect(compareEstimates([...rows].reverse())).toEqual(
      compareEstimates(rows),
    );
  });

  it("preserves zeroes and tie direction, excluding absent estimates", () => {
    const rows = [
      row(0, 0),
      row(0, 1e-12),
      row(0, 10),
      row(5, 0),
      row(3, null),
      row(null, 70),
      { review: { score: 2 }, trial: null },
    ];
    expect(compareEstimates(rows)).toEqual({
      pairs: 6,
      agreed: 0,
      reversed: 1,
      trialTieOnly: 2,
      reviewTieOnly: 2,
      bothTied: 1,
      separated: 3,
    });
    expect(compareEstimates([]).pairs).toBe(0);
    expect(compareEstimates([row(0, 0)]).pairs).toBe(0);
    expect(
      compareEstimates([row(10, 10, [0, 20]), row(20, 30, [20 + 1e-12, 40])])
        .separated,
    ).toBe(0);
    expect(compareEstimates([row(1, 60), row(2, 60.0001)])).toMatchObject({
      agreed: 1,
      separated: 1,
    });
  });
});
