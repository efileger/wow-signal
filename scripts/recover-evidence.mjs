// Both publishers share one concurrency group. Recover before either can
// advance main, and never check out a branch based on its name alone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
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

// Only fixed guidance and GitHub links belong in the job summary. API
// errors, commit messages, PR text and workflow output are untrusted.
const advice = {
  recovered: "Recovered and verified the merge. Check the main Delivery run.",
  stale:
    "Stale or unproven base. Compare the parent and trigger with main before any fresh collection.",
  rejected:
    "Changes requested. Resolve the review with the maintainer before proceeding.",
  authority:
    "Missing authority. Have a maintainer check the publisher identity and renew access if needed.",
  conflict:
    "Conflicting publication data. Compare the original run, diff and PR history with the remote refs.",
  history:
    "Prior PR activity. Inspect reviews and closed PRs with the maintainer before proceeding.",
  metadata:
    "Missing metadata or incomplete history. Check access and retention before retrying.",
  expired:
    "Expired artifact. Preserve the candidate and request a fresh reviewed collection.",
  create: "PR creation uncertain. Check whether the PR opened before retrying.",
  gate: "Protected publication unconfirmed. Inspect reviews, required checks and merge status before retrying.",
  merged:
    "Merge result unconfirmed. Check main and Delivery before collecting.",
};

class RecoveryStop extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

function diagnosis(error) {
  if (error instanceof RecoveryStop) return error.reason;
  if (error instanceof assert.AssertionError) return "conflict";
  return "metadata";
}

function requireBase(actual, base) {
  if (!actual) throw new RecoveryStop("metadata", "Missing base");
  if (actual !== base)
    throw new RecoveryStop(
      "stale",
      "Branch parent changed or publisher run base differs",
    );
}

function runUrl(repo) {
  const id = process.env.GITHUB_RUN_ID;
  return (
    "https://github.com/" +
    repo +
    "/actions" +
    (/^[1-9]\d*$/.test(id) ? "/runs/" + id : "")
  );
}

function writeSummary(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n\n");
}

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

async function proveRun(request, repo, id, publisher, runId, base, head) {
  // The provider adapter also uses assertions for failed HTTP reads.
  async function read(url) {
    try {
      return await request(url);
    } catch {
      throw new RecoveryStop("metadata", "Publisher metadata inaccessible");
    }
  }
  const path = "/repos/" + repo + "/actions/runs/" + runId;
  const run = await read(path);
  requireBase(run.head_sha, base);
  assert.ok(
    String(run.id) === runId &&
      run.run_attempt === 1 &&
      run.repository.id === id &&
      run.head_repository.id === id &&
      run.head_branch === "main" &&
      run.path === ".github/workflows/" + publisher.workflow + ".yml" &&
      ["schedule", "workflow_dispatch"].includes(run.event) &&
      run.status === "completed" &&
      ["failure", "cancelled", "timed_out"].includes(run.conclusion),
    "Unverified publisher run",
  );
  const data = await read(path + "/artifacts");
  const a = data.artifacts[0];
  if (!a) throw new RecoveryStop("metadata", "Missing publication artifact");
  if (a.expired === true)
    throw new RecoveryStop("expired", "Expired publication artifact");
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
  assert.ok(
    Number.isFinite(started),
    new RecoveryStop("metadata", "Missing publisher run date"),
  );
  const root = "repos/" + repo;
  const associated = gh("api", root + "/commits/" + head + "/pulls");
  assert.ok(
    Array.isArray(associated),
    new RecoveryStop("metadata", "Missing PR associations"),
  );
  assert.ok(
    !associated.length,
    new RecoveryStop("history", "Commit already has PR history"),
  );
  const recent = gh(
    "api",
    root + "/pulls?state=all&sort=updated&direction=desc&per_page=30",
    "--jq",
    "map({ref:.head.ref,head:.head.sha,updated:.updated_at})",
  );
  assert.ok(
    Array.isArray(recent),
    new RecoveryStop("metadata", "Missing PR history"),
  );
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
      new RecoveryStop("history", "Branch already has PR activity"),
    );
    prior = time;
  }
  assert.ok(
    prior < started,
    new RecoveryStop("metadata", "Incomplete PR history since publisher run"),
  );
}

export async function recover(
  repo,
  id,
  command,
  read,
  workflowRef,
  report = writeSummary,
) {
  const site = "https://github.com/" + repo;
  const guide = ` [Recovery steps](${site}/blob/main/docs/architecture/refresh.md#when-recovery-stops)`;
  const notify = (reason, target, warning = false) => {
    const prefix = warning ? "Other publisher warning. " : "";
    const message = `${prefix}${advice[reason]} ${target}`;
    report(reason === "recovered" ? message : message + guide);
  };
  const git = (...args) => command("git", ...args);
  const gh = (...args) => JSON.parse(command("gh", ...args));
  const openPRs = () =>
    publishers.flatMap((p) =>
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
  const url = (n) => site + "/pull/" + n;
  const branchUrl = (p) => site + "/tree/" + p.branch;
  const target = (p, n) =>
    Number.isSafeInteger(n) && n > 0 ? url(n) : branchUrl(p);
  const fetchRef = (branch) =>
    git("fetch", "--no-tags", "--depth=2", "origin", "refs/heads/" + branch);
  async function proveCandidate(p, head) {
    fetchRef(p.branch);
    assert.equal(git("rev-parse", "FETCH_HEAD"), head, "Branch head changed");
    requireBase(git("rev-parse", "FETCH_HEAD^@"), base);
    const runId = git("log", "-1", "--format=%b", head).match(
      /^Publisher-Run: ([1-9]\d*)$/,
    )?.[1];
    assert.ok(
      runId,
      new RecoveryStop("metadata", "No original publisher identifier"),
    );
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
  let pending, base, original;
  try {
    pending = openPRs();
    base = git("rev-parse", "HEAD");
    if (!pending.length) original = remote();
  } catch (error) {
    notify(diagnosis(error), runUrl(repo));
    throw error;
  }
  if (!pending.length) {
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
        requireBase(refs.get("refs/heads/main"), base);
        assert.ok(/^[a-f0-9]{40}$/.test(head), "Check current branch");
        const { status } = gh(
          "api",
          "repos/" + repo + "/compare/" + head + "..." + base,
          "--jq",
          "{status}",
        );
        if (status === "ahead" || status === "identical") continue;
        if (status === "diverged")
          throw new RecoveryStop("stale", "Branch diverged from main");
        assert.equal(status, "behind", "Unexpected branch status");
        const started = await proveCandidate(p, head);
        checkHistory(gh, repo, p.branch, head, started);
        pending.push({ p, head });
      } catch (error) {
        notify(diagnosis(error), branchUrl(p), active && active !== p);
        const message = `Inspect ${branchUrl(p)} and its original run before retrying. ${error.message}`;
        if (!active || active === p) throw new Error(message, { cause: error });
      }
    }
    if (!pending.length) return;
  }
  if (pending.length !== 1) {
    const links = pending.map(({ p, number }) => target(p, number)).join(" ");
    notify("conflict", links);
    throw new Error("Inspect competing publications " + links);
  }
  let [{ number, p, head: orphan }] = pending;
  let uncertain;
  try {
    const user = gh("api", "user").id;
    assert.ok(
      Number.isSafeInteger(user) && user > 0,
      new RecoveryStop("authority", "Unknown publication identity"),
    );
    if (orphan) {
      assert.equal(
        remote(),
        original,
        "Remote head changed before PR creation",
      );
      uncertain = "create";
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
    uncertain = undefined;
    const path = "repos/" + repo + "/pulls/" + number;
    const pr = gh("api", path);
    const head = pr.head.sha;
    requireBase(pr.base.sha, base);
    assert.ok(
      (!orphan || orphan === head) &&
        pr.user.id === user &&
        pr.number === number &&
        pr.draft === false &&
        pr.state === "open" &&
        pr.commits === 1 &&
        pr.base.ref === "main" &&
        pr.head.ref === p.branch &&
        pr.base.repo.id === id &&
        pr.head.repo.id === id &&
        /^[a-f0-9]{40}$/.test(head),
      "Wrong publisher, branch, head or base",
    );
    if (!orphan) await proveCandidate(p, head);
    // A non-mandatory review can still record a human objection. This
    // bounded, point-in-time check can only stop recovery. Never infer
    // approval from a later review or assume a full page is complete.
    const reviews = gh(
      "api",
      path + "/reviews?per_page=100",
      "--jq",
      'if type == "array" then map(.state) else null end',
    );
    if (!Array.isArray(reviews) || reviews.length >= 100)
      throw new RecoveryStop("metadata", "Incomplete review history");
    if (reviews.includes("CHANGES_REQUESTED"))
      throw new RecoveryStop("rejected", "Changes requested");
    assert.ok(
      reviews.every((state) => ["APPROVED", "COMMENTED"].includes(state)),
      new RecoveryStop("history", "Ambiguous review history"),
    );
    git("switch", "--detach", head);
    uncertain = "gate";
    command("bash", "scripts/merge-verified-evidence", url(number));
    uncertain = "merged";
    fetchRef("main");
    assert.ok(
      git("rev-parse", "FETCH_HEAD^@") === base + "\n" + head &&
        git("rev-parse", "FETCH_HEAD^{tree}") ===
          git("rev-parse", head + "^{tree}"),
      "Check merged result before collecting",
    );
    git("switch", "--detach", "FETCH_HEAD");
  } catch (error) {
    notify(uncertain ?? diagnosis(error), target(p, number));
    throw new Error(
      "Inspect publication " +
        target(p, number) +
        " before retrying. " +
        error.message,
      { cause: error },
    );
  }
  notify("recovered", url(number));
}

if (import.meta.main && !process.env.GH_TOKEN) {
  if (process.env.GITHUB_REPOSITORY)
    writeSummary(
      advice.authority + " " + runUrl(process.env.GITHUB_REPOSITORY),
    );
} else if (import.meta.main) {
  const request = githubRequests({ fetcher: fetch, clock: () => new Date() });
  await recover(
    process.env.GITHUB_REPOSITORY,
    Number(process.env.GITHUB_REPOSITORY_ID),
    (tool, ...args) => {
      try {
        return execFileSync(tool, args, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", tool === "gh" ? "pipe" : "inherit"],
        }).trim();
      } catch (error) {
        if (
          tool === "gh" &&
          (error.status === 4 || /HTTP 401\b/.test(error.stderr))
        )
          throw new RecoveryStop(
            "authority",
            "Publisher authentication failed",
          );
        throw error;
      }
    },
    async (path) => (await request(path)).value,
    process.env.GITHUB_WORKFLOW_REF,
  ).catch(() => {
    console.error("Publication recovery stopped. See the job summary.");
    process.exitCode = 1;
  });
}
