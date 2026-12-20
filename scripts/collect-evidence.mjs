import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import defaultPolicy from "../evidence/refresh-policy.json" with { type: "json" };

// Curated repository identities and manifest paths for the inventory cohort.
const cohort = [
  ["Bagnon", "Jaliborc/Bagnon", 905553, "Bagnon.toc"],
  ["BetterBags", "Cidan/BetterBags", 716469792, "BetterBags_Camelot.toc"],
  [
    "Bags Forever",
    "APGM82/BagsForever",
    1411699833,
    "BagsForever/BagsForever.toc",
  ],
  ["AKForeverBags", "ajkatz/AKForeverBags", 1379284941, "AKForeverBags.toc"],
  ["BagSmith", "Shweep8/bagsmith", 1448404926, "BagSmith/BagSmith.toc"],
  ["Baud Bag", "gsnerf/Baud-Bag", 77284675, "BaudBag.toc"],
  ["Baggins", "doadin/Baggins", 220860568, "Baggins.toc"],
  [
    "Bleakfiber’s Bags",
    "Bleakfiber/BleakfibersBags-Forever",
    1411053455,
    "BleakfibersBags-Forever/BleakfibersBags-Forever.toc",
  ],
  ["Warpee", "bdotqw/Warpee", 1351558104, "Warpee.toc"],
  ["Rummage", "SeanShaffer88/Rummage", 1432516620, "Rummage/Rummage.toc"],
  [
    "Simple Bag List",
    "lancem87/SimpleBagList",
    1457399136,
    "SimpleBagList.toc",
  ],
  [
    "AdiBagsForever",
    "CrobIT-Solution/AdiBagsForever",
    1453370109,
    "AdiBags_FE/AdiBags_FE_Camelot.toc",
  ],
];

export const inventoryManifestPaths = new Map(
  cohort.map(([, , id, path]) => ["github:" + id, path]),
);

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const isInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const isId = (value) => isInteger(value) && value > 0;
const isDate = (value) => isText(value) && Number.isFinite(Date.parse(value));

function checked(value, predicate, field, optional = false) {
  if (optional && value == null) return null;
  assert.ok(predicate(value), `Invalid ${field} from GitHub`);
  return value;
}

function releaseMetadata(releases) {
  checked(releases, Array.isArray, "releases");
  for (const release of releases) {
    checked(release, isRecord, "release");
    checked(
      release.draft,
      (value) => typeof value === "boolean",
      "release draft",
    );
    checked(
      release.prerelease,
      (value) => typeof value === "boolean",
      "release prerelease",
    );
  }
  const release = releases.find(
    ({ draft, prerelease }) => !draft && !prerelease,
  );
  if (!release) return null;
  const assets = checked(release.assets, Array.isArray, "release assets", true);
  return {
    id: checked(release.id, isId, "release ID"),
    tag: checked(release.tag_name, isText, "release tag"),
    publishedAt: checked(release.published_at, isDate, "release date", true),
    assets:
      assets?.flatMap((asset) => {
        checked(asset, isRecord, "asset");
        const name = checked(asset.name, isText, "asset name");
        if (!name.toLowerCase().endsWith(".zip")) return [];
        return [
          {
            id: checked(asset.id, isId, "asset ID"),
            name,
            downloads: checked(
              asset.download_count,
              isInteger,
              "asset downloads",
              true,
            ),
          },
        ];
      }) ?? null,
  };
}

function declaredInterfaces(file) {
  if (file === null) return null;
  checked(file, isRecord, "TOC file");
  if (file.encoding !== "base64" || !isText(file.content)) return null;
  const text = Buffer.from(file.content, "base64").toString("utf8");
  const declarations = [
    ...text.matchAll(
      /^\uFEFF?##[ \t]*Interface(?:-Forever)?:[ \t]*([^\r\n]*)/gim,
    ),
  ];
  const ids = declarations.flatMap((match) =>
    match[1].split(",").map((value) => value.trim()),
  );
  if (
    !ids.length ||
    ids.some((value) => !/^\d+$/.test(value) || !isId(Number(value)))
  )
    return null;
  return [...new Set(ids.map(Number))];
}

function workflowNames(files) {
  if (files === null) return null;
  checked(files, Array.isArray, "workflow directory");
  return files
    .flatMap((file) => {
      checked(file, isRecord, "workflow entry");
      const name = checked(file.name, isText, "workflow name");
      return file.type === "file" && /\.ya?ml$/i.test(name) ? [name] : [];
    })
    .sort();
}

// Bind an eligible HTTP 503 to its exact read. A message or a generic
// transient flag cannot establish this provider response.
const unavailableReads = new WeakMap();
export function isServiceUnavailable(error, path) {
  return typeof path === "string" && unavailableReads.get(error) === path;
}

export function githubRequests({ fetcher, clock, token }) {
  let rateLimitReset;
  return async (path, optional = false) => {
    assert.ok(
      !rateLimitReset,
      `GitHub rate limit reached; retry after reset (${rateLimitReset})`,
    );
    const url = `https://api.github.com${path}`;
    const signal = AbortSignal.timeout(15_000);
    const timedOut = (error) => signal.aborted && signal.reason === error;
    const response = await fetcher(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wow-signal-evidence",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: "error",
      signal,
    }).catch((cause) => {
      const error = new Error(`GitHub request failed for ${url}`, { cause });
      if (timedOut(cause)) error.transientGitHubRead = true;
      throw error;
    });
    const source = { url, observedAt: clock().toISOString() };
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining === "0") {
      rateLimitReset =
        response.headers.get("x-ratelimit-reset") ?? "the quota resets";
    }
    if (response.status === 404 && optional) return { value: null, source };
    const retryAfter = response.headers.get("retry-after");
    try {
      assert.ok(
        response.ok,
        `GitHub returned ${response.status} for ${url}${retryAfter ? `; Retry-After: ${retryAfter}` : ""}${rateLimitReset ? `; rate limit reset: ${rateLimitReset}` : ""}`,
      );
      return { value: await response.json(), source };
    } catch (error) {
      // A timeout can also interrupt a body read after headers arrive.
      if (
        (remaining === null || /^[1-9]\d*$/.test(remaining)) &&
        retryAfter === null &&
        (timedOut(error) || [502, 503, 504].includes(response.status))
      ) {
        error.transientGitHubRead = true;
        if (response.status === 503) unavailableReads.set(error, path);
      }
      throw error;
    }
  };
}

// Each observation retains exact endpoint and fetch time; no scoring or raw
// response bodies are persisted. Requests are serialized and globally bounded.
export async function collectEvidence({
  fetcher = fetch,
  clock = () => new Date(),
  token,
  previous,
  policy = defaultPolicy,
  onRequest = () => {},
} = {}) {
  assert.ok(
    Object.keys(defaultPolicy).every(
      (key) => Number.isSafeInteger(policy[key]) && policy[key] > 0,
    ),
    "Invalid refresh cadence",
  );
  const request = githubRequests({ fetcher, clock, token });
  const get = (...args) => {
    onRequest();
    return request(...args);
  };
  const now = clock().getTime();
  const due = (field, days) =>
    !field ||
    Math.floor(now / 86_400_000) -
      Math.floor(Date.parse(field.source.observedAt) / 86_400_000) >=
      days;
  const contentDue = (field) =>
    !field || (field.value === null && due(field, policy.missingContentDays));
  const old = new Map(previous?.addons.map((addon) => [addon.id, addon]));
  const addons = [];
  for (const [name, slug, id, toc] of cohort) {
    const path = `/repos/${slug}`;
    const prior = old.get(`github:${id}`);
    const stable =
      prior?.release.value?.publishedAt &&
      prior.repository.value.pushedAt &&
      [prior.release.value.publishedAt, prior.repository.value.pushedAt].every(
        (date) => now - Date.parse(date) >= policy.stableAfterDays * 86_400_000,
      );
    const releaseDue =
      !prior?.revision ||
      due(
        prior?.release,
        stable ? policy.stableReleaseDays : policy.releaseDays,
      );
    const repositoryDue = due(prior?.repository, policy.repositoryDays);
    const declarationDue = contentDue(prior?.clientDeclaration);
    const workflowsDue = contentDue(prior?.workflows);
    if (!repositoryDue && !releaseDue && !declarationDue && !workflowsDue) {
      addons.push(prior);
      continue;
    }

    // A slug can change owners or visibility between weekly metadata checks.
    const result = await get(path);
    const repo = checked(result.value, isRecord, "repository");
    assert.equal(repo.id, id, "Unexpected repository ID from GitHub");
    assert.ok(
      repo.private === false && repo.visibility === "public",
      "Expected a public GitHub repository",
    );
    const defaultBranch = checked(
      repo.default_branch,
      isText,
      "default branch",
    );
    let repository = prior?.repository;
    if (repositoryDue) {
      result.value = {
        id,
        url: `https://github.com/${slug}`,
        stars: checked(
          repo.stargazers_count,
          isInteger,
          "repository stars",
          true,
        ),
        pushedAt: checked(
          repo.pushed_at,
          isDate,
          "repository pushed date",
          true,
        ),
        license: checked(
          repo.license?.spdx_id,
          isText,
          "repository license",
          true,
        ),
      };
      repository = result;
    }
    let release = prior?.release;
    let revision = prior?.revision;
    if (releaseDue) {
      release = await get(`${path}/releases?per_page=5`);
      release.value = releaseMetadata(release.value);
      // Resolve every due release again because tags can move.
      const ref = release.value?.tag ?? defaultBranch;
      revision = await get(`${path}/commits/${encodeURIComponent(ref)}`);
      const sha = checked(
        revision.value?.sha,
        (value) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value),
        "commit SHA",
      );
      revision.value = {
        kind: release.value ? "release-tag" : "default-branch",
        ref,
        sha,
      };
    }
    const sha = revision.value.sha;
    const changed = prior?.revision.value.sha !== sha;
    let clientDeclaration = prior?.clientDeclaration;
    let workflows = prior?.workflows;
    if (changed || declarationDue) {
      clientDeclaration = await get(`${path}/contents/${toc}?ref=${sha}`, true);
      clientDeclaration.value = declaredInterfaces(clientDeclaration.value);
    }
    if (changed || workflowsDue) {
      workflows = await get(
        `${path}/contents/.github/workflows?ref=${sha}`,
        true,
      );
      workflows.value = workflowNames(workflows.value);
    }
    addons.push({
      id: `github:${id}`,
      name,
      repository,
      release,
      revision,
      clientDeclaration,
      workflows,
    });
  }
  // A no-op is not a new observation. Preserve exact previous collection time.
  const changed =
    !previous ||
    addons.some((addon) => {
      const prior = old.get(addon.id);
      return [
        "repository",
        "release",
        "revision",
        "clientDeclaration",
        "workflows",
      ].some((key) => addon[key] !== prior?.[key]);
    });
  return {
    schemaVersion: 1,
    provider: "github-rest",
    collectedAt: changed ? clock().toISOString() : previous.collectedAt,
    client: { name: "World of Warcraft: Forever", interface: 16001 },
    addons,
  };
}

export async function collectAndSave(directory, options) {
  const snapshot = await collectEvidence(options);
  await mkdir(directory, { recursive: true });
  const stamp = snapshot.collectedAt.replaceAll(":", "-");
  const filename = join(directory, `${stamp}-${randomUUID()}.json`);
  const temporary = `${filename}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, {
      flag: "wx",
    });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return filename;
}

if (import.meta.main) {
  try {
    console.log(
      await collectAndSave(process.argv[2] ?? ".cache/evidence", {
        token: process.env.GITHUB_TOKEN,
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
