import { Buffer } from "node:buffer";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import pilot from "../evidence/grounded/pilot-2026-11-29.json" with { type: "json" };
import {
  prepareGroundedRefresh,
  refreshGroundedEvidence,
} from "./refresh-grounded.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

const target = pilot.entries.find(({ name }) => name === "SkillUp Forever");
const identityPath = `/repositories/${target.addonId.split(":")[1]}`;
const changedSha = "b".repeat(40);
const date = "2026-11-30T15:00:00Z";

function provider({
  changed = false,
  nextSha = changedSha,
  visibility = "public",
  repository = target.repository,
  fail,
} = {}) {
  const base = `/repos/${repository}`;
  const paths = [];
  const request = async (path, optional = false) => {
    paths.push(path);
    if (fail?.(path)) throw Error("Provider unavailable");
    let value;
    if (path === identityPath)
      value = {
        visibility,
        private: visibility !== "public",
        id: Number(target.addonId.split(":")[1]),
        full_name: repository,
      };
    else if (path === `${base}/releases/latest`)
      value = {
        tag_name: changed ? "v-next" : target.release.tag,
        published_at: changed ? date : target.release.publishedAt,
        assets: changed
          ? [{ name: "SkillUpForever-next.zip" }]
          : target.release.assetNames.map((name) => ({ name })),
        draft: false,
        prerelease: false,
      };
    else if (
      path.startsWith(`${base}/commits/`) &&
      !path.includes("check-runs")
    )
      value = { sha: changed ? nextSha : target.revision };
    else {
      expect(optional).toBe(true);
      // Missing manifest is deliberately unknown; a README claim is not a score.
      if (path.includes("/contents/")) value = null;
      else if (path.includes("/readme?"))
        value = {
          encoding: "base64",
          content: Buffer.from("A shopping list.").toString("base64"),
        };
      else if (path.includes("/check-runs"))
        value = { total_count: 0, check_runs: [] };
      else throw Error("Unexpected provider request");
    }
    return {
      value,
      source: { url: `https://api.github.com${path}`, observedAt: date },
    };
  };
  return { request, paths };
}

describe("release-specific grounded refresh", () => {
  it("checks the selected release without refetching immutable evidence or dating a new assessment", async () => {
    const { request, paths } = provider();
    const refreshed = await refreshGroundedEvidence(pilot, request, [
      target.addonId,
    ]);
    expect(paths).toHaveLength(3);
    expect(refreshed.snapshot).toEqual(pilot);
    expect(refreshed.changed).toEqual([]);
    expect(refreshed.assessment.assessed).toBe(0);
    expect(refreshed.assessment.reused).toBe(4);
    expect(refreshed.assessment.assessments).toEqual(
      assessGroundedEvidence(pilot).assessments,
    );
  });

  it.each([changedSha, "b".repeat(64)])(
    "collects and reassesses only a changed released revision %s and preserves untouched pins",
    async (nextSha) => {
      const { request, paths } = provider({ changed: true, nextSha });
      const refreshed = await refreshGroundedEvidence(pilot, request, [
        target.addonId,
      ]);
      expect(paths).toHaveLength(6);
      expect(paths.slice(3).every((path) => path.includes(nextSha))).toBe(true);
      expect(refreshed.changed).toEqual([target.addonId]);
      expect(refreshed.assessment.assessed).toBe(1);
      expect(refreshed.assessment.reused).toBe(3);
      expect(
        refreshed.snapshot.entries.filter(
          ({ addonId }) => addonId !== target.addonId,
        ),
      ).toEqual(
        pilot.entries.filter(({ addonId }) => addonId !== target.addonId),
      );
      const assessment = refreshed.assessment.assessments.find(
        ({ addonId }) => addonId === target.addonId,
      );
      expect(assessment).toMatchObject({
        revision: nextSha,
        assessedAt: date,
        score: null,
        eligibility: "unknown",
        compatibility: { status: "unknown" },
      });
      expect(assessGroundedEvidence(refreshed.snapshot).assessments).toEqual(
        refreshed.assessment.assessments,
      );
    },
  );

  it("re-pins a renamed repository to the same stable identity without following redirects", async () => {
    const repository = "new-owner/skillup-forever";
    const { request, paths } = provider({ repository });
    const refreshed = await refreshGroundedEvidence(pilot, request, [
      target.addonId,
    ]);
    expect(paths[0]).toBe(identityPath);
    expect(
      paths.slice(1).every((path) => path.startsWith(`/repos/${repository}/`)),
    ).toBe(true);
    expect(paths).toHaveLength(6);
    expect(refreshed.changed).toEqual([target.addonId]);
    const entry = refreshed.snapshot.entries.find(
      ({ addonId }) => addonId === target.addonId,
    );
    expect(entry).toMatchObject({
      addonId: target.addonId,
      repository,
      revision: target.revision,
    });
    expect(entry.repositorySource.url).toBe(
      `https://api.github.com${identityPath}`,
    );
    expect(entry.manifest.source.url).toContain(`/repos/${repository}/`);
    expect(target.repository).not.toBe(repository);
  });

  it("rejects private or unreviewed identities before reading the release", async () => {
    const { request, paths } = provider({ visibility: "private" });
    await expect(
      refreshGroundedEvidence(pilot, request, [target.addonId]),
    ).rejects.toThrow(/same public/);
    expect(paths).toEqual([identityPath]);
    await expect(
      refreshGroundedEvidence(pilot, request, ["github:0"]),
    ).rejects.toThrow(/pinned cohort/);
    expect(paths).toHaveLength(1);
  });

  it("writes a replayable candidate only on complete successful changed collection", async () => {
    const directory = await mkdtemp(join(tmpdir(), "grounded-refresh-"));
    const run = (options) =>
      prepareGroundedRefresh({
        directory,
        previous: pilot,
        request: provider(options).request,
        selectedIds: [target.addonId],
      });
    try {
      expect((await run({})).candidate).toBeNull();
      await expect(
        run({ changed: true, fail: (path) => path.includes("/check-runs") }),
      ).rejects.toThrow(/unavailable/);
      expect(await readdir(directory)).toEqual([]);
      const result = await run({ changed: true });
      expect(JSON.parse(await readFile(result.candidate, "utf8"))).toEqual(
        result.snapshot,
      );
      expect(await readdir(directory)).toHaveLength(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
