import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const [base, head] = process.argv.slice(2);
assert.ok(
  [base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha)),
  "Usage: node scripts/check-commits.mjs BASE_SHA HEAD_SHA",
);

// Git's %s folds the first paragraph. Use the actual first line, even when
// the next line could make an empty description look valid.
const fields = execFileSync(
  "git",
  ["log", "--no-merges", "-z", "--format=%H%x00%B", `${base}..${head}`, "--"],
  { encoding: "utf8" },
).split("\0");
const header =
  /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([a-z0-9]+(?:-[a-z0-9]+)*\))?!?: \S/;
for (let i = 0; i < fields.length - 1; i += 2) {
  const subject = fields[i + 1].split("\n", 1)[0];
  if (!header.test(subject)) {
    console.error(
      `${fields[i]} needs a Conventional Commit header (e.g. fix(catalog): restore links). See docs/architecture/delivery.md#commit-messages.`,
    );
    process.exitCode = 1;
  }
}
