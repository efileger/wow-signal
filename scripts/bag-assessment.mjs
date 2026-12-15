// Offline calibration only. The reviewed judgments enter only in compareBags.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assessEvidence, scoreRatings } from "./assess-evidence.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";
import simulations from "../evidence/behavior/inventory-wowlua.json" with { type: "json" };
import { catalogScores } from "../apps/web/src/lib/catalog-scores.ts";
import launch from "../evidence/snapshots/inventory-launch.json" with { type: "json" };
import reviews from "../evidence/observations/inventory-launch-v0.2.json" with { type: "json" };
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };

import { merchantDefaults } from "./merchant-defaults.mjs";
import merchantSample from "../evidence/fixtures/merchant-defaults-v1.json" with { type: "json" };

const method = "bag-trial-v1";
const merchantMethod = "bag-trial-merchant-v1";

// A narrower claim than "mentions inventory". Require the core combination
// and evidence of broader scope. Silence cannot establish focused scope (3).
function documentedScope(pin, assessment) {
  if (assessment.engineering.documentation.status !== "current") return null;
  const lines = [
    ...pin.documentation.value,
    ...(pin.documentation.additionalLines ?? []),
  ];
  assert.ok(
    lines.every(
      ({ line, quote }) =>
        Number.isSafeInteger(line) &&
        line > 0 &&
        typeof quote === "string" &&
        quote.length <= 320,
    ),
    "Invalid trial README excerpt",
  );
  // A Retail screenshot or a link to a search page is not a Forever claim.
  const prose = lines.filter(
    ({ quote }) => !/(?:https?:|\b(?:retail|classic)\b|^#)/i.test(quote),
  );
  const claims = [
    /\b(?:bag replacement|unified bags|bags (?:in|with) one window)\b/i,
    /\b(?:search bags|search box|item search|search filters|keystroke search|searchable)\b/i,
    /\b(?:custom(?:izable)? categories|category view|grouped by type|sells (?:your |vendor )?junk|vendor sell)\b/i,
  ];
  // Reject common non-claims even when a topic matcher counts them.
  // Keep a conservative veto across the sample when claims conflict.
  const uncertain =
    /\?|\b(?:no|not|without|never|removed|unsupported|unavailable|broken|planned|todo|future|disabled|deprecated|cannot|roadmap|used to|will|coming soon|\w+n['’]t(?! match\b))\b/i;
  const citations = [];
  for (const pattern of claims) {
    const hits = prose.filter(({ quote }) =>
      pattern.test(quote.replace(/[*_]/g, "")),
    );
    if (!hits.length || hits.some(({ quote }) => uncertain.test(quote)))
      return null;
    citations.push(hits[0].line);
  }
  return {
    rating: 2,
    lines: citations,
    reason:
      "README claims a single or replacement bag view, search and additional category or vendor features. Defaults are unknown.",
  };
}

// A successful step name is weaker than inspecting what was tested. Never
// award the top anchor from job metadata or use another job's Lua setup.
function verification(pin, assessment, stepsByUrl) {
  const checks = assessment.engineering.verification;
  if (checks.status !== "passed") return null;
  const jobs = [];
  for (const run of checks.observedRuns) {
    if (run.conclusion !== "success") continue;
    const job = stepsByUrl[run.url];
    const prefix = `https://github.com/${pin.repository}/actions/runs/`;
    const id =
      run.url?.startsWith(prefix) &&
      run.url.slice(prefix.length).match(/^\d+\/job\/(\d+)$/)?.[1];
    if (
      !id ||
      job?.headSha !== pin.revision ||
      job.url !==
        `https://api.github.com/repositories/${pin.addonId.slice(7)}/actions/jobs/${id}` ||
      !Number.isFinite(Date.parse(job.observedAt))
    )
      return null;
    const steps = job.successfulSteps;
    if (
      !Array.isArray(steps) ||
      !steps.every((step) => typeof step === "string")
    )
      return null;
    const lua = steps.some((s) =>
      /^Install (?:Lua\b|lupa\b)|^Run pip install lupa$/i.test(s),
    );
    const tests = steps.some((s) =>
      /^(?:Run (?:the )?(?:tests|suite)|Scenario tests|Gate \(.*\btests\))$/i.test(
        s,
      ),
    );
    const lint = steps.some((s) => /^Run luacheck$/i.test(s));
    const packaging = steps.some((s) =>
      /^(?:Package (?:and release|Forever)|Run BigWigsMods\/packager@\S+|Run sh tools\/package\.sh)$/i.test(
        s,
      ),
    );
    if ((lua && tests) || lint || packaging)
      jobs.push({ url: run.url, tests: lua && tests, lint, packaging });
  }
  if (jobs.some((j) => j.tests))
    return {
      rating: 2,
      jobs,
      reason:
        "Successful test step with Lua setup. Test contents and coverage unverified.",
    };
  if (!jobs.some((j) => j.packaging)) return null;
  return jobs.some((j) => j.lint)
    ? {
        rating: 2,
        jobs,
        reason: "Successful lint and packaging steps. No behavior inferred.",
      }
    : {
        rating: 1,
        jobs,
        reason: "Packaging established. No qualifying test or lint evidence.",
      };
}

export function evaluateBags(snapshot, sources) {
  const { assessments } = assessGroundedEvidence(snapshot);
  const attempts = new Map(
    snapshot.assessmentAttempts?.map((a) => [a.addonId, a]),
  );
  return assessments.flatMap((assessment, i) => {
    const pin = snapshot.entries[i];
    const { addonId, revision } = assessment;
    const attempt = attempts.get(addonId);
    if (
      !pin.categories.includes("inventory") ||
      !pin.release?.tag ||
      !pin.release.assetNames.some((n) => /\.zip$/i.test(n)) ||
      assessment.compatibility.status !== "declared" ||
      (attempt?.status === "unavailable" &&
        Date.parse(attempt.attemptedAt) >=
          Date.parse(pin.release.source.observedAt))
    )
      return [];
    const scope = documentedScope(pin, assessment);
    const stepsByUrl = snapshot.jobs ?? {};
    const release = verification(pin, assessment, stepsByUrl);
    const jobs = assessment.engineering.verification.observedRuns.map(
      (run) => stepsByUrl[run.url] ?? null,
    );
    const evidence = sources?.[addonId];
    const defaults = sources ? merchantDefaults(pin, evidence) : null;
    const inputs = sources
      ? [merchantMethod, pin, jobs, evidence]
      : [method, pin, jobs];
    const ratings = {
      defaultPath: defaults?.rating ?? null,
      scope: scope?.rating ?? null,
      differentiation: null,
      releaseVerification: release?.rating ?? null,
      maintenance: null,
      documentation: null,
    };
    const topics =
      catalogScores(undefined, "", {
        ...assessment,
        tasks: assessment.tasks.filter((t) => t.category === "inventory"),
        documentationMethod:
          pin.documentation?.methodVersion ?? "grounded-facts-v1",
      })[0] ?? null;
    return [
      {
        addonId,
        revision,
        tag: pin.release.tag,
        inputKey: createHash("sha256")
          .update(JSON.stringify(inputs))
          .digest("hex"),
        topics,
        ratings,
        ...scoreRatings(ratings),
        rationale: {
          defaultPath:
            defaults ??
            "No validated fresh-profile settings or first-use observation.",
          scope:
            scope ??
            "No unambiguous combination of layout, search and broader features.",
          differentiation: "No matched task comparison against stock bags.",
          releaseVerification:
            release ??
            `No conclusive step evidence (check sample: ${assessment.engineering.verification.status}).`,
          maintenance: "No dated defect and response history.",
          documentation:
            "Excerpts cannot establish player and contributor guidance.",
        },
      },
    ];
  });
}

export function compareBags(input = sample, sources) {
  return compareTrials(
    input,
    evaluateBags(input, sources),
    sources ? merchantMethod : method,
    ["evidence/fixtures/bag-assessment-v1.json"],
    sources ? ["evidence/fixtures/merchant-defaults-v1.json"] : [],
  );
}

// The comparison joins the reviews only after the candidate has been rated.
export function compareTrials(
  input,
  trials,
  trialMethod,
  inputs,
  supplements = [],
) {
  // Hold the releases fixed and measure the value of the two extra inputs.
  const standard = globalThis.structuredClone(input);
  for (const pin of standard.entries) {
    if (pin.documentation) delete pin.documentation.additionalLines;
  }
  const countEstimates = (snapshot) =>
    evaluateBags(snapshot).filter((t) => t.score !== null).length;
  const reference = assessEvidence(launch, reviews);
  const simulationSource = "evidence/behavior/inventory-wowlua.json";
  const behavior = summarizeBehaviorEvidence(reference, [
    { source: simulationSource, data: simulations },
  ]);
  const rows = reference.assessments.map((row) => {
    const { name, addonId, revision, dimensions, score, range } = row;
    const trial = trials.find((t) => t.addonId === addonId) ?? null;
    const pin = input.entries.find((e) => e.addonId === addonId);
    const release = row.compatibility.release.value;
    const packaged =
      revision.value.kind === "release-tag" &&
      release?.assets.some((a) => /\.zip$/i.test(a.name));
    if (trial) {
      assert.ok(
        pin && trial.revision === pin.revision && trial.tag === pin.release.tag,
        "Wrong trial pin",
      );
    }
    if (pin) {
      assert.equal(pin.revision, revision.value.sha, "Wrong reviewed revision");
      assert.equal(pin.release.tag, release?.tag, "Wrong reviewed release");
      assert.equal(
        pin.release.publishedAt,
        release.publishedAt,
        "Wrong release date",
      );
      assert.equal(
        pin.repositorySource.url,
        `https://api.github.com/repositories/${addonId.slice(7)}`,
        "Wrong repository ID",
      );
      assert.equal(
        pin.revisionSource.url,
        revision.source.url,
        "Wrong revision source",
      );
      assert.deepEqual(
        [...pin.release.assetNames].sort(),
        release.assets.map((a) => a.name).sort(),
        "Wrong release assets",
      );
    }
    assert.equal(
      !!trial,
      !!packaged,
      `Missing or unexpected release for ${addonId}`,
    );
    const ratings = Object.fromEntries(dimensions.map((d) => [d.id, d.rating]));
    const comparisons = Object.keys(ratings).flatMap((id) => {
      const value = trial?.ratings[id];
      if (value == null) return [];
      return [
        {
          id,
          result:
            ratings[id] === null
              ? "unreviewed"
              : value === ratings[id]
                ? "match"
                : value > ratings[id]
                  ? "higher"
                  : "lower",
        },
      ];
    });
    return {
      addonId,
      name,
      revision: revision.value.sha,
      review: { score, range, ratings },
      trial,
      delta: trial?.score != null && score != null ? trial.score - score : null,
      comparisons,
      // A simulated interaction is separate context, never a score input.
      simulated: behavior[addonId].runs
        .filter((run) => !run.stale && run.release === release?.tag)
        .flatMap((run) =>
          run.scenarios.map(({ id, outcome }) => ({ id, outcome })),
        ),
      clientObservation: row.compatibility.runtime.status,
      exclusion: trial ? null : "No packaged release at reviewed commit.",
    };
  });
  assert.equal(
    trials.length,
    rows.filter((r) => r.trial).length,
    "Unexpected trial identity",
  );
  const paired = rows.filter((r) => r.delta !== null);
  const results = rows.flatMap((r) => r.comparisons);
  return {
    method: trialMethod,
    task: reference.task,
    reference: reference.methodVersion,
    inputs: [
      ...inputs,
      "evidence/snapshots/inventory-launch.json",
      "evidence/observations/inventory-launch-v0.2.json",
      simulationSource,
      ...supplements,
    ],
    summary: {
      reviewed: rows.length,
      packaged: trials.length,
      documented: trials.filter((t) => t.topics).length,
      standardInputs: countEstimates({ ...standard, jobs: {} }),
      withJobDetails: countEstimates(standard),
      paired: paired.length,
      reviewedCriteria: rows
        .flatMap((r) => Object.values(r.review.ratings))
        .filter((v) => v !== null).length,
      positiveAgainstZero: rows.flatMap((r) =>
        r.comparisons.filter(
          (c) => c.result === "higher" && r.review.ratings[c.id] === 0,
        ),
      ).length,
      comparableZeroes: rows.flatMap((r) =>
        r.comparisons.filter((c) => r.review.ratings[c.id] === 0),
      ).length,
      meanAbsoluteError: paired.length
        ? paired.reduce((sum, r) => sum + Math.abs(r.delta), 0) / paired.length
        : null,
      ...Object.fromEntries(
        ["match", "higher", "lower", "unreviewed"].map((k) => [
          k,
          results.filter((v) => v.result === k).length,
        ]),
      ),
    },
    rows,
  };
}

if (import.meta.main) {
  const mode = process.argv[2];
  assert.ok(
    mode === undefined || mode === "--merchant-defaults",
    "Unknown trial",
  );
  console.log(
    JSON.stringify(
      compareBags(sample, mode ? merchantSample : undefined),
      null,
      2,
    ),
  );
}
