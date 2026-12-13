import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

const script = fileURLToPath(new URL("./check-commits.mjs", import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), "commit-history-"));
afterAll(() => rmSync(cwd, { recursive: true, force: true }));
// Do not inherit the working repository's Git variables from the commit hook.
const options = {
  cwd,
  encoding: "utf8",
  input: "",
  env: {
    PATH: process.env.PATH,
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.org",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.org",
  },
};
const git = (...args) => execFileSync("git", args, options).trim();
git("init", "--bare", "--quiet");
const tree = git("mktree");
const commit = (message, ...parents) =>
  git("commit-tree", tree, "-m", message, ...parents.flatMap((p) => ["-p", p]));
const check = (...range) =>
  spawnSync(process.execPath, [script, ...range], options);
const fork = commit("Legacy history");
const base = commit("Pre-policy change on main", fork);

it("checks only new commits across a diverged PR and a normal GitHub merge", () => {
  let head = fork;
  for (const message of [
    "feat: compare releases",
    "fix(catalog): recover bookmarks",
    "docs: explain evidence age",
    "chore: refresh catalog evidence",
    "chore: refresh grounded assessments",
    "chore(deps): bump astro",
    "build(deps-dev): bump vitest",
    "feat!: change the format",
    "fix(api)!: require an ID\n\nBREAKING CHANGE: supply the stable ID.",
  ])
    head = commit(message, head);
  expect(check(base, head).status).toBe(0);
  const updated = commit("Merge branch 'main' into work", head, base);
  const merged = commit(
    "Merge pull request #1 from example/work",
    base,
    updated,
  );
  expect(check(base, merged).status).toBe(0);
});

it("rejects invalid headers inside a merged branch, even with a valid tip", () => {
  let head = fork;
  const invalid = [];
  for (const message of [
    "Merge pull request #2",
    "unknown: new type",
    "fix(): empty scope",
    "feat:missing space",
    "docs: \nsecond line",
    "Bump astro",
  ]) {
    head = commit(message, head);
    invalid.push(head);
  }
  const updated = commit("Merge side branch into work", base, head);
  const result = check(base, commit("test: add coverage", updated));
  expect(result.status).toBe(1);
  for (const sha of invalid) expect(result.stderr).toContain(sha);
  expect(result.stderr).not.toContain(base);
});
