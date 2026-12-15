// Supplemental offline evidence only. Never load or run the sampled code.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parse } from "yaml";
import lua from "luaparse";
import { evaluateBags, compareBags } from "./bag-assessment.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import saved from "../evidence/fixtures/executable-verification.json" with { type: "json" };

const method = "lua-suite-v1";
const workflowPath = /^\.github\/workflows\/[\w-]+\.ya?ml$/;
const direct = /^lua(?:5\.[1-4])? (tests?\/\w[\w-]*\.lua)$/;
const endpoint = (id) => "/repositories/" + id.slice(7);
const contentPath = (trial, path) =>
  endpoint(trial.addonId) + "/contents/" + path + "?ref=" + trial.revision;

async function file(get, trial, path, limit) {
  const { value: f, source } = await get(contentPath(trial, path), true);
  if (
    f?.type !== "file" ||
    f.path !== path ||
    f.encoding !== "base64" ||
    f.size > limit
  )
    return null;
  const bytes = Buffer.from(f.content, "base64");
  const sha = createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
  assert.ok(bytes.length === f.size && f.sha === sha, "Invalid Git blob");
  return { text: bytes.toString("utf8"), citation: { path, sha, source } };
}

// Match the check name to one literal job key and the successful step to
// one literal command. Exclude ref overrides, non-blocking steps and
// arbitrary setup scripts that could replace the checked-out sources.
function testCommand(text, name, steps) {
  const workflow = parse(text, { maxAliasCount: 0 });
  const jobs = workflow?.jobs;
  if (
    !jobs ||
    workflow.defaults ||
    workflow.env ||
    !Object.hasOwn(jobs, name) ||
    Object.values(jobs).some((job) => job.name || job.strategy)
  )
    return null;
  const job = jobs[name];
  if (
    Object.keys(job).some(
      (key) => !["steps", "runs-on", "timeout-minutes"].includes(key),
    ) ||
    !Array.isArray(job.steps) ||
    !/^ubuntu-(?:latest|\d\d\.\d\d)$/.test(job["runs-on"])
  )
    return null;
  const [checkout, ...rest] = job.steps;
  if (
    !/^actions\/checkout@v\d+$/.test(checkout?.uses) ||
    Object.keys(checkout).length !== 1 ||
    steps[1] !== "Run " + checkout.uses
  )
    return null;
  for (const [i, step] of rest.entries()) {
    if (
      !step?.name ||
      step.name !== steps[i + 2] ||
      Object.keys(step).some((key) => !["name", "run"].includes(key)) ||
      typeof step.run !== "string"
    )
      return null;
    const command = step.run.trim();
    if (
      direct.test(command) &&
      i === rest.length - 1 &&
      steps.filter((n) => n === step.name).length === 1
    )
      return { command, step: step.name };
    if (
      !/^(?:sudo apt-get update && )?sudo apt-get install -y lua(?:5\.[1-4])?$/.test(
        command,
      )
    )
      return null;
  }
  return null;
}

// Only inspect top-level tests and direct scenario bodies. Avoid treating
// strings, comments or a helper declaration as a test invocation.
function inspectSuite(text) {
  let exits = 0;
  const { body } = lua.parse(text, {
    luaVersion: "5.3",
    locations: true,
    ranges: true,
    comments: false,
    onCreateNode(node) {
      if (
        node.type === "CallExpression" &&
        node.base.base?.name === "os" &&
        node.base.identifier?.name === "exit"
      )
        exits++;
    },
  });
  const code = (node) => text.slice(...node.range);
  const exit = body.at(-1);
  const match =
    exit &&
    /^if\s+(#?)(\w+)\s*>\s*0\s+then\s+os\.exit\(1\)\s+end$/.exec(code(exit));
  if (!match || exits !== 1) return null;
  const [, length, counter] = match;
  const compact = (node) => (node ? code(node).replace(/\s/g, "") : "");
  const increment = counter + "=" + counter + "+1";
  const helpers = new Set();
  const wrappers = new Set();
  for (const f of body.filter(
    (n) => n.type === "FunctionDeclaration" && n.isLocal,
  )) {
    const [first] = f.body;
    const [arg, expected] = f.parameters.map((p) => p.name);
    const clause = first?.clauses?.[0];
    const condition = compact(clause?.condition);
    const onFailure = clause?.body[0];
    if (
      first?.type === "IfStatement" &&
      (condition === "not" + arg || condition === arg + "~=" + expected) &&
      (onFailure?.expression?.base?.name === "error" ||
        (!length && compact(onFailure) === increment))
    )
      helpers.add(f.identifier.name);
    // Also recognize a protected callback whose failure is recorded in
    // the same collection checked by the terminal nonzero exit.
    const call = first?.init?.[0];
    const ok = first?.variables?.[0]?.name;
    const [passed, failed] = f.body.at(-1)?.clauses ?? [];
    if (
      ["pcall", "xpcall"].includes(call?.base?.name) &&
      first.type === "LocalStatement" &&
      ok &&
      f.parameters.length === 2 &&
      call.arguments[0]?.name === expected &&
      f.body
        .slice(1, -1)
        .every(
          (stmt) =>
            stmt.type === "IfStatement" &&
            stmt.clauses.length === 1 &&
            stmt.clauses[0].condition.operator === "and" &&
            stmt.clauses[0].condition.left.name === ok,
        ) &&
      passed?.condition?.name === ok &&
      failed?.type === "ElseClause" &&
      compact(failed.body[0]) ===
        (length ? counter + "[#" + counter + "+1]=" + arg : increment)
    )
      wrappers.add(f.identifier.name);
  }
  const tracked = new Set([
    ...helpers,
    ...wrappers,
    counter,
    "os",
    "error",
    "xpcall",
    "pcall",
  ]);
  const seen = new Set();
  for (const stmt of body) {
    for (const id of stmt.variables ?? [stmt.identifier]) {
      if (!tracked.has(id?.name)) continue;
      if (seen.has(id.name) || stmt.type === "AssignmentStatement") return null;
      seen.add(id.name);
    }
  }
  if (
    !seen.has(counter) ||
    ["os", "error", "pcall", "xpcall"].some((k) => seen.has(k))
  )
    return null;
  const testCalls = body.flatMap((stmt) => {
    const call = stmt.expression;
    return wrappers.has(call?.base?.name) &&
      call.arguments.length === 2 &&
      call.arguments[0].type === "StringLiteral"
      ? (call.arguments.at(-1)?.body ?? [])
      : [stmt];
  });
  for (const { expression: e } of testCalls) {
    if (e?.type !== "CallExpression" || !helpers.has(e.base.name)) continue;
    const arg = e.arguments[0];
    const value = arg?.type === "BinaryExpression" ? arg.left : arg;
    const field = value?.type === "CallExpression" ? value.base : value;
    if (
      field?.type === "MemberExpression" &&
      /Bag|^bag|Inventory|Backpack|[Rr]eagentSlots?/.test(field.identifier.name)
    )
      return { assertion: e.loc.start.line, failure: exit.loc.start.line };
  }
  return null;
}

async function inspectJob(snapshot, trial, job, get) {
  const pin = snapshot.entries.find((p) => p.addonId === trial.addonId);
  const name = pin.checks.value.runs.find((r) => r.url === job.url).name;
  const runId = job.url.split("/").at(-3);
  const { value: run, source } = await get(
    endpoint(trial.addonId) + "/actions/runs/" + runId,
    true,
  );
  if (
    !run ||
    String(run.id) !== runId ||
    run.head_sha !== trial.revision ||
    run.event !== "push" ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    run.run_attempt !== 1 ||
    ![run.repository, run.head_repository].every(
      (repo) =>
        repo?.private === false &&
        "github:" + repo.id === trial.addonId &&
        repo.full_name === pin.repository,
    ) ||
    !workflowPath.test(run.path)
  )
    return null;
  const workflow = await file(get, trial, run.path, 64 * 1024);
  if (!workflow) return null;
  let invocation;
  try {
    invocation = testCommand(
      workflow.text,
      name,
      snapshot.jobs[job.url].successfulSteps,
    );
  } catch {
    return null;
  }
  if (!invocation) return null;
  const suite = await file(
    get,
    trial,
    direct.exec(invocation.command)[1],
    1024 * 1024,
  );
  if (!suite) return null;
  let lines;
  try {
    lines = inspectSuite(suite.text);
  } catch {
    return null;
  }
  if (!lines) return null;
  return {
    method,
    addonId: trial.addonId,
    revision: trial.revision,
    job: job.url,
    run: source,
    workflow: workflow.citation,
    ...invocation,
    suite: { ...suite.citation, ...lines },
  };
}

export async function collectExecutableVerification(snapshot, request) {
  let count = 0;
  const get = (...args) => {
    assert.ok(++count <= 100, "Exceeded 100-request verification budget");
    return request(...args);
  };
  const proofs = [];
  for (const trial of evaluateBags(snapshot)) {
    const jobs =
      trial.rationale.releaseVerification.jobs?.filter((job) => job.tests) ??
      [];
    for (const job of jobs.slice(0, 2)) {
      const proof = await inspectJob(snapshot, trial, job, get);
      if (proof) {
        proofs.push(proof);
        break;
      }
    }
  }
  return proofs;
}

export function executableVerification(trial, evidence = saved) {
  const matches = evidence.filter(
    (p) => p.addonId === trial.addonId && p.revision === trial.revision,
  );
  if (matches.length !== 1) return null;
  const [p] = matches;
  const valid = (source, path) =>
    source?.url === "https://api.github.com" + path &&
    Number.isFinite(Date.parse(source.observedAt));
  if (
    p.method !== method ||
    !p.step ||
    !trial.rationale.releaseVerification?.jobs?.some(
      (j) => j.tests && j.url === p.job,
    ) ||
    !valid(
      p.run,
      endpoint(trial.addonId) + "/actions/runs/" + p.job.split("/").at(-3),
    ) ||
    !workflowPath.test(p.workflow?.path) ||
    !p.suite?.path ||
    direct.exec(p.command)?.[1] !== p.suite.path ||
    ![p.workflow, p.suite].every(
      (c) =>
        /^[a-f0-9]{40}$/.test(c.sha) &&
        valid(c.source, contentPath(trial, c.path)),
    ) ||
    ![p.suite.assertion, p.suite.failure].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ) ||
    p.suite.failure <= p.suite.assertion
  )
    return null;
  return {
    rating: 3,
    reason:
      "Successful revision-matched test command with an inventory assertion and failure exit in source. Coverage, release gating and in-game behavior unverified.",
    evidence: p,
  };
}

if (import.meta.main && process.argv[2] === "--collect") {
  const [path, out] = process.argv.slice(3);
  assert.ok(path && out, "Expected --collect <trial.json> <new-evidence.json>");
  const input = JSON.parse(await readFile(path, "utf8"));
  const started = Date.now();
  const get = githubRequests({
    fetcher: fetch,
    clock: () => new Date(),
    token: process.env.GITHUB_TOKEN,
  });
  let requests = 0;
  const evidence = await collectExecutableVerification(input, (...args) => {
    requests++;
    return get(...args);
  });
  await writeFile(out, JSON.stringify(evidence, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ requests, durationMs: Date.now() - started }));
} else if (import.meta.main) {
  const rows = compareBags().rows.map(({ addonId, trial, review }) => {
    const before = trial?.ratings.releaseVerification ?? null;
    const upgrade = trial && executableVerification(trial);
    return {
      addonId,
      before,
      after: upgrade?.rating ?? before,
      review: review.ratings.releaseVerification,
      upgrade,
    };
  });
  console.log(JSON.stringify(rows, null, 2));
}
