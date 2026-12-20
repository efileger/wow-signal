import { it, expect, onTestFinished as afterTest } from "vitest";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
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
    created_at: "2026-04-01T00:00:00Z",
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
  const state = {
    pr,
    run,
    artifact,
    merges: 0,
    blocked: false,
    open: true,
    creates: 0,
    history: [{ updated: "2026-03-31T00:00:00Z", ref: branch, head: base }],
    associated: [],
    calls: [],
    reports: [],
    reviews: [],
    workflow: "example/test/" + run.path + "@refs/heads/main",
  };
  const command = (tool, ...args) => {
    state.calls.push([tool, ...args]);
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
      if (state.advance) advanceMain();
      return "";
    }
    expect(tool).toBe("gh");
    if (args[1] === "repos/example/test/pulls") {
      expect(args).toContain("POST");
      expect(args).toContain("base=main");
      expect(args).toContain("head=" + branch);
      state.creates++;
      state.open = true;
      if (state.interrupted) throw new Error("response unavailable");
      return JSON.stringify({ number: 19 });
    }
    if (args[1]?.startsWith("repos/example/test/compare/")) {
      expect(args[1]).toBe(
        "repos/example/test/compare/" +
          git("rev-parse", branch) +
          "..." +
          git("rev-parse", "HEAD"),
      );
      return JSON.stringify({
        status: state.status ?? (state.merges ? "ahead" : "behind"),
      });
    }
    if (args[1] === "repos/example/test/commits/" + head + "/pulls")
      return JSON.stringify(state.associated);
    if (
      args[1] ===
      "repos/example/test/pulls?state=all&sort=updated&direction=desc&per_page=30"
    ) {
      if (state.race) git("update-ref", "refs/heads/" + state.race, base);
      return JSON.stringify(state.history);
    }
    if (args[1] === "repos/example/test/pulls/19/reviews?per_page=100") {
      if (state.reviewFailure) throw new Error("private-error-detail");
      expect(args[2]).toBe("--jq");
      return execFileSync("jq", [args[3]], {
        encoding: "utf8",
        input: JSON.stringify(
          Array.isArray(state.reviews)
            ? state.reviews.map((state) => ({ state }))
            : state.reviews,
        ),
      });
    }
    if (args[0] === "pr")
      return JSON.stringify(
        state.open && (state.competing || args.includes(branch))
          ? [
              {
                number: state.listNumber ?? 19,
                isCrossRepository: state.fork ?? false,
              },
            ]
          : [],
      );
    if (args[1] === "user") return state.noUser ? "{}" : '{"id":10}';
    expect(args[1]).toBe("repos/example/test/pulls/19");
    return JSON.stringify(pr);
  };
  const read = async (path) => {
    const root = "/repos/example/test/actions/runs/" + run.id;
    if (state.metadataFailure) assert.fail("inaccessible");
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
  function advanceMain() {
    const next = git(
      "commit-tree",
      "main^{tree}",
      "-p",
      "main",
      "-m",
      "unrelated update",
    );
    git("update-ref", "refs/heads/main", next);
    pr.base.sha = next;
    if (!state.merges) state.status = "diverged";
  }
  return {
    state,
    git,
    advanceMain,
    write,
    folder,
    invoke: () =>
      recover("example/test", 12, command, read, state.workflow, (message) =>
        state.reports.push(message),
      ),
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
      expect(state.reports[0]).toMatch(/Recovered.*pull\/19/);
      expect(
        state.calls.filter(([, , path]) => path?.includes("/reviews?")),
      ).toHaveLength(1);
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
    state.reviews = ["COMMENTED", "APPROVED"];
    await expect(invoke()).rejects.toThrow(extra ? /data|scope/ : /verify/);
    expect(state.merges).toBe(0);
  }
});

for (const grounded of [true, false])
  it(
    "recovers after a local push interrupted before PR creation " + grounded,
    async ({ onTestFinished }) => {
      const { state, git, invoke } = fixture(onTestFinished, grounded);
      state.open = false;
      const { ref, sha } = state.pr.head;
      git("branch", "-m", ref, "candidate");
      await invoke();
      expect(
        state.calls
          .filter(([tool]) => tool === "gh")
          .map(([, cmd, op]) => [cmd, op]),
      ).toEqual([
        ["pr", "list"],
        ["pr", "list"],
      ]);
      expect(state.calls.filter(([, cmd]) => cmd === "ls-remote")).toHaveLength(
        1,
      );
      // origin is the disposable repository itself. Stop immediately after push.
      git("push", "--quiet", "origin", "candidate:refs/heads/" + ref);
      await invoke();
      expect(git("rev-parse", "HEAD^2")).toBe(sha);
      expect(git("rev-parse", "HEAD^{tree}")).toBe(
        git("rev-parse", sha + "^{tree}"),
      );
      await invoke();
      expect([state.creates, state.merges]).toEqual([1, 1]);
    },
  );

it.each([
  ["expired artifact", (s) => (s.artifact.expired = true)],
  ["unavailable run metadata", (s) => (s.metadataFailure = true)],
  ["wrong run base", (s) => (s.run.head_sha = "c".repeat(40))],
  ["missing run date", (s) => (s.run.created_at = undefined)],
  ["unknown publisher", (s) => (s.noUser = true)],
  ["diverged branch", (s) => (s.status = "diverged")],
  ["missing commit associations", (s) => (s.associated = null)],
  ["closed associated PR", (s) => (s.associated = [{ state: "closed" }])],
  ["empty history", (s) => (s.history = [])],
  ["missing update date", (s) => (s.history[0].updated = null)],
  ["previous PR head", (s) => (s.history[0].head = s.pr.head.sha)],
  [
    "recent activity on the branch",
    (s) =>
      s.history.unshift({
        updated: s.run.created_at,
        ref: s.pr.head.ref,
        head: s.pr.base.sha,
      }),
  ],
  [
    "truncated history",
    (s) =>
      (s.history = Array(30).fill({
        updated: s.run.created_at,
        ref: "other",
        head: s.pr.base.sha,
      })),
  ],
  ["changed remote head", (s) => (s.race = s.pr.head.ref)],
])("leaves the branch for inspection on %s", async (_, change) => {
  const { state, git, invoke } = fixture(afterTest);
  state.open = false;
  change(state);
  await expect(invoke()).rejects.toThrow(
    /tree\/automation\/grounded-assessment/,
  );
  expect([state.creates, state.merges]).toEqual([0, 0]);
  expect(git("rev-parse", "HEAD")).toBe(state.pr.base.sha);
});

it("checks the pushed commit's real parent before creating a PR", async ({
  onTestFinished,
}) => {
  const { state, git, invoke } = fixture(onTestFinished);
  state.open = false;
  git("switch", "-q", state.pr.head.ref);
  git("commit", "--allow-empty", "-qm", "extra", "-m", "Publisher-Run: 31");
  git("switch", "-q", "main");
  await expect(invoke()).rejects.toThrow(/parent changed/);
  expect([state.creates, state.merges]).toEqual([0, 0]);
});

it("does not retry an uncertain create and can resume its open PR later", async ({
  onTestFinished,
}) => {
  const { state, invoke } = fixture(onTestFinished);
  state.open = false;
  state.interrupted = true;
  await expect(invoke()).rejects.toThrow(/response unavailable/);
  expect([state.creates, state.merges]).toEqual([1, 0]);
  expect(state.reports[0]).toMatch(/creation uncertain.*tree\/automation/);
  await invoke();
  expect([state.creates, state.merges]).toEqual([1, 1]);
});

it("preserves unrelated data and lets the other publisher collect", async ({
  onTestFinished,
}) => {
  const { state, git, invoke } = fixture(onTestFinished, true, true);
  state.open = false;
  await expect(invoke()).rejects.toThrow(/scope/);
  state.workflow =
    "example/test/.github/workflows/evidence-refresh.yml@refs/heads/main";
  await invoke();
  expect([state.creates, state.merges]).toEqual([0, 0]);
  expect(git("rev-parse", state.pr.head.ref)).toBe(state.pr.head.sha);
});

it("stops on changed PR metadata or unsuccessful verification after creation", async ({
  onTestFinished,
}) => {
  for (const blocked of [true, false]) {
    const { state, git, invoke } = fixture(onTestFinished);
    state.open = false;
    state.blocked = blocked;
    if (!blocked) state.pr.head.sha = "c".repeat(40);
    await expect(invoke()).rejects.toThrow(blocked ? /verify/ : /head/);
    expect([state.creates, state.merges]).toEqual([1, 0]);
    expect(git("rev-parse", "main")).toBe(state.pr.base.sha);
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

for (const grounded of [true, false]) {
  it.each([true, false])(
    "preserves a stale " +
      (grounded ? "grounded" : "inventory") +
      " candidate across two days (open=%s)",
    async (open) => {
      const { state, invoke, advanceMain, git } = fixture(afterTest, grounded);
      state.open = open;
      advanceMain();
      const own = state.workflow;
      const other = grounded ? "evidence-refresh" : "grounded-assessment";
      for (let day = 1; day <= 2; day++) {
        state.workflow = own;
        await expect(invoke()).rejects.toThrow();
        state.workflow =
          "example/test/.github/workflows/" + other + ".yml@refs/heads/main";
        if (open) await expect(invoke()).rejects.toThrow();
        else await invoke();
      }
      expect(state.reports).toHaveLength(4);
      expect(
        state.reports.filter((line) =>
          line.startsWith("Other publisher warning"),
        ),
      ).toHaveLength(open ? 0 : 2);
      for (const report of state.reports) {
        expect(report).toContain("Stale");
        expect(report).toContain(
          open ? "/pull/19" : "/tree/" + state.pr.head.ref,
        );
      }
      expect([state.creates, state.merges]).toEqual([0, 0]);
      expect(git("rev-parse", state.pr.head.ref)).toBe(state.pr.head.sha);
      expect(git("rev-parse", "HEAD")).toBe(state.pr.base.sha);
    },
  );

  it(
    "stops collection if main advances after recovery " + grounded,
    async () => {
      const { state, invoke, git } = fixture(afterTest, grounded);
      state.advance = true;
      await expect(invoke()).rejects.toThrow(/merged result/);
      expect(state.reports[0]).toContain("Merge result");
      git("switch", "-q", "--detach", "main");
      await invoke();
      expect(state.merges).toBe(1);
    },
  );

  it(
    "blocks a second interruption whose trigger predates the recovered parent " +
      grounded,
    async () => {
      const { state, invoke, git, write, folder } = fixture(
        afterTest,
        grounded,
      );
      await invoke();
      const merged = git("rev-parse", "HEAD");
      const snapshot = grounded
        ? "refresh-2027.json"
        : "github-topics-2027.json";
      write(folder + "/published.json", JSON.stringify({ snapshot }));
      write(folder + "/" + snapshot, "{}");
      git("add", ".");
      git("commit", "-qm", "chore: refresh", "-m", "Publisher-Run: 32");
      const head = git("rev-parse", "HEAD");
      git("update-ref", "refs/heads/" + state.pr.head.ref, head);
      git("switch", "-q", "--detach", "main");
      state.open = true;
      state.pr.base.sha = merged;
      state.pr.head.sha = head;
      state.run.id = state.artifact.workflow_run.id = 32;
      state.artifact.name = state.artifact.name.replace(/[a-f0-9]{40}$/, head);
      await expect(invoke()).rejects.toThrow(/publisher run/);
      expect(state.reports.at(-1)).toContain("Stale");
      expect(git("rev-parse", "main")).toBe(merged);
      expect(state.merges).toBe(1);
    },
  );
}

it.each([
  ["Expired", (s) => (s.artifact.expired = true)],
  ["Missing authority", (s) => (s.noUser = true)],
  ["Conflicting", (s) => s.pr.user.id++],
  ["Conflicting", (s) => (s.pr.head.sha = "b".repeat(40))],
  ["Conflicting", (s) => (s.artifact.name = "private-error-detail")],
  ["Missing metadata", (s) => (s.metadataFailure = true)],
  ["Missing metadata", (s) => (s.reviewFailure = true)],
  ["Missing metadata", (s) => (s.reviews = Array(100).fill("APPROVED"))],
  ["Missing metadata", (s) => (s.reviews = {})],
  ["Prior PR activity", (s) => (s.reviews = ["DISMISSED"])],
  ["Changes requested", (s) => (s.reviews = ["CHANGES_REQUESTED", "APPROVED"])],
])(
  "reports %s safely and keeps the exact candidate",
  async (reason, change) => {
    const { state, invoke, git } = fixture(afterTest);
    change(state);
    await expect(invoke()).rejects.toThrow();
    expect(state.reports[0]).toContain(reason);
    expect(state.reports[0]).toContain(
      "https://github.com/example/test/pull/19",
    );
    expect(state.reports[0]).not.toContain("private-error-detail");
    expect(state.merges).toBe(0);
    expect(git("rev-parse", "HEAD")).toBe(state.pr.base.sha);
  },
);

it("never links untrusted PR references or adopts a fork", async () => {
  const { state, invoke } = fixture(afterTest);
  state.listNumber = "19\n[spoof](https://example.invalid)";
  await expect(invoke()).rejects.toThrow();
  expect(state.reports[0]).toContain("/tree/" + state.pr.head.ref);
  expect(state.reports[0]).not.toContain("spoof");
  state.fork = true;
  state.associated = [{ state: "closed" }];
  await expect(invoke()).rejects.toThrow(/PR history/);
  expect(state.reports[1]).toContain("Prior PR activity");
  expect([state.merges, state.creates]).toEqual([0, 0]);
});

it.each([false, true])(
  "reports missing authority (credential supplied=%s)",
  (supplied) => {
    const dir = mkdtempSync(join(tmpdir(), "publication-"));
    afterTest(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "summary");
    writeFileSync(
      join(dir, "gh"),
      '#!/bin/sh\necho "HTTP 401 $GH_TOKEN" >&2\nexit 1\n',
      { mode: 0o700 },
    );
    const result = spawnSync(
      process.execPath,
      ["scripts/recover-evidence.mjs"],
      {
        env: {
          PATH: dir,
          GH_TOKEN: supplied ? "private-error-detail" : "",
          GITHUB_STEP_SUMMARY: path,
          GITHUB_REPOSITORY: "example/test",
          GITHUB_RUN_ID: "91",
        },
      },
    );
    // No configured identity retains the existing artifact-only path.
    expect(result.status).toBe(supplied ? 1 : 0);
    const summary = readFileSync(path, "utf8");
    expect(summary).toMatch(/Missing authority.*actions\/runs\/91/);
    expect(summary + result.stdout + result.stderr).not.toContain(
      "private-error-detail",
    );
  },
);
