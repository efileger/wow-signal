import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { expect, it, onTestFinished } from "vitest";

const { steps } = parse(
  readFileSync(".github/workflows/evidence-refresh.yml", "utf8"),
).jobs.refresh;

it.each([true, false])(
  "isolates failed discovery after inventory replay (changed=%s)",
  (changed) => {
    const cwd = mkdtempSync(join(tmpdir(), "evidence-workflow-"));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const env = {
      PATH: process.env.PATH,
      RUNNER_TEMP: cwd,
      GITHUB_RUN_ID: "31",
      GITHUB_STEP_SUMMARY: join(cwd, "summary"),
      GITHUB_OUTPUT: join(cwd, "output"),
    };
    writeFileSync(env.GITHUB_OUTPUT, "");
    const git = (...args) =>
      execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    const read = (path) => readFileSync(join(cwd, path), "utf8");
    cpSync("evidence", join(cwd, "evidence"), { recursive: true });
    git("init", "-q");
    git("add", "evidence");
    git(
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-qm",
      "baseline",
    );
    const base = git("rev-parse", "HEAD");
    mkdirSync(join(cwd, "scripts"));
    // Replay the published inputs without contacting GitHub.
    writeFileSync(
      join(cwd, "scripts/refresh-published.mjs"),
      `
    import { refreshPublished } from "${new URL("./refresh-published.mjs", import.meta.url)}";
    console.log(JSON.stringify(await refreshPublished({
      collect: async ({previous}) => ${changed} ? {
        ...previous, collectedAt: new Date(Date.parse(previous.collectedAt) + 1000).toISOString()
      } : previous
    })));
  `,
    );
    writeFileSync(
      join(cwd, "scripts/refresh-discovery-published.mjs"),
      `
    import { writeFileSync } from "node:fs";
    writeFileSync("evidence/discovery/published.json", "partial");
    console.log(JSON.stringify({updated: true}));
    process.exitCode = 1;
  `,
    );
    const run = (step, status, extra = {}) => {
      const result = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
        cwd,
        env: { ...env, ...extra },
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(status);
    };
    const [recovery, inventory, discovery, candidate, upload, publish, report] =
      steps.slice(2);
    expect(recovery.run).toBe("node scripts/recover-evidence.mjs");
    expect(inventory["continue-on-error"]).toBeFalsy();
    run(inventory, 0);
    run(discovery, 1);
    expect(discovery["continue-on-error"]).toBe(true);
    expect(candidate.env.DISCOVERY).toBe("${{ steps.discovery.outcome }}");
    run(candidate, 0, { DISCOVERY: "failure" });
    expect(git("diff", base, "--", "evidence/discovery")).toBe("");
    expect(upload.if).toBe("steps.candidate.outputs.updated == 'true'");
    expect(publish.if).toBe(upload.if);
    if (changed) {
      expect(read("output")).toContain("updated=true");
      const { snapshot } = JSON.parse(read("candidate/published.json"));
      expect(JSON.parse(read("candidate/refresh.json"))).toMatchObject({
        updated: true,
        snapshot,
      });
      expect(read("candidate/" + snapshot)).toBe(read("evidence/" + snapshot));
      expect(readdirSync(join(cwd, "candidate")).sort()).toEqual([
        "published.json",
        "refresh.json",
        "snapshots",
      ]);
      expect(git("log", "-1", "--format=%b")).toBe("Publisher-Run: 31");
      expect(read("output")).toContain("head=" + git("rev-parse", "HEAD"));
      expect(upload.with.name).toBe(
        "evidence-candidate-${{ steps.candidate.outputs.head }}",
      );
      expect(git("diff", "--name-only", base, "HEAD").split("\n")).toEqual([
        "evidence/published.json",
        "evidence/" + snapshot,
      ]);
    } else {
      expect(git("rev-parse", "HEAD")).toBe(base);
      expect(read("output")).not.toContain("updated=true");
      expect(readdirSync(cwd)).not.toContain("candidate");
      expect(git("diff", "--cached", "--name-only")).toBe("");
    }
    expect(report.if).toBe("always() && steps.discovery.outcome == 'failure'");
    run(report, 1);
    expect(read("summary")).toContain("Discovery failed");
    expect(read("summary")).toContain(
      changed ? "Inventory updated" : "Inventory unchanged",
    );
  },
);
