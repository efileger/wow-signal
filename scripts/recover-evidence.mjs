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
}

export async function recover(repo, id, command, read) {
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
  if (!pending.length) return;
  const url = (n) => "https://github.com/" + repo + "/pull/" + n;
  assert.equal(
    pending.length,
    1,
    "Inspect competing publications " +
      pending.map((x) => url(x.number)).join(" "),
  );
  const [{ number, p }] = pending;
  assert.ok(Number.isSafeInteger(number) && number > 0);
  try {
    const pr = gh("api", "repos/" + repo + "/pulls/" + number);
    const base = git("rev-parse", "HEAD");
    const head = pr.head.sha;
    const user = gh("api", "user").id;
    assert.ok(
      Number.isSafeInteger(user) &&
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
    const fetchRef = (branch) =>
      git("fetch", "--no-tags", "--depth=2", "origin", "refs/heads/" + branch);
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
    await proveRun(read, repo, id, p, runId, base, head);
    checkFiles(git, p.folders, base, head);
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
        url(number) +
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
  );
}
