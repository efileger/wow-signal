import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recover } from "./recover-evidence.mjs";

// A real repository and a controlled publisher. No live push, checkout
// of third-party code, or GitHub merge.
function fixture(cleanup, grounded = true, extra = false) {
  const dir = mkdtempSync(join(tmpdir(), "publisher-"));
  cleanup(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  git("init", "--quiet", "-b", "main");
  git("config", "user.email", "publisher@example.invalid");
  git("config", "user.name", "test");
  git("remote", "add", "origin", dir);
  const branch = grounded
    ? "automation/grounded-assessment"
    : "automation/inventory-evidence";
  const folder = grounded ? "evidence/grounded" : "evidence/discovery";
  const file = grounded ? "refresh-2026.json" : "github-topics-2026.json";
  const write = (p, t) => writeFileSync(join(dir, p), t);
  mkdirSync(join(dir, folder), { recursive: true });
  const pointer = folder + "/published.json";
  write(pointer, "{}");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  git("switch", "-qc", branch);
  write(pointer, JSON.stringify({ snapshot: file }));
  write(folder + "/" + file, "{}");
  if (extra) write("other", "mistake");
  git("add", ".");
  git("commit", "-qm", "chore: refresh", "-m", "Publisher-Run: 31");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  const pr = {
    number: 19,
    state: "open",
    draft: false,
    user: { id: 10 },
    commits: 1,
    base: { ref: "main", sha: base, repo: { id: 12 } },
    head: { ref: branch, sha: head, repo: { id: 12 } },
  };
  const run = {
    id: 31,
    head_sha: base,
    head_branch: "main",
    status: "completed",
    conclusion: "failure",
    event: "schedule",
    run_attempt: 1,
    repository: { id: 12 },
    head_repository: { id: 12 },
    path:
      ".github/workflows/" +
      (grounded ? "grounded-assessment" : "evidence-refresh") +
      ".yml",
  };
  const artifact = {
    name:
      (grounded ? "grounded-assessment-candidate" : "evidence-candidate") +
      "-" +
      head,
    expired: false,
    workflow_run: { id: 31, head_sha: base, repository_id: 12 },
  };
  const state = { pr, run, artifact, merges: 0, blocked: false, open: true };
  const command = (tool, ...args) => {
    if (tool === "git") return git(...args);
    if (tool === "bash") {
      expect(args).toEqual([
        "scripts/merge-verified-evidence",
        "https://github.com/example/test/pull/19",
      ]);
      expect(git("rev-parse", "HEAD")).toBe(head);
      if (state.blocked) throw new Error("unsuccessful verify");
      state.merges++;
      const merge = git(
        "commit-tree",
        head + "^{tree}",
        "-p",
        base,
        "-p",
        head,
        "-m",
        "merge",
      );
      git("update-ref", "refs/heads/main", merge);
      state.open = false;
      return "";
    }
    expect(tool).toBe("gh");
    if (args[0] === "pr")
      return JSON.stringify(
        state.open && (state.competing || args.includes(branch))
          ? [{ number: 19, isCrossRepository: false }]
          : [],
      );
    if (args[1] === "user") return '{"id":10}';
    expect(args[1]).toBe("repos/example/test/pulls/19");
    return JSON.stringify(pr);
  };
  const read = async (path) => {
    const root = "/repos/example/test/actions/runs/31";
    if (state.metadataFailure) throw new Error("inaccessible");
    if (path === root) return run;
    if (path === root + "/artifacts")
      return { total_count: 1, artifacts: [artifact] };
    expect(path).toBe(root + "/jobs");
    return {
      total_count: 1,
      jobs: [
        {
          steps: [
            {
              name: "Prepare candidate artifact",
              conclusion: state.prepare ?? "success",
            },
            {
              name: "Publish through required verification",
              conclusion: "failure",
            },
          ],
        },
      ],
    };
  };
  return {
    state,
    git,
    invoke: () => recover("example/test", 12, command, read),
  };
}

for (const grounded of [true, false])
  it(
    "resumes one checked candidate before collecting again " + grounded,
    async ({ onTestFinished }) => {
      const { state, git, invoke } = fixture(onTestFinished, grounded);
      await invoke();
      expect(git("rev-parse", "HEAD")).toBe(git("rev-parse", "main"));
      expect(git("rev-parse", "HEAD^2")).toBe(state.pr.head.sha);
      await invoke();
      expect(state.merges).toBe(1);
    },
  );

it("leaves unrelated changes intact and never retries rejected checks", async ({
  onTestFinished,
}) => {
  for (const extra of [true, false]) {
    const { state, invoke } = fixture(onTestFinished, true, extra);
    state.blocked = !extra;
    await expect(invoke()).rejects.toThrow(extra ? /data|scope/ : /verify/);
    expect(state.merges).toBe(0);
  }
});

it("rejects stale, ambiguous, unverified and non-publisher candidates before checkout", async ({
  onTestFinished,
}) => {
  const { state, git, invoke } = fixture(onTestFinished);
  const initial = globalThis.structuredClone(state);
  for (const change of [
    (s) => (s.pr.draft = true),
    (s) => (s.pr.commits = 2),
    (s) => s.pr.user.id++,
    (s) => s.pr.head.repo.id++,
    (s) => (s.pr.base.sha = "c".repeat(40)),
    (s) => (s.pr.head.sha = "c".repeat(40)),
    (s) => s.run.head_repository.id++,
    (s) => (s.run.head_sha = "a".repeat(40)),
    (s) => (s.run.event = "pull_request"),
    (s) => (s.run.path = ".github/workflows/other.yml"),
    (s) => s.run.run_attempt++,
    (s) => (s.run.head_branch = "topic"),
    (s) => (s.artifact.expired = true),
    (s) => (s.artifact.name = "grounded-assessment-candidate"),
    (s) => s.artifact.workflow_run.id++,
  ]) {
    change(state);
    await expect(invoke()).rejects.toThrow(/pull\/19/);
    expect(state.merges).toBe(0);
    expect(git("rev-parse", "HEAD")).toEqual(initial.pr.base.sha);
    for (const k of ["run", "pr", "artifact"]) {
      for (const [prop, v] of Object.entries(initial[k]))
        state[k][prop] = globalThis.structuredClone(v);
    }
  }
});

it("does not adopt competing branches or proceed without replay metadata", async ({
  onTestFinished,
}) => {
  const { state, invoke, git } = fixture(onTestFinished, false);
  state.competing = true;
  await expect(invoke()).rejects.toThrow(/competing/);
  state.competing = false;
  state.metadataFailure = true;
  await expect(invoke()).rejects.toThrow(/inaccessible/);
  state.metadataFailure = false;
  state.prepare = "skipped";
  await expect(invoke()).rejects.toThrow(/protected publication/);
  expect(state.merges).toBe(0);
  expect(git("rev-parse", "HEAD")).toBe(state.pr.base.sha);
});
