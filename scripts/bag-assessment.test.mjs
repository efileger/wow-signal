import { expect, it } from "vitest";
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };
import { evaluateBags, compareBags } from "./bag-assessment.mjs";

it("reconciles all reviewed IDs without scoring a missing pillar or treating a feature as a default", () => {
  const { rows } = compareBags(sample);
  expect(new Set(rows.map((r) => r.addonId)).size).toBe(12);
  const get = (id) => rows.find((r) => r.addonId === "github:" + id);
  expect(get(905553).trial).toBeNull();
  expect(get(1411699833).trial).toMatchObject({
    ratings: { scope: 2, defaultPath: null, releaseVerification: null },
    score: null,
  });
  expect(get(1379284941).trial).toMatchObject({
    ratings: { scope: null },
    score: null,
  });
  expect(get(77284675).trial).toMatchObject({
    ratings: { releaseVerification: 1 },
    score: null,
    topics: null,
  });
  expect(get(220860568).trial.ratings.releaseVerification).toBe(2);
  expect(get(716469792).trial).toMatchObject({
    ratings: { scope: 2, releaseVerification: 2 },
    coverage: { overall: 40 },
    topics: { score: 75 },
  });
  expect(get(716469792).trial.score).toBeCloseTo(200 / 3);
  expect(get(716469792).review.score).toBeCloseTo(60);
  expect(compareBags(sample)).toEqual(
    compareBags({ ...sample, entries: [...sample.entries].reverse() }),
  );
});

it("refuses to compare another revision or package under the same ID", () => {
  const other = globalThis.structuredClone(sample);
  other.entries[0].release.tag = "other";
  expect(() => compareBags(other)).toThrow(/release/i);
  other.entries[0].release.tag = sample.entries[0].release.tag;
  other.entries[0].revision = "f".repeat(40);
  expect(() => compareBags(other)).toThrow(/revision/i);
});

it("rejects unrelated jobs, ambiguous checks and unsupported or negated claims", () => {
  const input = globalThis.structuredClone({
    ...sample,
    entries: [sample.entries[0]],
  });
  const pin = input.entries[0];
  const assess = () => evaluateBags(input)[0];
  pin.documentation.value = [
    {
      line: 1,
      quote: "No unified bags or item search. Custom categories are planned.",
    },
  ];
  pin.documentation.additionalLines = [];
  expect(assess().ratings.scope).toBeNull();
  pin.documentation = sample.entries[0].documentation;
  expect(assess().score).not.toBeNull();
  for (const job of Object.values(input.jobs)) job.headSha = "0".repeat(40);
  expect(assess().ratings.releaseVerification).toBeNull();
  pin.checks.status = "conflicting";
  expect(assess().score).toBeNull();
});

it("keeps simulated and real-client outcomes separate and reports actual comparison denominators", () => {
  const { summary, rows } = compareBags();
  expect(summary).toMatchObject({
    reviewed: 12,
    packaged: 9,
    documented: 6,
    paired: 3,
    reviewedCriteria: 57,
    standardInputs: 0,
    withJobDetails: 1,
    match: 7,
    higher: 0,
    lower: 4,
    comparableZeroes: 0,
  });
  expect(summary.meanAbsoluteError).toBeCloseTo(8.148);
  expect(rows.filter((r) => r.simulated.length)).toHaveLength(2);
  for (const row of rows.filter((r) => r.simulated.length)) {
    expect(row.simulated).toContainEqual({
      id: "search",
      outcome: "unsupported",
    });
    expect(row.clientObservation).toBe("unknown");
    expect(row.trial.ratings.defaultPath).toBeNull();
  }
});

it("withholds unconfirmed release checks and stale or conflicting scope independently", () => {
  const input = globalThis.structuredClone({
    ...sample,
    entries: [sample.entries[0]],
  });
  const pin = input.entries[0];
  const assess = () => evaluateBags(input)[0];
  pin.documentation.status = "conflicting";
  expect(assess()).toMatchObject({
    score: null,
    ratings: { scope: null, releaseVerification: 2 },
    topics: null,
  });
  delete pin.documentation.status;
  const old = pin.documentation.revision;
  pin.documentation.revision = "a".repeat(40);
  pin.documentation.source.url = pin.documentation.source.url.replace(
    old,
    pin.documentation.revision,
  );
  expect(assess().ratings.scope).toBeNull();
  pin.documentation = sample.entries[0].documentation;
  pin.checks.value.totalCount++;
  expect(assess()).toMatchObject({
    score: null,
    ratings: { scope: 2, releaseVerification: null },
  });
  pin.checks.value.totalCount--;
  for (const job of Object.values(input.jobs))
    job.successfulSteps = ["Test the changelog generator", "Set up job"];
  expect(assess().ratings.releaseVerification).toBeNull();
});

it.each([
  "Unified bags with custom categories. Item search is unavailable.",
  "Unified bags with custom categories. Can't search bags.",
  "Unified bags with custom categories. Item search is broken.",
  "Unified bags, custom categories, and item search are still on our roadmap.",
  "This addon doesn't have unified bags or item search, only custom categories.",
  "This used to have unified bags with custom categories and item search.",
  "Unified bags with custom categories and item search will be added later.",
  "Does anyone want unified bags with item search and custom categories?",
  "Unified bags with custom categories and item search (Retail only).",
])(
  "withholds a non-claim even when the topic count is positive: %s",
  (quote) => {
    const pin = globalThis.structuredClone(sample.entries[0]);
    pin.documentation.value = [{ line: 1, quote }];
    pin.documentation.additionalLines = [];
    const [trial] = evaluateBags({ ...sample, entries: [pin] });
    expect(trial.topics.score).toBeGreaterThan(0);
    expect(trial.ratings.scope).toBeNull();
    expect(trial.score).toBeNull();
  },
);
