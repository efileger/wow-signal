// Offline only. Keep the assessment independent of the launch review join.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { compareBags, compareTrials, evaluateBags } from "./bag-assessment.mjs";
import { scoreRatings } from "./assess-evidence.mjs";
import { collectBagInputs } from "./collect-bag-inputs.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import { extractor, merchantDefaults } from "./merchant-defaults.mjs";
import { collectMerchantDefaults } from "./collect-merchant-defaults.mjs";
import {
  collectExecutableVerification,
  executableVerification,
} from "./executable-verification.mjs";
import { collectReaderEvidence, readerRating } from "./reader-evidence.mjs";
import snapshot from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };
import merchants from "../evidence/fixtures/merchant-defaults-v1.json" with { type: "json" };
import checks from "../evidence/fixtures/executable-verification.json" with { type: "json" };
import guides from "../evidence/fixtures/reader-evidence.json" with { type: "json" };

const method = "bag-trial-v2";
const saved = { method, snapshot, merchants, checks, guides };

// Detect accidental damage as well as a new release or extraction rule.
// Keep the actual observation dates. A cache hit is not a fresh source read.
function merchantKey(pin, sample) {
  return createHash("sha256")
    .update(JSON.stringify([method, extractor, pin, sample]))
    .digest("hex");
}

export async function collectTrial(input, request, previous) {
  // Avoid re-reading the same public metadata or pinned README within a run.
  const cache = new Map();
  let requests = 0;
  const get = async (path, optional = false) => {
    if (cache.has(path)) return cache.get(path);
    assert.ok(requests < 350, "Exceeded combined trial budget");
    requests++;
    const result = await request(path, optional);
    if (
      result.value &&
      /^\/repositories\/\d+(?:\/readme\?ref=[a-f0-9]{40})?$/.test(path)
    )
      cache.set(path, result);
    return result;
  };
  const { snapshot, documentedOptIns } = await collectBagInputs(input, get);
  // Only reuse completed Lua inspections for eligible pins whose public
  // repository identity collectBagInputs has just checked in this run.
  const eligible = new Set(evaluateBags(snapshot).map((t) => t.addonId));
  assert.ok(
    eligible.size <= 50 && snapshot.entries.length <= 500,
    "Oversize trial",
  );
  const reused = {};
  if (previous?.method === method) {
    for (const pin of input.entries) {
      const id = pin.addonId;
      const sample = previous.merchants?.[id];
      const repo = cache.get("/repositories/" + id.slice(7))?.value;
      if (
        eligible.has(id) &&
        repo?.id === Number(id.slice(7)) &&
        sample?.files?.length &&
        previous.merchantKeys?.[id] === merchantKey(pin, sample) &&
        merchantDefaults(pin, sample).tier === "source"
      )
        reused[id] = globalThis.structuredClone(sample);
    }
  }
  const due = (p) => !Object.hasOwn(reused, p.addonId);
  const fresh = await collectMerchantDefaults(
    {
      ...snapshot,
      entries: snapshot.entries.filter(due),
      assessmentAttempts: snapshot.assessmentAttempts?.filter(due),
    },
    get,
  );
  const merchants = { ...reused, ...fresh };
  const merchantKeys = {};
  for (const pin of input.entries) {
    const id = pin.addonId;
    if (merchants[id]?.files.length)
      merchantKeys[id] = merchantKey(pin, merchants[id]);
  }
  const checks = await collectExecutableVerification(snapshot, get);
  const guides = await collectReaderEvidence(snapshot, get);
  return {
    method,
    snapshot,
    merchants,
    merchantKeys,
    reusedMerchants: Object.keys(reused).length,
    documentedOptIns,
    checks,
    guides,
    requests,
  };
}

export function evaluateRelease(bundle) {
  assert.equal(bundle.method, method, "Wrong trial method");
  const { snapshot, merchants, checks, guides } = bundle;
  const pins = new Map(snapshot.entries.map((p) => [p.addonId, p]));
  for (const pin of pins.values()) {
    const docs = pin.documentation;
    if (!docs?.additionalLines?.length) continue;
    const extra = docs.additionalSource;
    // Only the original, unchanged #142 documentation predates the
    // separate provenance field. Never accept new unbound excerpts.
    const legacy = saved.snapshot.entries.find(
      (p) => p.addonId === pin.addonId && p.revision === pin.revision,
    );
    assert.ok(
      extra
        ? extra.url ===
            `https://api.github.com/repositories/${pin.addonId.slice(7)}/readme?ref=${pin.revision}` &&
            /^[0-9a-f]{40}$/.test(extra.blob) &&
            (!docs.blob || docs.blob === extra.blob) &&
            Number.isFinite(Date.parse(extra.observedAt))
        : isDeepStrictEqual(docs, legacy?.documentation),
      "Unbound README supplement",
    );
  }
  // The job proof binds to the original trial's inputs, before merchant evidence.
  const original = new Map(evaluateBags(snapshot).map((t) => [t.addonId, t]));
  return evaluateBags(snapshot, merchants ?? {}).map((trial) => {
    const id = trial.addonId;
    const proof = executableVerification(original.get(id), checks ?? []);
    const guide = readerRating(pins.get(id), guides ?? {});
    const ratings = { ...trial.ratings, documentation: guide.rating };
    const rationale = { ...trial.rationale, documentation: guide };
    if (proof) {
      ratings.releaseVerification = proof.rating;
      rationale.releaseVerification = proof;
    }
    const inputKey = createHash("sha256")
      .update(
        JSON.stringify([
          method,
          trial.inputKey,
          checks?.filter((p) => p.addonId === id),
          guides?.[id],
        ]),
      )
      .digest("hex");
    return { ...trial, inputKey, ratings, rationale, ...scoreRatings(ratings) };
  });
}

// Only call on the reviewed, same-task rows from compareTrials. Compare
// unrounded point estimates, never presentation order or an ID tie-break.
export function compareEstimates(rows) {
  const scored = rows.filter(
    ({ review, trial }) =>
      Number.isFinite(trial?.score) && Number.isFinite(review.score),
  );
  const tolerance = 1e-6;
  const order = (a, b) => (Math.abs(a - b) <= tolerance ? 0 : Math.sign(a - b));
  const counts = {
    pairs: 0,
    agreed: 0,
    reversed: 0,
    trialTieOnly: 0,
    reviewTieOnly: 0,
    bothTied: 0,
    separated: 0,
  };
  for (const [i, a] of scored.entries()) {
    for (const b of scored.slice(i + 1)) {
      counts.pairs++;
      const trial = order(a.trial.score, b.trial.score);
      const review = order(a.review.score, b.review.score);
      if (!trial && !review) counts.bothTied++;
      else if (!trial) counts.trialTieOnly++;
      else if (!review) counts.reviewTieOnly++;
      else if (trial === review) counts.agreed++;
      else counts.reversed++;
      const [aMin, aMax] = a.trial.range;
      const [bMin, bMax] = b.trial.range;
      if (bMin - aMax > tolerance || aMin - bMax > tolerance)
        counts.separated++;
    }
  }
  return counts;
}

function metrics({ summary, rows }) {
  const {
    reviewedCriteria,
    match,
    higher,
    lower,
    packaged,
    comparableZeroes,
    positiveAgainstZero,
  } = summary;
  const pairedCriteria = match + higher + lower;
  const trials = rows.flatMap((r) => (r.trial ? [r.trial] : []));
  return {
    ...summary,
    pairwise: compareEstimates(rows),
    pairedCriteria,
    criteria: Object.fromEntries(
      Object.keys(rows[0].review.ratings).map((id) => {
        const reviewed = rows.filter((r) => r.review.ratings[id] !== null);
        const paired = reviewed.filter((r) => r.trial?.ratings[id] != null);
        return [
          id,
          {
            paired: paired.length,
            match: paired.filter(
              (r) => r.trial.ratings[id] === r.review.ratings[id],
            ).length,
            unknown: reviewed.length - paired.length,
          },
        ];
      }),
    ),
    unknownReviewed: reviewedCriteria - pairedCriteria,
    agreement: pairedCriteria ? match / pairedCriteria : null,
    weightedCoverage: packaged
      ? trials.reduce((n, t) => n + t.coverage.overall, 0) / packaged
      : null,
    falsePositiveRate: comparableZeroes
      ? positiveAgainstZero / comparableZeroes
      : null,
  };
}

export function calibrateBags(bundle = saved, path) {
  const trials = evaluateRelease(bundle);
  const inputs = path
    ? [path]
    : [
        "bag-assessment-v1",
        "merchant-defaults-v1",
        "executable-verification",
        "reader-evidence",
      ].map((f) => "evidence/fixtures/" + f + ".json");
  const result = compareTrials(bundle.snapshot, trials, method, inputs);
  const baseline = compareBags();
  const prior = new Map(baseline.rows.map((r) => [r.addonId, r]));
  const common = result.rows.filter(
    (r) => r.delta !== null && prior.get(r.addonId).delta !== null,
  );
  const error = (get) =>
    common.length
      ? common.reduce((sum, row) => sum + Math.abs(get(row)), 0) / common.length
      : null;
  return {
    ...result,
    before: metrics(baseline),
    summary: metrics(result),
    common: {
      paired: common.length,
      pairwise: {
        before: compareEstimates(common.map((r) => prior.get(r.addonId))),
        after: compareEstimates(common),
      },
      before: error((r) => prior.get(r.addonId).delta),
      after: error((r) => r.delta),
    },
    rows: result.rows.map((r) => ({
      ...r,
      previous: prior.get(r.addonId).trial?.ratings ?? null,
      previousDelta: prior.get(r.addonId).delta,
    })),
  };
}

if (import.meta.main) {
  const [mode, path, out, ...options] = process.argv.slice(2);
  const read = async () => JSON.parse(await readFile(path, "utf8"));
  if (mode === "--collect") {
    assert.ok(path && out, "Supply a grounded snapshot and new output path");
    assert.ok(
      options.length === 0 ||
        (options.length === 2 && options[0] === "--reuse" && options[1]),
      "Expected --reuse <prior-bundle>",
    );
    const start = Date.now();
    const bundle = await collectTrial(
      await read(),
      githubRequests({
        fetcher: fetch,
        clock: () => new Date(),
        token: process.env.GITHUB_TOKEN,
      }),
      options.length ? JSON.parse(await readFile(options[1], "utf8")) : null,
    );
    await writeFile(out, JSON.stringify(bundle, null, 2) + "\n", {
      flag: "wx",
    });
    console.log({
      requests: bundle.requests,
      reusedMerchants: bundle.reusedMerchants,
      durationMs: Date.now() - start,
    });
  } else {
    assert.ok(
      !mode || (["--compare", "--evaluate"].includes(mode) && path),
      "Expected --compare or --evaluate and a bundle",
    );
    const bundle = path ? await read() : saved;
    const report =
      mode === "--evaluate"
        ? evaluateRelease(bundle)
        : calibrateBags(bundle, path);
    console.log(JSON.stringify(report, null, 2));
  }
}
