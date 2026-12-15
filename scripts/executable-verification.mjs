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

// Returns inside an unrelated function do not leave the suite or callback.
function canSkip(body) {
  return body.some(
    (stmt) =>
      ["ReturnStatement", "GotoStatement"].includes(stmt.type) ||
      (stmt.type !== "FunctionDeclaration" && canSkip(stmt.body ?? [])) ||
      stmt.clauses?.some((c) => canSkip(c.body)),
  );
}

// Count assignments and declarations across nested scopes too. A helper
// that is replaced, or a failure counter that can be reset, is ambiguous.
function inspectSuite(text) {
  const writes = new Map();
  const references = new Map();
  let exits = 0;
  const { body } = lua.parse(text, {
    luaVersion: "5.3",
    locations: true,
    ranges: true,
    comments: false,
    scope: true,
    onCreateNode(n) {
      if (n.type === "Identifier")
        references.set(n.name, (references.get(n.name) ?? 0) + 1);
      // Reading a length cannot leak the underlying table to a mutator.
      if (n.type === "UnaryExpression" && n.operator === "#" && n.argument.name)
        references.set(n.argument.name, references.get(n.argument.name) - 1);

      if (
        n.type === "CallExpression" &&
        n.base.base?.name === "os" &&
        n.base.identifier?.name === "exit"
      )
        exits++;
      const bound =
        n.type === "FunctionDeclaration"
          ? [n.identifier, ...n.parameters]
          : (n.variables ??
            (n.type === "ForNumericStatement" ? [n.variable] : []));
      for (const id of bound) {
        const key = id?.name ?? id?.base?.name;
        if (key) writes.set(key, (writes.get(key) ?? 0) + 1);
      }
    },
  });
  const code = (node) => text.slice(...node.range);
  const exit = body.at(-1);
  const match =
    exit &&
    /^if\s+(#?)(\w+)\s*>\s*0\s+then\s+os\.exit\(1\)\s+end$/.exec(code(exit));
  if (
    !match ||
    canSkip(body) ||
    exits !== 1 ||
    ["error", "pcall", "xpcall", "os"].some((k) => writes.has(k))
  )
    return null;
  const [, length, counter] = match;
  const declaration = body.find(
    (n) =>
      n.type === "LocalStatement" &&
      n.variables.some(
        (v, i) =>
          v.name === counter &&
          n.init[i] &&
          code(n.init[i]) === (length ? "{}" : "0"),
      ),
  );
  // Only the declaration and the append may reference a failure table
  // directly. Additional references could remove or clear failures.
  if (
    !declaration ||
    writes.get(counter) !== 2 ||
    (length && references.get(counter) !== 2)
  )
    return null;
  const compact = (node) => (node ? code(node).replace(/\s/g, "") : "");
  const helpers = new Map();
  const wrappers = new Set();
  for (const f of body.filter(
    (n) => n.type === "FunctionDeclaration" && n.isLocal,
  )) {
    const name = f.identifier.name;
    if (f.range[0] < declaration.range[0] || writes.get(name) !== 1) continue;
    const [first] = f.body;
    const [arg, expected] = f.parameters.map((p) => p.name);
    if (!arg || arg === expected) continue;
    const clause = first?.clauses?.[0];
    const condition = clause?.condition;
    const onFailure = clause?.body[0];
    if (
      f.body.length === 1 &&
      first.type === "IfStatement" &&
      first.clauses.length === 1 &&
      clause.body.length === 1
    ) {
      if (
        !length &&
        condition.operator === "not" &&
        condition.argument.name === arg &&
        compact(onFailure) === counter + "=" + counter + "+1"
      )
        helpers.set(name, "check");
      if (
        length &&
        expected &&
        condition.operator === "~=" &&
        condition.left.name === arg &&
        condition.right.name === expected &&
        onFailure.expression?.base?.name === "error"
      )
        helpers.set(name, "equal");
    }
    // A protected callback must record the error path in the collection
    // checked by the terminal exit. Intermediate checks run on success only.
    const call = first?.init?.[0];
    const ok = first?.variables?.[0]?.name;
    const [passed, failed] = f.body.at(-1)?.clauses ?? [];
    if (
      length &&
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
      compact(failed.body[0]) === counter + "[#" + counter + "+1]=" + arg
    )
      wrappers.add(name);
  }
  for (const { expression: call } of body) {
    if (!call?.base.isLocal) continue;
    const tests = length
      ? wrappers.has(call.base.name) &&
        call.arguments.length === 2 &&
        call.arguments[0].type === "StringLiteral"
        ? (call.arguments[1].body ?? [])
        : []
      : [{ expression: call }];
    if (length && canSkip(tests)) continue;
    for (const { expression: e } of tests) {
      if (
        e?.type !== "CallExpression" ||
        !e.base.isLocal ||
        !helpers.has(e.base.name)
      )
        continue;
      const [first, second] = e.arguments;
      const comparison = helpers.get(e.base.name) === "check";
      if (comparison && first?.operator !== "==") continue;
      const invoke = comparison ? first.left : first;
      const expected = comparison ? first.right : second;
      if (
        !["NumericLiteral", "BooleanLiteral"].includes(expected?.type) ||
        invoke?.type !== "CallExpression" ||
        invoke.base.type !== "MemberExpression"
      )
        continue;
      const field = invoke.base.identifier.name.replace(
        /([a-z])([A-Z])/g,
        "$1 $2",
      );
      if (/\b(?:bags?|inventory|backpack|reagent slots?)\b/i.test(field))
        return { assertion: e.loc.start.line, failure: exit.loc.start.line };
    }
  }
  return null;
}

function evidenceKey(trial, p) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        trial.inputKey,
        p.job,
        p.step,
        p.command,
        p.workflow.path,
        p.workflow.sha,
        p.suite.sha,
        p.suite.assertion,
        p.suite.failure,
      ]),
    )
    .digest("hex");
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
        proofs.push({ ...proof, inputDigest: evidenceKey(trial, proof) });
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
    p.suite.failure <= p.suite.assertion ||
    p.inputDigest !== evidenceKey(trial, p)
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
