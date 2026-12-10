import { Buffer } from "node:buffer";
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { refreshPublishedGrounded } from "./refresh-grounded-published.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

let directory;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function prepare() {
  directory = await mkdtemp(join(tmpdir(), "published-grounded-"));
  const name = "pilot-2026-11-29.json";
  const snapshot = join(directory, name);
  await cp(new URL(`../evidence/grounded/${name}`, import.meta.url), snapshot);
  const original = await readFile(snapshot, "utf8");
  const previous = JSON.parse(original);
  const pointer = join(directory, "published.json");
  const checkedAt = new Date(
    Math.max(
      ...previous.entries.map((entry) =>
        Date.parse(entry.revisionSource.observedAt),
      ),
    ),
  ).toISOString();
  const published = { snapshot: name, checkedAt, refreshDays: 1 };
  await writeFile(pointer, JSON.stringify(published));
  const due = Date.parse(checkedAt) + 86_400_000;
  return { previous, original, published, pointer, snapshot, due };
}

function provider(
  previous,
  due,
  { changedId, failPath, releaseUnavailableId, noZipId } = {},
) {
  const paths = [];
  const changedSha = "c".repeat(40);
  const request = async (path, optional) => {
    paths.push(path);
    if (failPath?.(path)) throw Error("429 controlled provider failure");
    const entry = previous.entries.find(
      (entry) =>
        path === `/repositories/${entry.addonId.split(":")[1]}` ||
        path.startsWith(`/repos/${entry.repository}/`),
    );
    expect(entry).toBeDefined();
    const base = `/repos/${entry.repository}`;
    const changed = entry.addonId === changedId;
    let value;
    if (path === `/repositories/${entry.addonId.split(":")[1]}`) {
      value = {
        id: Number(entry.addonId.split(":")[1]),
        full_name: entry.repository,
        visibility: "public",
        private: false,
      };
    } else if (path === `${base}/releases/latest`) {
      expect(optional).toBe(true);
      value =
        entry.addonId === releaseUnavailableId
          ? null
          : {
              tag_name: changed ? "v-next" : entry.release.tag,
              published_at: changed
                ? new Date(due).toISOString()
                : entry.release.publishedAt,
              assets:
                entry.addonId === noZipId
                  ? [{ name: "release.txt" }]
                  : entry.release.assetNames.map((name) => ({ name })),
              draft: false,
              prerelease: false,
            };
    } else if (
      path.startsWith(`${base}/commits/`) &&
      !path.includes("check-runs")
    ) {
      value = { sha: changed ? changedSha : entry.revision };
    } else {
      expect(optional).toBe(true);
      expect(path).toContain(changedSha);
      if (path.includes("/contents/")) value = null;
      else if (path.includes("/readme?"))
        value = {
          encoding: "base64",
          content: Buffer.from("Shopping list.").toString("base64"),
        };
      else if (path.includes("/check-runs"))
        value = { total_count: 0, check_runs: [] };
      else throw Error("Unexpected provider request");
    }
    return {
      value,
      source: {
        url: `https://api.github.com${path}`,
        observedAt: new Date(due).toISOString(),
      },
    };
  };
  return { request, paths };
}

it("runs only when due, checking unchanged pins once without inventing new assessment dates", async () => {
  const { previous, pointer, published, original, snapshot, due } =
    await prepare();
  const { request, paths } = provider(previous, due);
  expect(
    await refreshPublishedGrounded({
      directory,
      request,
      now: () => Date.parse(published.checkedAt),
    }),
  ).toMatchObject({ updated: false, requests: 0 });
  expect(paths).toHaveLength(0);
  const checked = await refreshPublishedGrounded({
    directory,
    request,
    now: () => due,
  });
  expect(checked).toMatchObject({
    updated: true,
    requests: previous.entries.length * 3,
    changed: [],
    assessed: 0,
    reused: previous.entries.length,
  });
  expect(JSON.parse(await readFile(pointer, "utf8"))).toEqual({
    ...published,
    checkedAt: new Date(due).toISOString(),
  });
  expect(await readFile(snapshot, "utf8")).toEqual(original);
  expect(await readdir(directory)).toHaveLength(2);
  expect(
    await refreshPublishedGrounded({ directory, request, now: () => due }),
  ).toMatchObject({ updated: false, requests: 0 });
  expect(paths).toHaveLength(previous.entries.length * 3);
});

it("preserves the complete last-good inputs on a partial failure, then publishes an exact selective replay on recovery", async () => {
  const { previous, pointer, published, original, snapshot, due } =
    await prepare();
  const changedId = previous.entries.find(
    ({ name }) => name === "SkillUp Forever",
  ).addonId;
  const run = (options) =>
    refreshPublishedGrounded({
      directory,
      request: provider(previous, due, { changedId, ...options }).request,
      now: () => due,
    });
  await expect(
    run({ failPath: (path) => path.includes("/check-runs") }),
  ).rejects.toThrow(/429/);
  expect(JSON.parse(await readFile(pointer, "utf8"))).toEqual(published);
  expect(await readFile(snapshot, "utf8")).toEqual(original);
  expect(await readdir(directory)).toHaveLength(2);
  const recovered = await run({});
  expect(recovered).toMatchObject({
    updated: true,
    requests: previous.entries.length * 3 + 3,
    changed: [changedId],
    assessed: 1,
    reused: previous.entries.length - 1,
  });
  expect(recovered.snapshot).not.toBe(published.snapshot);
  const current = JSON.parse(
    await readFile(join(directory, recovered.snapshot), "utf8"),
  );
  const replay = assessGroundedEvidence(current);
  expect(replay.assessments).toHaveLength(previous.entries.length);
  expect(
    replay.assessments.find(({ addonId }) => addonId === changedId),
  ).toMatchObject({
    revision: "c".repeat(40),
    compatibility: { status: "unknown" },
    score: null,
  });
  expect(
    current.entries.filter(({ addonId }) => addonId !== changedId),
  ).toEqual(previous.entries.filter(({ addonId }) => addonId !== changedId));
  expect(await readFile(snapshot, "utf8")).toEqual(original);
  expect(JSON.parse(await readFile(pointer, "utf8"))).toEqual({
    ...published,
    snapshot: recovered.snapshot,
    checkedAt: new Date(due).toISOString(),
  });
});

it("retains the prior historical pins for confirmed missing releases or ZIP assets and publishes other completed changes", async () => {
  const { previous, pointer, published, original, snapshot, due } =
    await prepare();
  const [missing, noZip, changed] = previous.entries;
  const { request, paths } = provider(previous, due, {
    releaseUnavailableId: missing.addonId,
    noZipId: noZip.addonId,
    changedId: changed.addonId,
  });
  const recovered = await refreshPublishedGrounded({
    directory,
    request,
    now: () => due,
  });
  expect(recovered).toMatchObject({
    updated: true,
    requests: previous.entries.length * 3 + 1,
    changed: [changed.addonId],
    assessed: 1,
    reused: previous.entries.length - 1,
    collectionExceptions: [
      {
        addonId: missing.addonId,
        reason: "No latest stable release available; retained historical pin.",
        source: {
          url: `https://api.github.com/repos/${missing.repository}/releases/latest`,
        },
      },
      {
        addonId: noZip.addonId,
        reason:
          "Latest stable release has no ZIP asset; retained historical pin.",
        source: {
          url: `https://api.github.com/repos/${noZip.repository}/releases/latest`,
        },
      },
    ],
  });
  for (const entry of [missing, noZip]) {
    expect(
      paths.filter((path) => path.startsWith(`/repos/${entry.repository}/`)),
    ).toEqual([`/repos/${entry.repository}/releases/latest`]);
  }
  const current = JSON.parse(
    await readFile(join(directory, recovered.snapshot), "utf8"),
  );
  expect(
    current.entries.filter(({ addonId }) => addonId !== changed.addonId),
  ).toEqual(
    previous.entries.filter(({ addonId }) => addonId !== changed.addonId),
  );
  expect(await readFile(snapshot, "utf8")).toEqual(original);
  expect(JSON.parse(await readFile(pointer, "utf8"))).toEqual({
    ...published,
    snapshot: recovered.snapshot,
    checkedAt: new Date(due).toISOString(),
  });
});
