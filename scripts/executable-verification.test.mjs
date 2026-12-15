import { expect, it } from "vitest";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };
import { evaluateBags } from "./bag-assessment.mjs";
import {
  collectExecutableVerification,
  executableVerification,
} from "./executable-verification.mjs";

const pin = sample.entries.find((p) =>
  p.checks.value.runs.some((r) =>
    sample.jobs[r.url]?.successfulSteps.includes("Scenario tests"),
  ),
);
const snapshot = { ...sample, entries: [pin] };
const [trial] = evaluateBags(snapshot);
const workflow = `on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - name: Install Lua 5.4
        run: sudo apt-get update && sudo apt-get install -y lua5.4
      - name: Scenario tests
        run: lua5.4 tests/run.lua`;
const suite = `local mock = require("client")
local failures = 0
local function check(ok) if not ok then failures = failures + 1 end end
check(mock.openBag() == true)
if failures > 0 then os.exit(1) end`;

async function collect(yaml = workflow, lua = suite, overrides = {}) {
  return collectExecutableVerification(snapshot, async (path) => {
    const source = {
      url: "https://api.github.com" + path,
      observedAt: "2026-12-15T18:30:00Z",
    };
    const id = Number(pin.addonId.slice(7));
    if (path.includes("/actions/runs/")) {
      const repository = { id, private: false, full_name: pin.repository };
      return {
        source,
        value: {
          id: Number(path.split("/").at(-1)),
          event: "push",
          repository,
          head_repository: repository,
          head_sha: pin.revision,
          status: "completed",
          conclusion: "success",
          run_attempt: 1,
          path: ".github/workflows/tests.yml",
          ...overrides,
        },
      };
    }
    const name = path.split("/contents/")[1].split("?")[0];
    const body = name === "tests/run.lua" ? lua : yaml;
    const bytes = Buffer.from(body);
    const sha = createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes)
      .digest("hex");
    return {
      source,
      value: {
        path: name,
        sha,
        type: "file",
        size: bytes.length,
        encoding: "base64",
        content: bytes.toString("base64"),
      },
    };
  });
}

it("corroborates direct inventory tests, bound to the successful job and pin", async () => {
  const evidence = await collect();
  expect(executableVerification(trial, evidence)).toMatchObject({ rating: 3 });
  expect(
    executableVerification({ ...trial, revision: "f".repeat(40) }, evidence),
  ).toBeNull();
  expect(
    executableVerification({ ...trial, addonId: "github:321" }, evidence),
  ).toBeNull();
  expect(
    executableVerification({ ...trial, rationale: {} }, evidence),
  ).toBeNull();
});
it("rejects an ignored failure, checkout override, unrelated suite, dead text and stale run", async () => {
  for (const evidence of [
    await collect(
      workflow.replace(
        "        run: lua",
        "        continue-on-error: true\n        run: lua",
      ),
    ),
    await collect(workflow + " || true"),
    await collect(
      workflow.replace("lua5.4 tests/run.lua", "echo 'lua5.4 tests/run.lua'"),
    ),
    await collect(
      workflow.replace("runs-on:", "continue-on-error: true\n    runs-on:"),
    ),
    await collect(workflow.replace("tests/run.lua", "tests/../run.lua")),
    await collect(workflow.replace("@v7", "@v7\n        with: {ref: other}")),
    await collect(workflow, suite.replace("openBag", "openWindow")),
    await collect(
      workflow,
      suite
        .replace("check(mock", "goto skip; check(mock")
        .replace("if failures", "::skip:: if failures"),
    ),
    await collect(
      workflow,
      suite.replace(
        "check(mock",
        "if not mock.available then return end; check(mock",
      ),
    ),
    await collect(
      workflow,
      suite.replace("check(mock", "do return end; check(mock"),
    ),
    await collect(
      workflow,
      suite
        .replace("local failures = 0", "")
        .replace("check(mock", "local failures = 0; check(mock"),
    ),
    await collect(workflow, suite.replace("openBag", "bagel")),
    await collect(workflow, suite.replace("openBag() == true", "openBag")),
    await collect(workflow, suite.replace("not ok", "notok")),
    await collect(
      workflow,
      suite.replace("failures + 1", "failures + 1; failures=0"),
    ),
    await collect(workflow, suite.replace("check(mock", "-- check(mock")),
    await collect(workflow, suite.replace("exit(1)", "exit(0)")),
    await collect(workflow, suite.replace("failures + 1", "failures + 0")),
    await collect(
      workflow,
      suite.replace("mock.openBag() == true", '"mock.openBag()"'),
    ),
    await collect(
      workflow,
      suite.replace("if failures", "failures = 0\nif failures"),
    ),
    await collect(
      workflow,
      suite.replace("check(mock", "os.exit(0)\ncheck(mock"),
    ),
    await collect(
      workflow,
      suite.replace("check(mock", "check = function() end\ncheck(mock"),
    ),
    await collect(workflow, suite, { head_sha: "e".repeat(40) }),
    await collect(workflow, suite, { event: "pull_request" }),
  ])
    expect(executableVerification(trial, evidence)).toBeNull();
});

it("replays a saved source citation only on its eligible test job", () => {
  const trials = evaluateBags(sample);
  const supported = trials.filter((t) => executableVerification(t));
  expect(supported.map((t) => t.addonId)).toEqual([pin.addonId]);
  const { evidence: p } = executableVerification(trial);
  expect(p.suite.assertion).toBe(135);
  expect(
    executableVerification(trial, [{ ...p, step: "Run tests" }]),
  ).toBeNull();
  const changed = globalThis.structuredClone(snapshot);
  const job = changed.jobs[p.job];
  job.successfulSteps[job.successfulSteps.indexOf(p.step)] = "Run tests";
  expect(executableVerification(evaluateBags(changed)[0])).toBeNull();
  expect(executableVerification(trial, [p, p])).toBeNull();
  expect(
    executableVerification(trial, [{ ...p, command: "echo tests/run.lua" }]),
  ).toBeNull();
  expect(
    executableVerification(trial, [{ ...p, run: p.workflow.source }]),
  ).toBeNull();
});
it("requires the protected callback to report failures", async () => {
  const protectedSuite = `local failures = {}
local function eq(x,y) if x ~= y then error("mismatch") end end
local function example(name,fn)
 local ok = pcall(fn)
 if ok then print(name) else failures[#failures+1] = name end
end
example("open",function() eq(client.openBag(),true) end)
if #failures > 0 then os.exit(1) end`;
  expect(
    executableVerification(trial, await collect(workflow, protectedSuite))
      ?.rating,
  ).toBe(3);
  for (const broken of [
    protectedSuite.replace("pcall(fn)", "pcall(print)"),
    protectedSuite.replace(
      "eq(client",
      "if not client.available then return end; eq(client",
    ),
    protectedSuite.replace("= name end", "= name; table.remove(failures) end"),
    protectedSuite.replace(
      "= name end",
      "= name; local alias=failures; wipe(alias) end",
    ),
    protectedSuite.replace("= name end", "= nil end"),
    protectedSuite.replace("= name end", "= name; failures={} end"),
    protectedSuite.replace("eq(client", "local eq=print; eq(client"),
    protectedSuite.replace("if ok", "ok=true; if ok"),
    protectedSuite.replace('example("open",', 'example("open",function() end,'),
  ])
    expect(
      executableVerification(trial, await collect(workflow, broken)),
    ).toBeNull();
});
