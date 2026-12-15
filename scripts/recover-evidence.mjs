// Both publishers share one concurrency group. Recover before either can
// advance main, and never check out a branch based on its name alone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { githubRequests } from "./collect-evidence.mjs";

const publishers = [
  {
    branch: "automation/grounded-assessment",
    workflow: "grounded-assessment",
    artifact: "grounded-assessment-candidate",
    folders: [["evidence/grounded/", /^refresh-[a-zA-Z0-9-]+\.json$/]],
  },
  {
    branch: "automation/inventory-evidence",
    workflow: "evidence-refresh",
    artifact: "evidence-candidate",
    folders: [
      ["evidence/", /^snapshots\/inventory-[a-zA-Z0-9.-]+\.json$/],
      ["evidence/discovery/", /^github-topics-[a-zA-Z0-9-]+\.json$/],
    ],
  },
];

function checkFiles(git, folders, base, head) {
  const changes = new Set(
    git("diff", "--no-renames", "--name-status", base, head).split("\n"),
  );
  for (const [dir, pattern] of folders) {
    const pointer = dir + "published.json";
    if (!changes.delete("M\t" + pointer)) continue;
    const { snapshot } = JSON.parse(
      git("cat-file", "blob", head + ":" + pointer),
    );
    assert.ok(
      typeof snapshot === "string" &&
        pattern.test(snapshot) &&
        changes.delete("A\t" + dir + snapshot),
      "Unexpected data pointer",
    );
    for (const path of [pointer, dir + snapshot])
      assert.ok(
        git("ls-tree", head, "--", path).startsWith("100644 blob "),
        "Non-regular data file",
      );
  }
  assert.equal(changes.size, 0, "Unexpected data scope");
}

async function proveRun(read, repo, id, publisher, runId, base, head) {
  const path = "/repos/" + repo + "/actions/runs/" + runId;
  const run = await read(path);
  assert.ok(
    String(run.id) === runId &&
      run.run_attempt === 1 &&
      run.repository.id === id &&
      run.head_repository.id === id &&
      run.head_branch === "main" &&
      run.head_sha === base &&
      run.path === ".github/workflows/" + publisher.workflow + ".yml" &&
      ["schedule", "workflow_dispatch"].includes(run.event) &&
      run.status === "completed" &&
      ["failure", "cancelled", "timed_out"].includes(run.conclusion),
    "Unverified publisher run",
  );
  const data = await read(path + "/artifacts");
  const a = data.artifacts[0];
  assert.ok(
    data.total_count === 1 &&
      data.artifacts.length === 1 &&
      a.expired === false &&
      a.workflow_run.id === run.id &&
      a.workflow_run.repository_id === id &&
      a.workflow_run.head_sha === base &&
      a.name === publisher.artifact + "-" + head,
    "Missing or mismatched publication artifact",
  );
  const jobs = await read(path + "/jobs");
  const steps = jobs.jobs[0].steps;
  assert.ok(
    jobs.total_count === 1 &&
      jobs.jobs.length === 1 &&
      steps.some(
        (s) =>
          s.name === "Prepare candidate artifact" && s.conclusion === "success",
      ) &&
      steps.some(
        (s) =>
          s.name === "Publish through required verification" &&
          ["failure", "cancelled", "timed_out"].includes(s.conclusion),
      ),
    "Publisher did not reach protected publication",
  );
  return Date.parse(run.created_at);
}

// An open PR search alone misses operator-closed candidates. Require both
// an empty commit association and history covering the entire run window.
function checkHistory(gh, repo, branch, head, started) {
  assert.ok(Number.isFinite(started), "Missing publisher run date");
  const root = "repos/" + repo;
  const associated = gh("api", root + "/commits/" + head + "/pulls");
  assert.ok(
    Array.isArray(associated) && !associated.length,
    "Commit already has PR history",
  );
  const recent = gh(
    "api",
    root + "/pulls?state=all&sort=updated&direction=desc&per_page=30",
    "--jq",
    "map({ref:.head.ref,head:.head.sha,updated:.updated_at})",
  );
  assert.ok(Array.isArray(recent), "Missing PR history");
  let prior = Infinity;
  for (const pr of recent) {
    const time = Date.parse(pr.updated);
    assert.ok(
      time <= prior &&
        typeof pr.ref === "string" &&
        pr.ref &&
        /^[a-f0-9]{40}$/.test(pr.head),
      "Invalid PR history",
    );
    assert.ok(
      pr.head !== head && (pr.ref !== branch || time < started),
      "Branch already has PR activity",
    );
    prior = time;
  }
  assert.ok(prior < started, "Incomplete PR history since publisher run");
}

export async function recover(repo, id, command, read, workflowRef) {
  const git = (...args) => command("git", ...args);
  const gh = (...args) => JSON.parse(command("gh", ...args));
  const pending = publishers.flatMap((p) =>
    gh(
      "pr",
      "list",
      "--head",
      p.branch,
      "--state",
      "open",
      "--json",
      "number,isCrossRepository",
    )
      .filter((pr) => pr.isCrossRepository !== true)
      .map(({ number }) => ({ number, p })),
  );
  const site = "https://github.com/" + repo;
  const url = (n) => site + "/pull/" + n;
  const branchUrl = (p) => site + "/tree/" + p.branch;
  const base = git("rev-parse", "HEAD");
  const fetchRef = (branch) =>
    git("fetch", "--no-tags", "--depth=2", "origin", "refs/heads/" + branch);
  async function proveCandidate(p, head) {
    fetchRef(p.branch);
    assert.ok(
      git("rev-parse", "FETCH_HEAD") === head &&
        git("rev-parse", "FETCH_HEAD^@") === base,
      "Branch or parent changed",
    );
    const runId = git("log", "-1", "--format=%b", head).match(
      /^Publisher-Run: ([1-9]\d*)$/,
    )?.[1];
    assert.ok(runId, "No original publisher identifier");
    const started = await proveRun(read, repo, id, p, runId, base, head);
    checkFiles(git, p.folders, base, head);
    return started;
  }
  const remote = () =>
    git(
      "ls-remote",
      "--refs",
      "origin",
      "refs/heads/main",
      ...publishers.map((p) => "refs/heads/" + p.branch),
    );
  if (!pending.length) {
    const original = remote();
    const refs = new Map(
      original.split("\n").map((line) => line.split("\t").reverse()),
    );
    const active = publishers.find(
      (p) =>
        workflowRef ===
        repo + "/.github/workflows/" + p.workflow + ".yml@refs/heads/main",
    );
    for (const p of publishers) {
      const head = refs.get("refs/heads/" + p.branch);
      if (!head) continue;
      try {
        assert.ok(
          refs.get("refs/heads/main") === base && /^[a-f0-9]{40}$/.test(head),
          "Check current main and branch",
        );
        const { status } = gh(
          "api",
          "repos/" + repo + "/compare/" + head + "..." + base,
          "--jq",
          "{status}",
        );
        if (status === "ahead" || status === "identical") continue;
        assert.equal(status, "behind", "Branch diverged from main");
        const started = await proveCandidate(p, head);
        checkHistory(gh, repo, p.branch, head, started);
        pending.push({ p, head, original });
      } catch (error) {
        const message = `Inspect ${branchUrl(p)} and its original run before retrying. ${error.message}`;
        if (!active || active === p) throw new Error(message, { cause: error });
        console.warn(message);
      }
    }
    if (!pending.length) return;
  }
  assert.equal(
    pending.length,
    1,
    "Inspect competing publications " +
      pending.map((x) => (x.number ? url(x.number) : branchUrl(x.p))).join(" "),
  );
  let [{ number, p, head: orphan, original }] = pending;
  try {
    const user = gh("api", "user").id;
    assert.ok(
      Number.isSafeInteger(user) && user > 0,
      "Unknown publication identity",
    );
    if (orphan) {
      assert.equal(
        remote(),
        original,
        "Remote head changed before PR creation",
      );
      number = gh(
        "api",
        "repos/" + repo + "/pulls",
        "--method",
        "POST",
        "-f",
        "base=main",
        "-f",
        "head=" + p.branch,
        "-f",
        "title=chore: resume " + p.workflow + " publication",
        "-f",
        `body=Interrupted publisher candidate ${orphan}. Required verify check must pass.`,
      ).number;
    }
    assert.ok(Number.isSafeInteger(number) && number > 0);
    const pr = gh("api", "repos/" + repo + "/pulls/" + number);
    const head = pr.head.sha;
    assert.ok(
      (!orphan || orphan === head) &&
        pr.user.id === user &&
        pr.number === number &&
        pr.draft === false &&
        pr.state === "open" &&
        pr.commits === 1 &&
        pr.base.ref === "main" &&
        pr.base.sha === base &&
        pr.head.ref === p.branch &&
        pr.base.repo.id === id &&
        pr.head.repo.id === id &&
        /^[a-f0-9]{40}$/.test(head),
      "Wrong publisher, branch, head or base",
    );
    if (!orphan) await proveCandidate(p, head);
    git("switch", "--detach", head);
    command("bash", "scripts/merge-verified-evidence", url(number));
    fetchRef("main");
    assert.ok(
      git("rev-parse", "FETCH_HEAD^@") === base + "\n" + head &&
        git("rev-parse", "FETCH_HEAD^{tree}") ===
          git("rev-parse", head + "^{tree}"),
      "Check merged result before collecting",
    );
    git("switch", "--detach", "FETCH_HEAD");
  } catch (error) {
    throw new Error(
      "Inspect publication " +
        (number ? url(number) : branchUrl(p)) +
        " before retrying. " +
        error.message,
      { cause: error },
    );
  }
}

if (import.meta.main && process.env.GH_TOKEN) {
  const request = githubRequests({ fetcher: fetch, clock: () => new Date() });
  await recover(
    process.env.GITHUB_REPOSITORY,
    Number(process.env.GITHUB_REPOSITORY_ID),
    (tool, ...args) =>
      execFileSync(tool, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      }).trim(),
    async (path) => (await request(path)).value,
    process.env.GITHUB_WORKFLOW_REF,
  );
}
