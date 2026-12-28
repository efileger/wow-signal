import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { githubRequests } from "./collect-evidence.mjs";
import { collectGroundedEvidence } from "./collect-grounded-evidence.mjs";
import {
  assessGroundedEvidence,
  evidencePaths,
  isGitObjectId,
} from "./grounded-assessment.mjs";

// Bound the operation to the reviewed pilot cohort, existing manifest paths
// and public stable repository identities. New projects still require review.
export async function refreshGroundedEvidence(previous, request, selectedIds) {
  const priorAssessment = assessGroundedEvidence(previous);
  const ids = selectedIds ?? previous.entries.map(({ addonId }) => addonId);
  assert.ok(
    new Set(ids).size === ids.length &&
      ids.every((id) => previous.entries.some(({ addonId }) => addonId === id)),
    "Select only distinct projects from the pinned cohort",
  );
  let requests = 0;
  const get = async (...args) => {
    requests++;
    return request(...args);
  };
  const entries = [];
  const changed = [];
  const collectionExceptions = [];
  for (const entry of previous.entries) {
    if (!ids.includes(entry.addonId)) {
      entries.push(entry);
      continue;
    }
    // Resolve public identity by numeric ID so renamed/transferred repositories
    // need no redirects, and cannot silently be replaced by an old-name owner.
    const repo = await get(`/repositories/${entry.addonId.split(":")[1]}`);
    assert.ok(
      repo.value?.visibility === "public" &&
        repo.value.private === false &&
        `github:${repo.value.id}` === entry.addonId,
      "Grounded refresh requires the same public repository identity",
    );
    const identity = {
      ...entry,
      repository: repo.value.full_name,
      repositorySource: repo.source,
    };
    evidencePaths(identity);
    const path = `/repos/${identity.repository}`;
    const release = await get(`${path}/releases/latest`, true);
    // A confirmed absence is not a malformed or failed provider request.
    // Keep prior historical evidence and continue checking the rest of the cohort.
    const retain = (reason) => {
      entries.push(entry);
      collectionExceptions.push({
        addonId: entry.addonId,
        reason,
        source: release.source,
      });
    };
    if (release.value === null) {
      retain("No latest stable release available; retained historical pin.");
      continue;
    }
    const { tag_name: tag, published_at: publishedAt, assets } = release.value;
    assert.ok(
      typeof tag === "string" &&
        tag.length > 0 &&
        release.value.draft === false &&
        release.value.prerelease === false &&
        Number.isFinite(Date.parse(publishedAt)) &&
        Array.isArray(assets) &&
        assets.every(({ name }) => typeof name === "string"),
      "Expected a published stable release",
    );
    const assetNames = assets
      .map(({ name }) => name)
      .filter((name) => name.toLowerCase().endsWith(".zip"))
      .sort();
    if (!assetNames.length) {
      retain(
        "Latest stable release has no ZIP asset; retained historical pin.",
      );
      continue;
    }
    const revision = await get(`${path}/commits/${encodeURIComponent(tag)}`);
    const sha = revision.value?.sha;
    assert.ok(isGitObjectId(sha), "Expected a full Git commit object ID");
    if (
      entry.repository === identity.repository &&
      entry.revision === sha &&
      entry.release.tag === tag &&
      entry.release.publishedAt === publishedAt &&
      isDeepStrictEqual([...entry.release.assetNames].sort(), assetNames)
    ) {
      entries.push(entry);
      continue;
    }
    // This manual path refreshes the known manifest directly, without
    // re-traversing a tree. Do not carry an old tree-selection proof forward.
    delete identity.manifestTree;
    const refreshed = await collectGroundedEvidence(
      [
        {
          ...identity,
          revision: sha,
          revisionSource: revision.source,
          release: { tag, publishedAt, assetNames, source: release.source },
        },
      ],
      get,
    );
    entries.push(refreshed.entries[0]);
    changed.push(entry.addonId);
  }
  const snapshot = { ...previous, entries };
  const assessment = assessGroundedEvidence(snapshot, priorAssessment);
  return { snapshot, assessment, changed, requests, collectionExceptions };
}

export async function prepareGroundedRefresh({
  directory,
  previous,
  request,
  selectedIds,
}) {
  const result = await refreshGroundedEvidence(previous, request, selectedIds);
  if (!result.changed.length) return { ...result, candidate: null };
  await mkdir(directory, { recursive: true });
  const candidate = join(directory, `grounded-${randomUUID()}.json`);
  const temporary = `${candidate}.tmp`;
  try {
    await writeFile(
      temporary,
      `${JSON.stringify(result.snapshot, null, 2)}\n`,
      {
        flag: "wx",
      },
    );
    await rename(temporary, candidate);
  } finally {
    await rm(temporary, { force: true });
  }
  return { ...result, candidate };
}

if (import.meta.main) {
  try {
    const [path, ...ids] = process.argv.slice(2);
    assert.ok(
      path,
      "Usage: node scripts/refresh-grounded.mjs <grounded-snapshot.json> [github:ID ...]",
    );
    const start = Date.now();
    const { candidate, requests, changed, assessment, collectionExceptions } =
      await prepareGroundedRefresh({
        directory: ".cache/assessment",
        previous: JSON.parse(await readFile(path, "utf8")),
        request: githubRequests({
          fetcher: fetch,
          clock: () => new Date(),
          token: process.env.GITHUB_TOKEN,
        }),
        selectedIds: ids.length ? ids : undefined,
      });
    console.log(
      JSON.stringify({
        candidate,
        requests,
        durationMs: Date.now() - start,
        changed,
        collectionExceptions,
        assessed: assessment.assessed,
        reused: assessment.reused,
        exceptions: assessment.assessments.flatMap(({ addonId, exceptions }) =>
          exceptions.length ? [{ addonId, exceptions }] : [],
        ),
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
