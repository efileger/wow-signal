import { Buffer } from "node:buffer";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { loadDiscoveryCatalog } from "../apps/web/src/lib/discovery-catalog.ts";
import { evaluateBags } from "./bag-assessment.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import { refreshGroundedEvidence } from "./refresh-grounded.mjs";
import { publicGroundedIds } from "./public-assessments.mjs";
import behaviorProjects from "../evidence/behavior-projects.json" with { type: "json" };
import inventory from "../evidence/snapshots/inventory-launch.json" with { type: "json" };
import observations from "../evidence/observations/inventory-launch-v0.2.json" with { type: "json" };
import pilot from "../evidence/grounded/pilot-2026-11-29.json" with { type: "json" };
import {
  assessDiscoveredPublished,
  selectAssessmentCandidates,
  selectManifest,
} from "./assess-discovered-published.mjs";
import {
  assessGroundedEvidence,
  methodVersion,
  validateAssessmentAttempts,
} from "./grounded-assessment.mjs";

const checkedAt = new Date(
  Math.max(
    ...pilot.entries.map((e) => Date.parse(e.revisionSource.observedAt)),
  ),
).toISOString();
const due = Date.parse(checkedAt) + 86_400_000;
const project = (id, options = {}) => ({
  id: `github:${id}`,
  project: `owner/addon-${id}`,
  client: "declared",
  categories: ["professions"],
  availability: "seen",
  ...options,
});
const blob = (path, mode = "100644") => ({ path, type: "blob", mode });
const shaFor = (id) => Number(id).toString(16).padStart(40, "0");
// Actual LinkProf 0.28.6 commit/tree identities from GitHub (Dec 28 failure).
const sha256Commit =
  "c97a6b3b12713d6bded638633debbda4d4c4139e5e7710d0f7db86624e53ddd4";
const sha256Tree =
  "c92cdf7e92a77a5283b8d36e44af9274b87f18b3c96fc38fbbb2d85c95698937";
const discoveryOf = (projects) => ({
  schemaVersion: 1,
  provider: "github-topics",
  projects,
});
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
let root;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (root) await rm(root, { recursive: true, force: true });
});
async function prepare(projects, previous = pilot, bags = inventory) {
  root = await mkdtemp(join(tmpdir(), "daily-assessment-"));
  await writeFile(
    join(root, "published.json"),
    JSON.stringify({
      snapshot: "inventory.json",
      observations: "observations.json",
    }),
  );
  await writeFile(join(root, "inventory.json"), JSON.stringify(bags));
  await writeFile(
    join(root, "observations.json"),
    JSON.stringify(observations),
  );
  const directory = join(root, "grounded");
  const discoveryDirectory = join(root, "discovery");
  await mkdir(directory);
  await mkdir(discoveryDirectory);
  const snapshot = join(directory, "pilot-test.json");
  const pointer = join(directory, "published.json");
  const original = JSON.stringify(previous);
  const published = { snapshot: "pilot-test.json", checkedAt, refreshDays: 1 };
  await writeFile(snapshot, original);
  await writeFile(pointer, JSON.stringify(published));
  await writeFile(
    join(discoveryDirectory, "published.json"),
    JSON.stringify({ snapshot: "github-topics-test.json" }),
  );
  await writeFile(
    join(discoveryDirectory, "github-topics-test.json"),
    JSON.stringify(discoveryOf(projects)),
  );
  return {
    directory,
    inventoryDirectory: root,
    discoveryDirectory,
    supplemental: [],
    snapshot,
    pointer,
    original,
    published,
  };
}

function withKnownZipIds() {
  const snapshot = globalThis.structuredClone(pilot);
  for (const entry of snapshot.entries) {
    entry.release.zipAssets = {
      source: {
        ...entry.release.source,
        url: `https://api.github.com/repositories/${entry.addonId.slice(7)}/releases/latest`,
      },
      value: entry.release.assetNames.map((name, i) => ({ id: i + 1, name })),
    };
  }
  return snapshot;
}

function provider(now, cases = {}, previous = pilot) {
  const paths = [];
  const request = async (path, optional) => {
    paths.push(path);
    const [, id, suffix = ""] = path.match(/^\/repositories\/(\d+)(.*)$/) ?? [];
    expect(id).toBeDefined();
    const mode = cases[id];
    const prior = previous.entries.find((e) => e.addonId === `github:${id}`);
    const sha = mode?.startsWith("sha256")
      ? sha256Commit
      : mode === "invalid-width"
        ? "a".repeat(63)
        : prior && mode !== "changed"
          ? prior.revision
          : shaFor(id);
    const treeSha =
      mode?.startsWith("sha256") && mode !== "sha256-mixed-tree"
        ? sha256Tree
        : "a".repeat(40);
    let value;
    if (!suffix) {
      expect(optional).toBe(true);
      value =
        mode === "missing-repo"
          ? null
          : {
              id: Number(id),
              topics:
                mode === "removed-client"
                  ? ["wow-addon", "professions"]
                  : ["wow-addon", "wow-forever", "professions"],
              full_name:
                mode === "current-project"
                  ? "efileger/wow-signal"
                  : (prior?.repository ?? `owner/addon-${id}`),
              private: mode === "private",
              visibility: mode === "private" ? "private" : "public",
            };
    } else if (suffix === "/releases/latest") {
      expect(optional).toBe(true);
      value =
        mode === "missing-release"
          ? null
          : {
              tag_name:
                mode === "changed" ? "v-next" : (prior?.release.tag ?? "v1"),
              published_at: prior?.release.publishedAt ?? checkedAt,
              assets:
                mode === "no-zip"
                  ? []
                  : (prior?.release.assetNames.map((name, i) => ({
                      id: i + 1,
                      name,
                    })) ?? [{ id: 1, name: "AddOn.zip" }]),
              draft: false,
              prerelease: false,
            };
    } else if (
      suffix.startsWith("/commits/") &&
      !suffix.includes("/check-runs")
    ) {
      value =
        mode === "malformed-commit"
          ? { sha }
          : { sha, commit: { tree: { sha: treeSha } } };
    } else if (suffix.startsWith("/git/trees/")) {
      expect(suffix).toBe(`/git/trees/${treeSha}?recursive=1`);
      value =
        mode === "sha256-missing-tree"
          ? null
          : {
              sha: treeSha,
              truncated: false,
              tree:
                mode === "ambiguous"
                  ? [blob("A.toc"), blob("B.toc")]
                  : mode === "bags"
                    ? [blob("Other.toc"), blob("BagSmith/BagSmith.toc")]
                    : [blob("AddOn.toc")],
            };
    } else if (suffix.startsWith("/contents/")) {
      value = ["missing-manifest", "sha256-missing-manifest"].includes(mode)
        ? null
        : {
            encoding: "base64",
            content: Buffer.from(
              "## Interface: 16001\n## Title: Test Addon",
            ).toString("base64"),
          };
    } else if (suffix.startsWith("/readme?")) {
      if (mode === "fail") throw Error("GitHub returned 429");
      value =
        mode === "malformed"
          ? { encoding: "unsupported" }
          : mode === "no-readme"
            ? null
            : {
                encoding: "base64",
                content: Buffer.from(
                  mode === "bags"
                    ? "Unified bags."
                    : mode === "utility"
                      ? "Auto repair at merchants."
                      : "Shopping list.",
                ).toString("base64"),
              };
    } else if (suffix.includes("/check-runs")) {
      value = mode?.startsWith("sha256")
        ? {
            total_count: 1,
            check_runs: [
              {
                name: "package",
                status: "completed",
                conclusion: "success",
                head_sha: mode === "sha256-mixed-check" ? shaFor(id) : sha,
                html_url: "https://github.com/owner/addon/actions/runs/1",
              },
            ],
          }
        : { total_count: 0, check_runs: [] };
    } else throw Error("Unexpected request");
    return {
      value,
      source: {
        url: `https://api.github.com${path}`,
        observedAt: new Date(now).toISOString(),
      },
    };
  };
  return { request, paths };
}

const record = (id, date) => ({
  addonId: `github:${id}`,
  attemptedAt: new Date(date).toISOString(),
  status: "unavailable",
  reason: "No release",
  source: {
    url: `https://api.github.com/repositories/${id}/releases/latest`,
    observedAt: new Date(date).toISOString(),
  },
});

it("selects distinct supported clients deterministically and revisits old pins and attempts after seven days", () => {
  const now = Date.parse(checkedAt) + 8 * 86_400_000;
  const prior = {
    ...pilot,
    assessmentAttempts: [
      record(104, now - 7 * 86_400_000),
      record(105, now - 86_400_000),
    ],
  };
  const projects = [
    project(102),
    project(101, { latestRelease: { status: "observed" } }),
    project(103, { availability: "not-seen" }),
    project(104),
    project(105),
    project(106, { categories: ["unmapped"] }),
    project(107, { client: "unknown" }),
  ];
  const select = (rows) =>
    selectAssessmentCandidates(prior, discoveryOf(rows), now, 10).map(
      (c) => c.addonId,
    );
  const ids = select(projects);
  expect(ids.indexOf("github:101")).toBeGreaterThanOrEqual(0);
  expect(ids.indexOf("github:102")).toBeGreaterThan(ids.indexOf("github:101"));
  expect(ids).toContain("github:104");
  expect(ids).toEqual(
    expect.arrayContaining(pilot.entries.map((e) => e.addonId)),
  );
  expect(ids).toContain("github:103");
  for (const id of [105, 106, 107]) expect(ids).not.toContain(`github:${id}`);
  expect(select([...projects].reverse())).toEqual(ids);
});

it("keeps changed pins and oldest retries moving under sustained discovery", () => {
  const day = 86_400_000;
  const prior = {
    ...pilot,
    assessmentAttempts: Array.from({ length: 10 }, (_, i) =>
      record(300 + i, due - (16 - i) * day),
    ),
  };
  const projects = [
    ...prior.assessmentAttempts.map((a) => project(a.addonId.slice(7))),
    ...pilot.entries.map((entry) =>
      project(entry.addonId.slice(7), {
        latestRelease: {
          status: "observed",
          tag: "v-next",
          source: { observedAt: new Date(due).toISOString() },
        },
      }),
    ),
  ];
  let oldest = 300;
  const firstTurns = new Set();
  for (let i = 0; i < 3; i++) {
    const now = due + i * day;
    for (let j = 0; j < 10; j++) projects.push(project(500 + 10 * i + j));
    const batch = selectAssessmentCandidates(
      prior,
      discoveryOf(projects),
      now,
      10,
    );
    const [first] = batch;
    firstTurns.add(!first.last ? "new" : first.changed ? "changed" : "retry");
    expect(new Set(batch.map((c) => c.addonId)).size).toBe(10);
    expect(batch.some((c) => !c.last)).toBe(true);
    expect(batch.some((c) => c.changed)).toBe(true);
    const retries = batch.filter((c) => c.last && !c.changed);
    expect(retries.length).toBeGreaterThan(0);
    for (const retry of retries)
      expect(retry.addonId).toBe(`github:${oldest++}`);
    const attempts = new Map(
      prior.assessmentAttempts.map((a) => [a.addonId, a]),
    );
    for (const c of batch)
      attempts.set(c.addonId, record(c.addonId.slice(7), now));
    prior.assessmentAttempts = [...attempts.values()];
    for (const p of projects)
      if (p.latestRelease)
        p.latestRelease.source.observedAt = new Date(now + day).toISOString();
  }
  expect(firstTurns.size).toBe(3);
});

it("checks supplemental identities through the bounded queue, preferring existing discoveries", async () => {
  const state = await prepare([project(805)], { ...pilot, entries: [] });
  const supplemental = [801, 802, 803, 804, 805, 806].map((id) => ({
    id: `github:${id}`,
    repository: id === 802 ? "previous/name" : `owner/addon-${id}`,
    category: "utility",
  }));
  const { request, paths } = provider(due, {
    801: "utility",
    803: "private",
    804: "missing-release",
  });
  const run = () =>
    assessDiscoveredPublished({
      ...state,
      supplemental,
      now: () => due,
      request: async (...args) => {
        const data = await request(...args);
        if (args[0].startsWith("/repositories/806/contents/"))
          data.value.content = Buffer.from("## Interface: 11500").toString(
            "base64",
          );
        return data;
      },
    });
  const first = await run();
  expect(first).toMatchObject({
    attempted: 6,
    collected: 2,
    unavailable: 4,
    requests: 25,
  });
  const next = await json(join(state.directory, first.snapshot));
  expect(next.assessmentAttempts.at(-1).reason).toMatch(/Forever/);
  expect(next.entries.map((e) => [e.addonId, e.categories])).toEqual([
    ["github:801", ["utility"]],
    ["github:805", ["professions"]],
  ]);
  expect(assessGroundedEvidence(next).assessments.map((a) => a.tier)).toEqual([
    "assessed",
    "assessed",
  ]);
  for (const id of [802, 803]) {
    expect(
      paths.filter((path) => path.startsWith(`/repositories/${id}`)),
    ).toEqual([`/repositories/${id}`]);
  }
  expect(await run()).toMatchObject({ updated: false, requests: 0 });
});

it("requires a current Forever manifest and task evidence for a supplemental release", async () => {
  const { id, repository, observedAt } = behaviorProjects[0];
  const observed = Date.parse(observedAt);
  const state = await prepare([], { ...pilot, entries: [] });
  const { request } = provider(observed + 1);
  const result = await assessDiscoveredPublished({
    ...state,
    supplemental: undefined,
    now: () => observed + 1,
    request: async (...args) => {
      const [path] = args;
      const data = await request(...args);
      if (path === `/repositories/${id.slice(7)}`) {
        data.value.full_name = repository;
        data.value.topics = [];
      }
      if (path.includes("/readme?"))
        data.value.content = Buffer.from("Keybinding mode.").toString("base64");
      return data;
    },
  });
  const pin = await json(join(state.directory, result.snapshot));
  const visible = (snapshot) =>
    publicGroundedIds(
      snapshot,
      discoveryOf([]),
      { assessments: [] },
      assessGroundedEvidence(snapshot).assessments,
    ).has(id);
  expect(visible(pin)).toBe(true);
  // A manual refresh resolves the release by name after checking the public ID.
  const manual = globalThis.structuredClone(pin);
  const [advanced] = manual.entries;
  delete advanced.manifestTree;
  delete advanced.release.zipAssets;
  for (const source of [advanced.release.source, advanced.revisionSource])
    source.url = source.url.replace(
      `repositories/${id.slice(7)}`,
      `repos/${repository}`,
    );
  expect(visible(manual)).toBe(true);
  for (const invalidate of [
    (entry) => {
      entry.manifest.value.interfaces = [11500];
    },
    (entry) => {
      entry.manifest.status = "conflicting";
    },
    (entry) => {
      entry.documentation.value = [];
    },
    (entry) => {
      entry.repository = "different/name";
    },
    (entry) => {
      delete entry.release.zipAssets;
      entry.release.assetNames = [];
    },
    (entry) => {
      entry.release.source.url += "-wrong";
    },
  ]) {
    const copy = globalThis.structuredClone(pin);
    invalidate(copy.entries[0]);
    expect(visible(copy)).toBe(false);
  }
  // A later manual observation refers to a different release. Only a fresh
  // successful check can establish this pin again.
  pin.entries[0].release.source.observedAt = new Date(
    observed - 1,
  ).toISOString();
  expect(visible(pin)).toBe(true);
  expect(visible({ ...pin, assessmentAttempts: [] })).toBe(false);
  // Manual updates can retain a successful check of a different release.
  const [attempt] = manual.assessmentAttempts;
  advanced.release.tag = "v1/rc+2";
  advanced.revisionSource.url = `https://api.github.com/repos/${repository}/commits/v1%2Frc%2B2`;
  expect(visible(manual)).toBe(true);
  advanced.release.source.observedAt = pin.entries[0].release.source.observedAt;
  expect(visible(manual)).toBe(false);
  attempt.source.url = `https://api.github.com/repositories/${id.slice(7)}/commits/v1%2Frc%2B2`;
  expect(visible(manual)).toBe(true);
  attempt.source.observedAt = advanced.release.source.observedAt;
  expect(visible(manual)).toBe(false);
  pin.assessmentAttempts = [record(id.slice(7), observed + 86_400_000)];
  expect(visible(pin)).toBe(false);
});

it("assesses released bags after scores lapse and rechecks a moved pin only once", async () => {
  const bags = globalThis.structuredClone(inventory);
  const change = (id) => {
    const addon = bags.addons.find((a) => a.id === "github:" + id);
    addon.revision.value.sha = shaFor(id);
    addon.clientDeclaration.source.observedAt = new Date(
      due - 1000,
    ).toISOString();
    return addon;
  };
  change(1448404926); // BagSmith, absent from discovery
  change(716469792); // BetterBags, existing pin and topic, moved tag
  change(905553); // Bagnon, default branch only
  change(1432516620).clientDeclaration.value = null;
  change(1379284941).release.value.assets = [];
  const state = await prepare([project(716469792)], pilot, bags);
  const { request } = provider(due, {
    1448404926: "bags",
    716469792: "missing-release",
  });
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request,
  });
  expect(result).toMatchObject({ attempted: 2, collected: 1, unavailable: 1 });
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries.at(-1)).toMatchObject({
    addonId: "github:1448404926",
    categories: ["inventory"],
    manifestPath: "BagSmith/BagSmith.toc",
    revision: shaFor(1448404926),
  });
  expect(assessGroundedEvidence(next).assessments.at(-1)).toMatchObject({
    tier: "assessed",
    score: null,
  });
  expect(next.entries[0]).toEqual(pilot.entries[0]);
  const tomorrow = due + 86_400_000;
  // Reobserving the same inventory revision must not restart a failed attempt.
  for (const addon of bags.addons)
    addon.revision.source.observedAt = new Date(tomorrow).toISOString();
  await writeFile(join(root, "inventory.json"), JSON.stringify(bags));
  expect(
    await assessDiscoveredPublished({ ...state, now: () => tomorrow, request }),
  ).toMatchObject({
    updated: false,
    requests: 0,
  });
});

it("supports rollback to ten and 70 requests, preserves the four prior pins, records attempt sources and skips same-day repeat", async () => {
  const state = await prepare(
    Array.from({ length: 14 }, (_, i) => project(201 + i)),
  );
  const { request, paths } = provider(due);
  const run = () =>
    assessDiscoveredPublished({ ...state, now: () => due, request });
  const result = await run();
  expect(result).toMatchObject({
    updated: true,
    attempted: 10,
    collected: 10,
    requests: 70,
    unchanged: 0,
    unavailable: 0,
    assessed: 10,
    reused: 4,
  });
  expect(result.batch).toHaveLength(10);
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries.slice(0, 4)).toEqual(pilot.entries);
  expect(next.entries.slice(4)).toHaveLength(10);
  for (const entry of next.entries.slice(4)) {
    expect(entry.manifestTree).toMatchObject({
      revision: entry.revision,
      sha: "a".repeat(40),
      source: {
        url: `https://api.github.com/repositories/${entry.addonId.slice(7)}/git/trees/${"a".repeat(40)}?recursive=1`,
      },
    });
    expect(entry.manifest.source.url).toBe(
      `https://api.github.com/repositories/${entry.addonId.slice(7)}/contents/AddOn.toc?ref=${entry.revision}`,
    );
  }
  expect(validateAssessmentAttempts(next)).toHaveLength(10);
  expect(
    assessGroundedEvidence(next).assessments.every((e) => e.score === null),
  ).toBe(true);
  expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
  expect(await json(state.pointer)).toEqual({
    ...state.published,
    snapshot: result.snapshot,
    lastBatchAt: new Date(due).toISOString(),
    lastBatchLimit: 10,
    lastBatchWasTopUp: false,
  });
  expect(await run()).toMatchObject({
    updated: false,
    requests: 0,
    attempted: 0,
  });
  expect(paths).toHaveLength(70);
  expect(await readdir(state.directory)).toHaveLength(3);
});

it("tops up a legacy ten-attempt day without repeating even newly changed releases", async () => {
  const projects = Array.from({ length: 55 }, (_, i) => project(601 + i));
  const state = await prepare(projects);
  const first = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request: provider(due, { 602: "missing-release" }).request,
  });
  expect(first).toMatchObject({ attempted: 10, unavailable: 1 });
  const later = due + 1000;
  projects[0].latestRelease = {
    status: "observed",
    tag: "v-next",
    source: { observedAt: new Date(later).toISOString() },
  };
  await writeFile(
    join(state.discoveryDirectory, "github-topics-test.json"),
    JSON.stringify(discoveryOf(projects)),
  );
  const legacy = {
    ...state.published,
    snapshot: first.snapshot,
    lastBatchAt: first.lastBatchAt,
    dailyLimit: 50,
  };
  await writeFile(state.pointer, JSON.stringify(legacy));
  const { request, paths } = provider(later);
  const run = () =>
    assessDiscoveredPublished({ ...state, now: () => later, request });
  const topUp = await run();
  expect(topUp).toMatchObject({
    attempted: 40,
    requests: 280,
    alreadyAttempted: 10,
    deferred: 5,
  });
  const ids = [...first.batch, ...topUp.batch].map((a) => a.addonId);
  expect(new Set(ids).size).toBe(50);
  expect(await run()).toMatchObject({
    updated: false,
    requests: 0,
    alreadyAttempted: 50,
  });
  expect(paths).toHaveLength(280);
  expect(await json(join(state.directory, topUp.snapshot))).toMatchObject({
    assessmentAttempts: expect.arrayContaining(first.batch),
  });
});

it("enforces a single increase even when a batch underfills, and resets on the next UTC day", async () => {
  const state = await prepare([project(801)]);
  const run = (limit, time) =>
    assessDiscoveredPublished({
      ...state,
      limit,
      now: () => time,
      request: provider(time).request,
    });
  await run(10, due);
  await writeFile(
    join(state.discoveryDirectory, "github-topics-test.json"),
    JSON.stringify(
      discoveryOf(Array.from({ length: 80 }, (_, i) => project(802 + i))),
    ),
  );
  expect(await run(10, due + 1)).toMatchObject({ requests: 0 });
  expect(await run(20, due + 2)).toMatchObject({ attempted: 10 });
  expect(await run(50, due + 3)).toMatchObject({ requests: 0 });
  expect(await run(10, due + 4)).toMatchObject({ requests: 0 });
  expect(await run(50, due + 86_400_000)).toMatchObject({
    attempted: 50,
    requests: 350,
  });
});

it("rejects invalid configured limits before requesting evidence", async () => {
  const state = await prepare([project(801)]);
  const { paths, request } = provider(due);
  for (const dailyLimit of [0, 1.5, 51, "50"]) {
    await writeFile(
      state.pointer,
      JSON.stringify({ ...state.published, dailyLimit }),
    );
    await expect(
      assessDiscoveredPublished({ ...state, request, now: () => due }),
    ).rejects.toThrow(/limit/);
  }
  expect(paths).toHaveLength(0);
});

it("retains attributed availability exceptions, stops before content for private/current/absent targets, and does not invent assessments", async () => {
  const cases = {
    301: "missing-repo",
    302: "private",
    303: "current-project",
    304: "missing-release",
    305: "no-zip",
    306: "ambiguous",
    307: "missing-manifest",
    308: "no-readme",
  };
  const state = await prepare(Object.keys(cases).map((id) => project(id)));
  const { request, paths } = provider(due, cases);
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request,
  });
  expect(result).toMatchObject({ attempted: 8, collected: 1, unavailable: 7 });
  for (const id of [301, 302, 303])
    expect(paths.filter((p) => p.startsWith(`/repositories/${id}`))).toEqual([
      `/repositories/${id}`,
    ]);
  expect(paths.some((p) => p.startsWith("/repositories/307/readme"))).toBe(
    false,
  );
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries.slice(0, 4)).toEqual(pilot.entries);
  expect(next.entries).toHaveLength(5);
  expect(
    next.assessmentAttempts
      .filter((a) => a.status === "unavailable")
      .every(
        (a) =>
          a.reason &&
          a.source.url.startsWith(
            `https://api.github.com/repositories/${a.addonId.slice(7)}`,
          ),
      ),
  ).toBe(true);
  expect(assessGroundedEvidence(next).assessments.at(-1)).toMatchObject({
    tier: "discovered",
    score: null,
    engineering: { documentation: { status: "unknown" } },
  });
  const forged = {
    ...next,
    assessmentAttempts: next.assessmentAttempts.map((a, i) =>
      i
        ? a
        : {
            ...a,
            source: {
              ...a.source,
              url: "https://api.github.com/repositories/999",
            },
          },
    ),
  };
  expect(() => assessGroundedEvidence(forged)).toThrow(/attempt source/);
});

it("re-extracts empty legacy excerpts at the same SHA exactly once when due", async () => {
  const original = globalThis.structuredClone(pilot.entries[1]);
  original.categories = ["professions", "utility"];
  original.documentation.value = [];
  const previous = { ...pilot, entries: [original] };
  const state = await prepare([], previous);
  const now = due + 7 * 86_400_000;
  const run = (day, cases) =>
    assessDiscoveredPublished({
      ...state,
      now: () => day,
      request: provider(day, cases, previous).request,
    });
  await expect(
    run(now, { [original.addonId.slice(7)]: "fail" }),
  ).rejects.toThrow(/429/);
  expect(await json(state.pointer)).toEqual(state.published);
  const first = await run(now, { [original.addonId.slice(7)]: "utility" });
  expect(first).toMatchObject({ collected: 1, requests: 7 });
  const next = await json(join(state.directory, first.snapshot));
  expect(next.entries[0]).toMatchObject({
    revision: original.revision,
    documentation: { methodVersion },
  });
  expect(assessGroundedEvidence(next).assessments[0].tier).toBe("assessed");
  expect(await run(now + 7 * 86_400_000)).toMatchObject({
    unchanged: 1,
    requests: 3,
  });
  expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
});

it("rechecks only v2 pins affected by the v3 rules when due", async () => {
  const previous = withKnownZipIds();
  for (const entry of previous.entries)
    entry.documentation.methodVersion = "grounded-facts-v2";
  previous.entries[1].categories.push("inventory");
  const bags = previous.entries[0];
  bags.documentation.value = [{ line: 3, quote: "Search and sort your bags." }];
  previous.entries[2].documentation.value = [
    { line: 642, quote: "- [x] **v0.4.5**: **Shopping list**" },
  ];
  const state = await prepare([], previous);
  const now = due + 7 * 86_400_000;
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => now,
    request: provider(now, {}, previous).request,
  });
  expect(result).toMatchObject({
    collected: 2,
    unchanged: 2,
    requests: 20,
    reused: 2,
  });
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries[0].documentation.methodVersion).toBe("grounded-facts-v3");
  expect(next.entries[2].documentation.methodVersion).toBe("grounded-facts-v3");
  expect(next.entries[1]).toEqual(previous.entries[1]);
  expect(next.entries[3]).toEqual(previous.entries[3]);
});

const publish = {
  name: "publish",
  head_sha: shaFor(540),
  html_url: "https://github.com/owner/addon-540/actions/runs/10/job/20",
  status: "waiting",
  conclusion: null,
};
const completed = { ...publish, status: "completed", conclusion: "success" };
const sample = (...check_runs) => ({
  total_count: check_runs.length,
  check_runs,
});

async function queuedJob({
  missingReadme = false,
  initialChecks = sample(publish),
} = {}) {
  const discovery = discoveryOf([project(540)]);
  const state = await prepare(discovery.projects, { ...pilot, entries: [] });
  const run = (week, checks, assetId = 1) => {
    const now = due + week * 7 * 86_400_000;
    const { request } = provider(
      now,
      missingReadme && !week ? { 540: "no-readme" } : {},
    );
    return assessDiscoveredPublished({
      ...state,
      now: () => now,
      request: async (path, optional) => {
        const response = await request(path, optional);
        if (path.endsWith("/releases/latest"))
          response.value.assets[0].id = assetId;
        if (path.includes("/check-runs")) {
          if (checks instanceof Error) throw checks;
          response.value = checks;
        }
        return response;
      },
    });
  };
  const read = async () =>
    json(join(state.directory, (await json(state.pointer)).snapshot));
  const card = (snapshot) =>
    loadDiscoveryCatalog(discovery, snapshot).entries.find(
      (e) => e.id === "github:540",
    );
  const first = await run(0, initialChecks);
  expect(first.requests).toBe(7);
  const initial = await read();
  expect(
    assessGroundedEvidence(initial).assessments[0].engineering.verification
      .status,
  ).toBe("incomplete");
  return { run, read, card, initial, state };
}

it.each([
  ["success", "passed"],
  ["failure", "failed"],
])(
  "rechecks only unfinished jobs at the same release and reports %s without changing scores",
  async (conclusion, status) => {
    const { run, read, card, initial } = await queuedJob();
    const result = await run(1, sample({ ...completed, conclusion }));
    expect(result).toMatchObject({ requests: 4, collected: 1, assessed: 1 });
    const updated = await read();
    const before = initial.entries[0];
    const after = updated.entries[0];
    expect({ ...after, checks: before.checks }).toEqual(before);
    expect(card(updated).scores).toEqual(card(initial).scores);
    expect(card(updated).grounded.engineering.verification).toMatchObject({
      status,
      source: { url: before.checks.source.url, observedAt: result.lastBatchAt },
      observedRuns: [
        {
          name: "publish",
          conclusion,
          headSha: before.revision,
          url: publish.html_url,
        },
      ],
    });
    expect(
      assessGroundedEvidence(updated, assessGroundedEvidence(updated)).reused,
    ).toBe(1);
    expect((await run(1)).requests).toBe(0);
    expect(await run(2)).toMatchObject({
      requests: 3,
      unchanged: 1,
      reused: 1,
    });
  },
);

it("refreshes ZIP identities independently of pending checks", async () => {
  const { run, read, initial } = await queuedJob();
  expect(await run(1, sample(), 2)).toMatchObject({
    requests: 4,
    collected: 1,
  });
  const [waiting] = (await read()).entries;
  expect(waiting.checks).toEqual(initial.entries[0].checks);
  expect(waiting.release.zipAssets.value[0].id).toBe(2);
  expect(await run(2, sample(completed), 3)).toMatchObject({
    requests: 4,
    collected: 1,
  });
  const [finished] = (await read()).entries;
  expect(finished.checks.value.runs[0].conclusion).toBe("success");
  expect(finished.release.zipAssets.value[0].id).toBe(3);
});

it("keeps unresolved check evidence and dates until the same job can be verified", async () => {
  const { run, read, initial } = await queuedJob();
  await expect(run(1, new Error("HTTP 503"))).rejects.toThrow(/503/);
  await expect(
    run(1, { total_count: 0, check_runs: [completed] }),
  ).rejects.toThrow(/Invalid check run/);
  expect(await read()).toEqual(initial);
  let week = 1;
  for (const unavailable of [
    null,
    sample(),
    sample(publish),
    { ...sample(completed), total_count: 2 },
    sample({ ...completed, head_sha: shaFor(541) }),
    sample({ ...completed, html_url: publish.html_url + "1" }),
  ]) {
    expect(await run(week++, unavailable)).toMatchObject({
      requests: 4,
      unchanged: 1,
      reused: 1,
    });
    expect((await read()).entries).toEqual(initial.entries);
  }
  expect(await run(week, sample(completed))).toMatchObject({
    requests: 4,
    collected: 1,
  });
});

const sibling = {
  ...completed,
  name: "package",
  html_url: publish.html_url + "1",
};
it.each([
  [
    "unrecognized conclusion",
    sample({ ...completed, conclusion: "unrecognized" }, sibling),
  ],
  ["duplicate URL", sample(completed, completed)],
  ["missing URL", sample(completed, { ...sibling, html_url: null })],
  ["invalid URL", sample(completed, { ...sibling, html_url: " " })],
])(
  "preserves incomplete evidence when a replacement contains %s",
  async (_, replacement) => {
    const { run, read, initial, card } = await queuedJob({
      initialChecks: { ...sample(publish), total_count: 2 },
    });
    expect(await run(1, replacement)).toMatchObject({
      requests: 4,
      unchanged: 1,
    });
    const retained = await read();
    expect(retained.entries).toEqual(initial.entries);
    expect(card(retained).grounded.engineering.verification.status).toBe(
      "incomplete",
    );
    expect(await run(2, sample(completed, sibling))).toMatchObject({
      requests: 4,
      collected: 1,
    });
    expect(card(await read()).grounded.engineering.verification.status).toBe(
      "passed",
    );
  },
);

it("recovers a missing README without dropping the pending check at that revision", async () => {
  const { run, read, card, initial } = await queuedJob({ missingReadme: true });
  expect(card(initial)).toBeUndefined();
  expect(await run(1, sample(sibling))).toMatchObject({
    requests: 7,
    collected: 1,
  });
  const next = await read();
  expect(next.entries[0].checks).toEqual(initial.entries[0].checks);
  expect(card(next).grounded.engineering.verification.status).toBe(
    "incomplete",
  );
  expect(await run(2, sample(completed))).toMatchObject({
    requests: 4,
    collected: 1,
  });
});

it("reuses unchanged evidence without new dates and replaces only changed revision while retaining old checkpoint", async () => {
  const current = withKnownZipIds();
  for (const entry of current.entries)
    entry.documentation.methodVersion = methodVersion;
  const state = await prepare([], current);
  const now = Date.parse(checkedAt) + 8 * 86_400_000;
  const changed = pilot.entries[0].addonId.slice(7);
  const { request, paths } = provider(now, { [changed]: "changed" });
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => now,
    request,
  });
  expect(result).toMatchObject({
    attempted: 4,
    collected: 1,
    unchanged: 3,
    reused: 3,
    assessed: 1,
    requests: 16,
  });
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries[0].revision).toBe(shaFor(changed));
  expect(next.entries.slice(1)).toEqual(current.entries.slice(1));
  expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
  expect(paths.filter((p) => p.includes("/git/trees/"))).toHaveLength(1);
});

it("collects and replays exact SHA-256 release pins alongside SHA-1, preserving unavailable sources", async () => {
  const state = await prepare([
    project(401),
    project(402),
    project(403),
    project(404),
  ]);
  const { request, paths } = provider(due, {
    402: "sha256",
    403: "sha256-missing-tree",
    404: "sha256-missing-manifest",
  });
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request,
  });
  expect(result).toMatchObject({ attempted: 4, collected: 2, unavailable: 2 });
  const snapshot = await json(join(state.directory, result.snapshot));
  expect(snapshot.entries.slice(0, 4)).toEqual(pilot.entries);
  const pin = snapshot.entries.find((e) => e.addonId === "github:402");
  expect(pin.revision).toBe(sha256Commit);
  expect(pin.manifestTree.sha).toBe(sha256Tree);
  const base = "/repositories/402";
  expect(paths.filter((p) => p.startsWith(base))).toContain(
    `${base}/git/trees/${sha256Tree}?recursive=1`,
  );
  expect(paths).toContain(`${base}/contents/AddOn.toc?ref=${sha256Commit}`);
  expect(paths).toContain(`${base}/readme?ref=${sha256Commit}`);
  expect(paths).toContain(
    `${base}/commits/${sha256Commit}/check-runs?per_page=100`,
  );
  const assessment = assessGroundedEvidence(snapshot);
  expect(
    assessment.assessments.find((e) => e.addonId === pin.addonId),
  ).toMatchObject({
    revision: sha256Commit,
    tier: "assessed",
    compatibility: { status: "declared" },
    engineering: { verification: { status: "passed" } },
  });
  expect(assessGroundedEvidence(snapshot, assessment).assessed).toBe(0);
  expect(
    publicGroundedIds(
      snapshot,
      discoveryOf([project(401), project(402)]),
      { assessments: [] },
      assessment.assessments,
    ),
  ).toContain(pin.addonId);
  const historical = globalThis.structuredClone(snapshot);
  const check = historical.entries.find(
    (e) => e.addonId === pin.addonId,
  ).checks;
  check.revision = shaFor(402);
  check.source.url = check.source.url.replace(sha256Commit, check.revision);
  check.value.runs[0].headSha = check.revision;
  expect(
    assessGroundedEvidence(historical).assessments.find(
      (e) => e.addonId === pin.addonId,
    ).engineering.verification,
  ).toMatchObject({
    status: "stale",
    revision: check.revision,
    observedRuns: [],
  });
  const missing = snapshot.assessmentAttempts.find(
    (a) => a.addonId === "github:403",
  );
  expect(missing.source.url).toContain(sha256Tree);
  const other = snapshot.assessmentAttempts.find(
    (a) => a.addonId === "github:404",
  );
  expect(other.source.url).toContain(sha256Commit);
  const forged = globalThis.structuredClone(snapshot);
  forged.entries.find((e) => e.addonId === pin.addonId).manifest.source.url =
    pin.manifest.source.url.replace(sha256Commit, sha256Commit.slice(0, 40));
  expect(() => assessGroundedEvidence(forged)).toThrow(/revision-pinned/);
  const forgedTree = globalThis.structuredClone(snapshot);
  const tree = forgedTree.entries.find(
    (e) => e.addonId === pin.addonId,
  ).manifestTree;
  tree.sha = shaFor(402);
  tree.source.url = tree.source.url.replace(sha256Tree, tree.sha);
  expect(() => assessGroundedEvidence(forgedTree)).toThrow(
    /pinned manifest tree/,
  );
});

it.each([
  "fail",
  "malformed",
  "malformed-commit",
  "invalid-width",
  "sha256-mixed-tree",
  "sha256-mixed-check",
])(
  "preserves the prior pointer and bytes on %s after first successful collection",
  async (mode) => {
    const state = await prepare([project(401), project(402)]);
    const { request } = provider(due, { 402: mode });
    await expect(
      assessDiscoveredPublished({ ...state, now: () => due, request }),
    ).rejects.toThrow();
    expect(await json(state.pointer)).toEqual(state.published);
    expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
    expect(await readdir(state.directory)).toHaveLength(2);
  },
);

// Keep the production adapter and mock only the transport. Unchanged pins
// take three reads each before a changed release takes seven.
async function readBatch(failures, cheap = 1, limit = cheap + 1) {
  const previous = withKnownZipIds();
  const cases = {};
  for (const [index, entry] of previous.entries.entries()) {
    entry.documentation.methodVersion = methodVersion;
    if (index >= cheap) cases[entry.addonId.slice(7)] = "changed";
  }
  const state = await prepare([], previous);
  let time = due + 7 * 86_400_000;
  const { request } = provider(time, cases, previous);
  const paths = [];
  const waits = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    expect(ms).toBe(15_000);
    return ["timeout", "body timeout"].includes(failures[paths.length + 1])
      ? AbortSignal.abort(
          new globalThis.DOMException("expired", "TimeoutError"),
        )
      : timeout(ms);
  });
  vi.stubGlobal("fetch", async (url, { headers, redirect, signal }) => {
    expect(redirect).toBe("error");
    expect(headers.Authorization).toBe("Bearer fixture");
    const path = url.slice("https://api.github.com".length);
    paths.push(path);
    const failure = failures[paths.length];
    if (failure === "body timeout") {
      const response = globalThis.Response.json({});
      response.json = async () => signal.throwIfAborted();
      return response;
    }
    signal.throwIfAborted();
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    return globalThis.Response.json((await request(path, true)).value);
  });
  const run = (extraDelay = 0) =>
    assessDiscoveredPublished({
      ...state,
      limit,
      token: "fixture",
      now: () => time,
      wait: async (ms) => {
        waits.push(ms);
        time += ms + extraDelay;
      },
    });
  const untouched = async () => {
    expect(await json(state.pointer)).toEqual(state.published);
    expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
    expect(await readdir(state.directory)).toHaveLength(2);
  };
  return { run, waits, paths, state, previous, untouched };
}

const failedRead = (status, headers) =>
  new globalThis.Response(null, { status, headers });

it("preserves a failed pin, pending job and check date while peers advance", async () => {
  const { state, read, initial } = await queuedJob();
  let time = due + 7 * 86_400_000;
  const discovery = discoveryOf([
    project(540, {
      latestRelease: {
        status: "observed",
        tag: "v-next",
        source: { observedAt: new Date(time).toISOString() },
      },
    }),
    project(541),
    project(542),
    project(543),
  ]);
  await writeFile(
    join(state.discoveryDirectory, "github-topics-test.json"),
    JSON.stringify(discovery),
  );
  const { request } = provider(time);
  const fetcher = vi.fn(async (url) => {
    const path = url.slice("https://api.github.com".length);
    if (path === "/repositories/540/releases/latest") return failedRead(503);
    return globalThis.Response.json((await request(path, true)).value);
  });
  const run = (limit) =>
    assessDiscoveredPublished({
      ...state,
      limit,
      now: () => time,
      request: githubRequests({ fetcher, clock: () => new Date(time) }),
    });
  const result = await run(3);
  expect(result).toMatchObject({
    attempted: 3,
    collected: 2,
    deferred: 1,
    unavailable: 0,
    requests: 16,
    partial: true,
    failed: 1,
    failure: { addonId: "github:540", reason: "Latest release HTTP 503" },
  });
  const next = await read();
  expect(next.entries[0]).toEqual(initial.entries[0]);
  expect(next.assessmentAttempts[0]).toEqual(initial.assessmentAttempts[0]);
  const ids = loadDiscoveryCatalog(discovery, next).entries.map((e) => e.id);
  expect(ids).not.toContain("github:540");
  expect(ids).toEqual(expect.arrayContaining(["github:541", "github:542"]));
  expect(await run(3)).toMatchObject({
    requests: 0,
    partial: true,
    alreadyAttempted: 3,
  });
  time++;
  expect(await run(4)).toMatchObject({
    attempted: 1,
    collected: 1,
    partial: true,
  });
  expect(fetcher).toHaveBeenCalledTimes(23);
  const tomorrow = time + 86_400_000;
  const recovered = await assessDiscoveredPublished({
    ...state,
    now: () => tomorrow,
    request: provider(tomorrow, { 540: "changed" }).request,
  });
  expect(recovered).toMatchObject({
    attempted: 1,
    collected: 1,
    partial: false,
  });
  expect((await read()).entries[0].release.tag).toBe("v-next");
  expect(await json(state.pointer)).not.toHaveProperty("lastBatchFailedId");
});

it("keeps a previously withdrawn release hidden through repeated 503s", async () => {
  const { run, state, paths, previous } = await readBatch(
    { 5: failedRead(503), 6: failedRead(503) },
    1,
    3,
  );
  const pin = previous.entries[1];
  const id = pin.addonId.slice(7);
  const withdrawn = record(id, pin.revisionSource.observedAt);
  await writeFile(
    state.snapshot,
    JSON.stringify({ ...previous, assessmentAttempts: [withdrawn] }),
  );
  const result = await run();
  expect(result).toMatchObject({
    partial: true,
    failed: 1,
    retries: 1,
    requests: 13,
    attempted: 3,
    unchanged: 1,
    collected: 1,
    unavailable: 0,
  });
  expect(paths[4]).toMatch(/\/releases\/latest$/);
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries[1]).toEqual(pin);
  expect(next.assessmentAttempts).toContainEqual(withdrawn);
  const visible = (snapshot) =>
    loadDiscoveryCatalog(discoveryOf([project(id)]), snapshot).entries.some(
      (card) => card.id === pin.addonId,
    );
  expect(visible(previous)).toBe(true);
  expect(visible(next)).toBe(false);
});

it("confirms an earlier release when the last candidate fails", async () => {
  const { run, paths } = await readBatch({
    5: failedRead(503),
    6: failedRead(503),
  });
  expect(await run()).toMatchObject({
    partial: true,
    failed: 1,
    requests: 7,
    retries: 1,
    attempted: 2,
    unchanged: 1,
  });
  expect(paths.at(-1)).toBe(paths[1]);
});

it("stops at midnight before spending another read on a partial batch", async () => {
  const { state, paths, untouched } = await readBatch({ 2: failedRead(503) });
  await expect(
    assessDiscoveredPublished({
      ...state,
      token: "fixture",
      now: () => due + (paths.length < 2 ? 7 : 8) * 86_400_000,
    }),
  ).rejects.toThrow(/UTC day boundary/);
  expect(paths).toHaveLength(2);
  await untouched();
});

it("rejects an untrusted failure marker before using it in a top-up", async () => {
  const { pointer, published, ...state } = await prepare([project(540)]);
  await writeFile(
    pointer,
    JSON.stringify({
      ...published,
      lastBatchAt: new Date(due).toISOString(),
      lastBatchFailedId: "github:540\n::warning::forged",
    }),
  );
  const request = vi.fn();
  await expect(
    assessDiscoveredPublished({ ...state, request, now: () => due, limit: 20 }),
  ).rejects.toThrow(/failed assessment identity/);
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ["lone failure", { 2: failedRead(503) }, 1],
  [
    "late outage",
    { 5: failedRead(503), 6: failedRead(503), 7: failedRead(503) },
    2,
  ],
  [
    "changed confirmation",
    { 5: failedRead(503), 6: failedRead(503), 7: globalThis.Response.json({}) },
    2,
  ],
  [
    "two failed releases",
    { 2: failedRead(503), 4: failedRead(503), 5: failedRead(503) },
    3,
  ],
  ["mixed retries", { 5: failedRead(502), 6: failedRead(503) }, 3],
  [
    "exhausted quota",
    { 5: failedRead(503, { "X-RateLimit-Remaining": "0" }) },
    3,
  ],
  ["provider delay", { 5: failedRead(503, { "Retry-After": "1" }) }, 3],
  ["authentication", { 5: failedRead(401) }, 3],
  [
    "malformed peer",
    { 2: failedRead(503), 3: globalThis.Response.json({}) },
    3,
  ],
  ["no successful peer", { 2: failedRead(503), 3: failedRead(404) }, 2],
])("aborts on %s during release checks", async (_, failures, limit) => {
  const { run, untouched } = await readBatch(failures, 1, limit);
  await expect(run()).rejects.toThrow();
  await untouched();
});

it.each([
  ["timeout", "timeout", 1, 4],
  ["body timeout", "body timeout", 2, 12],
  ["502 with quota", failedRead(502, { "X-RateLimit-Remaining": "42" }), 1, 4],
  ["503", failedRead(503), 1, 4],
  ["504 on a pinned README", failedRead(504), 2, 12],
])(
  "recovers a grounded %s with prior savings and publishes once",
  async (_, failure, cheap, at) => {
    const { run, waits, paths, state, previous } = await readBatch(
      { [at]: failure },
      cheap,
    );
    const result = await run();
    const total = cheap * 3 + 7 + 1;
    expect(result).toMatchObject({
      unchanged: cheap,
      collected: 1,
      requests: total,
      retries: 1,
      durationMs: 1_000,
    });
    expect(waits).toEqual([1_000]);
    expect(paths[at]).toBe(paths[at - 1]);
    if (at === 12) expect(paths[at]).toContain("/readme?ref=");
    const next = await json(
      join(state.directory, (await json(state.pointer)).snapshot),
    );
    expect(next.entries.slice(0, cheap)).toEqual(
      previous.entries.slice(0, cheap),
    );
    const entry = next.entries[cheap];
    const recovered =
      at === 4 ? entry.repositorySource : entry.documentation.source;
    expect(recovered).toEqual({
      url: "https://api.github.com" + paths[at],
      observedAt: result.lastBatchAt,
    });
    expect(entry.revision).toBe(
      shaFor(previous.entries[cheap].addonId.slice(7)),
    );
    expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
    expect(await run()).toMatchObject({ updated: false, requests: 0 });
    expect(paths).toHaveLength(total);
  },
);

it.each([
  ["first pin", { 1: failedRead(503) }, 0, 1, 0],
  ["full-cost first pin", { 8: failedRead(503) }, 0, 8, 0],
  ["current pin reserve", { 7: failedRead(503) }, 1, 7, 0],
  ["persistent outage", { 4: failedRead(502), 5: failedRead(502) }, 1, 5, 1],
  [
    "third retry across different pins",
    { 4: failedRead(502), 8: failedRead(503), 12: failedRead(504) },
    3,
    12,
    2,
  ],
])(
  "keeps the old snapshot on %s",
  async (_, failures, cheap, requests, pauses) => {
    const { run, waits, paths, untouched } = await readBatch(
      failures,
      cheap,
      4,
    );
    await expect(run()).rejects.toThrow(/GitHub returned/);
    expect(paths).toHaveLength(requests);
    expect(waits).toHaveLength(pauses);
    await untouched();
  },
);

it("does not issue a spare request after the UTC day changes", async () => {
  const { run, paths, untouched } = await readBatch({ 4: failedRead(503) });
  await expect(run(86_400_000)).rejects.toThrow(/UTC day boundary/);
  expect(paths).toHaveLength(4);
  await untouched();
});

it.each([
  ["rate limit", failedRead(429)],
  ["no quota", failedRead(503, { "X-RateLimit-Remaining": "0" })],
  ["zero-padded quota", failedRead(503, { "X-RateLimit-Remaining": "00" })],
  ["noncanonical quota", failedRead(503, { "X-RateLimit-Remaining": "01" })],
  [
    "duplicate quota",
    failedRead(503, [
      ["X-RateLimit-Remaining", "0"],
      ["X-RateLimit-Remaining", "0"],
    ]),
  ],
  ["provider delay", failedRead(503, { "Retry-After": "5" })],
  ["authentication", failedRead(401)],
  ["redirect", failedRead(302)],
  ["other server error", failedRead(500)],
  ["ambiguous network failure", new TypeError("fetch failed")],
  [
    "unrelated timeout",
    Object.assign(new Error("connection"), { name: "TimeoutError" }),
  ],
  ["invalid JSON", new globalThis.Response("{")],
  ["malformed identity", globalThis.Response.json({})],
])("never retries %s with spare budget", async (_, failure) => {
  const { run, waits, paths, untouched } = await readBatch({ 4: failure });
  await expect(run()).rejects.toThrow();
  expect(paths).toHaveLength(4);
  expect(waits).toEqual([]);
  await untouched();
});

it("retains a 404 as unavailable without spending retries", async () => {
  const { run, waits, paths } = await readBatch({ 4: failedRead(404) });
  expect(await run()).toMatchObject({
    unchanged: 1,
    unavailable: 1,
    requests: 4,
  });
  expect(paths).toHaveLength(4);
  expect(waits).toEqual([]);
});

it("binds collected and later unchanged attempt links to the exact encoded release", async () => {
  const state = await prepare([project(501)], { ...pilot, entries: [] });
  const tag = "v1&2'3/rc+4";
  const url =
    "https://api.github.com/repositories/501/commits/v1%262'3%2Frc%2B4";
  for (const [time, status] of [
    [due, "collected"],
    [due + 7 * 86_400_000, "unchanged"],
  ]) {
    const { request } = provider(time);
    const result = await assessDiscoveredPublished({
      ...state,
      now: () => time,
      request: async (path, optional) => {
        const response = await request(path, optional);
        if (path.endsWith("/releases/latest")) response.value.tag_name = tag;
        return response;
      },
    });
    const next = await json(join(state.directory, result.snapshot));
    const [attempt] = next.assessmentAttempts;
    expect(attempt).toMatchObject({ status, source: { url } });
    expect(assessGroundedEvidence(next).assessments).toHaveLength(1);
    attempt.source.url = url + "-wrong";
    expect(() => assessGroundedEvidence(next)).toThrow(/attempt source/);
  }
});

it.each(["collected", "unchanged"])(
  "preserves the last good pointer on %s attempt link corruption",
  async (status) => {
    const previous = withKnownZipIds();
    // The unchanged case rechecks earlier pins without a manifest tree.
    if (status === "unchanged")
      for (const entry of previous.entries)
        entry.documentation.methodVersion = methodVersion;
    const state = await prepare([], previous);
    const now = due + 7 * 86_400_000;
    const { request } = provider(now);
    let revision;
    await expect(
      assessDiscoveredPublished({
        ...state,
        now: () => now,
        request: async (path, optional) => {
          const response = await request(path, optional);
          // Corrupt only the tag after the original request URL was checked.
          if (revision) {
            revision.url += "-wrong";
            revision = undefined;
          }
          if (/\/commits\/[^/]+$/.test(path)) revision = response.source;
          return response;
        },
      }),
    ).rejects.toThrow(/attempt source/);
    expect(await json(state.pointer)).toEqual(state.published);
    expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
    expect(await readdir(state.directory)).toHaveLength(2);
  },
);

it("preserves historical replay and lets a manual refresh update a new stable-path pin without carrying old tree metadata", async () => {
  const state = await prepare([project(501)]);
  const { request } = provider(due);
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request,
  });
  const next = await json(join(state.directory, result.snapshot));
  const prior = next.entries.at(-1);
  const updatedSha = "b".repeat(40);
  const { request: mock } = provider(
    due + 7 * 86_400_000,
    { 501: "changed" },
    next,
  );
  const named = `/repos/${prior.repository}`;
  const legacyRequest = async (path) => {
    const numeric = path.startsWith(named)
      ? path.replace(named, "/repositories/501")
      : path;
    const response = await mock(numeric, true);
    return {
      ...response,
      value: path.startsWith(`${named}/commits/`)
        ? { ...response.value, sha: updatedSha }
        : response.value,
      source: { ...response.source, url: `https://api.github.com${path}` },
    };
  };
  const refreshed = await refreshGroundedEvidence(next, legacyRequest, [
    "github:501",
  ]);
  const entry = refreshed.snapshot.entries.at(-1);
  expect(entry).toMatchObject({
    revision: updatedSha,
    release: { tag: "v-next" },
    stableRepositoryPaths: true,
    manifest: {
      source: {
        url: `https://api.github.com/repositories/501/contents/AddOn.toc?ref=${updatedSha}`,
      },
    },
  });
  expect(entry.manifestTree).toBeUndefined();
  expect(entry.release.zipAssets).toBeUndefined();
  expect(refreshed.snapshot.assessmentAttempts).toEqual(
    next.assessmentAttempts,
  );
  expect(assessGroundedEvidence(next).assessments.at(-1).revision).toBe(
    prior.revision,
  );
});

it("selects only regular, bounded, uniquely identifiable pinned TOCs", () => {
  const sha = "a".repeat(40),
    select = (tree) => selectManifest({ sha, truncated: false, tree }, sha);
  expect(select([blob("A.toc", "120000"), blob("B.TOC")])).toEqual({
    path: "B.TOC",
  });
  expect(select([blob("A.toc"), blob("A_Camelot.toc")])).toEqual({
    path: "A_Camelot.toc",
  });
  const ambiguous = [blob("A.toc"), blob("B.toc")];
  expect(
    selectManifest({ sha, truncated: false, tree: ambiguous }, sha, "B.toc"),
  ).toEqual({ path: "B.toc" });
  expect(
    selectManifest({ sha, truncated: false, tree: ambiguous }, sha, "Gone.toc")
      .reason,
  ).toMatch(/ambiguous/);
  expect(
    selectManifest(
      { sha, truncated: false, tree: [blob("A.toc"), blob("B.toc", "120000")] },
      sha,
      "B.toc",
    ),
  ).toEqual({ path: "A.toc" });
  expect(select([blob("A_Forever.toc"), blob("B_Camelot.toc")]).reason).toMatch(
    /ambiguous/,
  );
  expect(select([blob("A.toc", "120000")]).reason).toMatch(/No regular/);
  expect(
    selectManifest({ sha, truncated: true, tree: [blob("A.toc")] }, sha).reason,
  ).toMatch(/incomplete/);
  expect(() => select([blob("../A.toc")])).toThrow(/Invalid manifest path/);
});

it("rechecks retained discoveries with the current public repository and category before collecting", async () => {
  const state = await prepare(
    [601, 602, 603].map((id) => project(id, { availability: "not-seen" })),
  );
  const { request, paths } = provider(due, {
    602: "removed-client",
    603: "private",
  });
  const result = await assessDiscoveredPublished({
    ...state,
    now: () => due,
    request,
  });
  expect(result).toMatchObject({ attempted: 3, collected: 1, unavailable: 2 });
  expect(paths.filter((p) => p.endsWith("/releases/latest"))).toEqual([
    "/repositories/601/releases/latest",
  ]);
  const next = await json(join(state.directory, result.snapshot));
  expect(next.entries.at(-1).addonId).toBe("github:601");
});

it("uses a unique package-matched main manifest, never a stub or a different module", () => {
  const sha = "a".repeat(40);
  const choose = (files, assets) =>
    selectManifest(
      { sha, truncated: false, tree: files.map((path) => blob(path)) },
      sha,
      undefined,
      assets,
    );
  const fixture = "tools/forever_sim/stubs/Questie/Questie.toc";
  expect(
    choose(["ChatForever.toc", fixture], ["ChatForever-v0.1.0-forever.zip"]),
  ).toEqual({ path: "ChatForever.toc" });
  expect(
    choose(
      [
        "PerlInfinity/PerlInfinity.toc",
        "tests/fixtures/FixtureAddon/FixtureAddon.toc",
      ],
      ["PerlInfinity-1.3.1.zip"],
    ),
  ).toEqual({ path: "PerlInfinity/PerlInfinity.toc" });
  for (const [files, assets] of [
    [
      ["One.toc", "Two.toc"],
      ["One-1.zip", "Two-2.zip"],
    ],
    [["Addon.toc", "Addon/Addon.toc"], ["Addon-1.zip"]],
    [
      ["Addon.toc", "Addon-2.toc"],
      ["Addon-1.zip", "Addon-2.zip"],
    ],
    [["Addon.toc", fixture], ["Questie-1.zip"]],
    [["Addon.toc", "Other.toc"], ["AddonPlus-1.zip"]],
  ])
    expect(choose(files, assets).reason).toMatch(/ambiguous/);
});

it("selects a package's own client manifest alongside companion variants", () => {
  const sha = "a".repeat(40);
  const main = "GatherRadar_Camelot.toc";
  const data = "GatherRadar_Data/GatherRadar_Data_Camelot.toc";
  const zip = "GatherRadar-v1.10.zip";
  const select = (files, assets = [zip], truncated = false) =>
    selectManifest(
      { sha, truncated, tree: files.map((path) => blob(path)) },
      sha,
      undefined,
      assets,
    );
  const files = [
    "GatherRadar.toc",
    main,
    "GatherRadar_Data/GatherRadar_Data.toc",
    data,
  ];
  expect(select(files)).toEqual({ path: main });
  expect(select(files, [zip, "GatherRadar.zip"])).toEqual({ path: main });
  expect(
    select(["A/A_Forever.toc", "A_Options/A_Options_Forever.toc"], ["A-2.ZIP"]),
  ).toEqual({ path: "A/A_Forever.toc" });
  for (const [paths, assets] of [
    [files, []],
    [files, ["GatherRadar-public.zip"]],
    [files, ["GatherRadar_Data.zip"]],
    [files, [zip, "GatherRadar_Data.zip"]],
    [[main, "GatherRadar_Forever.toc"], [zip]],
    [[main, "GatherRadar/GatherRadar_Camelot.toc"], [zip]],
    [[main, "GatherRadar_2/GatherRadar_2_Camelot.toc"], ["GatherRadar_2.zip"]],
    [[...files, "GatherRadar-2.toc"], ["GatherRadar-2.zip"]],
    [[...files, "GatherRadar-v2/GatherRadar-v2.toc"], ["GatherRadar-v2.zip"]],
    [[...files, "GatherRadar/GatherRadar.toc"], [zip]],
    [[main, "Other/Other_Camelot.toc"], [zip]],
    [[data, "tests/fixtures/" + main], [zip]],
    [[main, "tests/fixtures/" + data], [zip]],
    [[data, "addons/GatherRadar/" + main], [zip]],
  ])
    expect(select(paths, assets).reason).toMatch(/ambiguous/);
  expect(select(files, [zip], true).reason).toMatch(/incomplete/);
});

it("checks reviewed paths in large complete trees without guessing a new manifest", () => {
  const sha = "a".repeat(40);
  const path = "addon/Polestar/Polestar.toc";
  const tree = [...Array(10_000).fill(blob("art.png")), blob(path)];
  const data = { sha, tree, truncated: false };
  expect(selectManifest(data, sha, path)).toEqual({ path });
  expect(selectManifest(data, sha).reason).toMatch(/bound/);
  expect(
    selectManifest({ ...data, truncated: true }, sha, path).reason,
  ).toMatch(/incomplete/);
  tree[10_000] = blob(path, "120000");
  expect(selectManifest(data, sha, path).reason).toMatch(/bound/);
});

it("replays the offline bag trial across weekly queue checks without a project profile", async () => {
  const state = await prepare([project(777, { categories: ["inventory"] })], {
    ...pilot,
    entries: [],
  });
  const week = 7 * 86_400_000;
  const run = async (index, version, conflict = false) => {
    const now = due + index * week;
    const { request } = provider(now, {
      777: version ? "normal" : "missing-release",
    });
    const revision = shaFor(version);
    const url = `https://github.com/owner/addon-777/actions/runs/1/job/${version}`;
    const result = await assessDiscoveredPublished({
      ...state,
      now: () => now,
      request: async (path, optional) => {
        const response = await request(path, optional);
        if (path.endsWith("/releases/latest") && version)
          response.value.tag_name = "v" + version;
        if (path.includes("/commits/") && !path.includes("/check-runs"))
          response.value.sha = revision;
        if (path.includes("/readme?"))
          response.value.content = Buffer.from(
            "Unified bags with custom categories. Search bags by name.",
          ).toString("base64");
        if (path.includes("/check-runs")) {
          const check = {
            name: "build",
            head_sha: revision,
            status: "completed",
            conclusion: "success",
            html_url: url,
          };
          const runs = conflict
            ? [check, { ...check, conclusion: "failure" }]
            : [check];
          response.value = { total_count: runs.length, check_runs: runs };
        }
        return response;
      },
    });
    const snapshot = await json(join(state.directory, result.snapshot));
    // Job details are a separate offline input. Never change the queue's saved evidence.
    const trial = evaluateBags({
      ...snapshot,
      jobs: {
        [url]: {
          url: `https://api.github.com/repositories/777/actions/jobs/${version}`,
          observedAt: checkedAt,
          headSha: revision,
          successfulSteps: ["Package and release"],
        },
      },
    });
    return { result, trial };
  };
  const first = await run(0, 1);
  expect(first.trial[0]).toMatchObject({
    revision: shaFor(1),
    ratings: { scope: 2, releaseVerification: 1 },
    topics: { score: 75 },
  });
  expect(first.trial[0].score).toBeCloseTo(160 / 3);
  const repeat = await run(1, 1);
  expect(repeat.result).toMatchObject({ unchanged: 1, requests: 3 });
  expect(repeat.trial).toEqual(first.trial);
  const changed = await run(2, 2, true);
  expect(changed.trial[0]).toMatchObject({
    revision: shaFor(2),
    score: null,
    ratings: { releaseVerification: null },
  });
  expect((await run(3, 0)).trial).toEqual([]);
  expect((await run(4, 3)).trial[0].score).toBeCloseTo(160 / 3);
});

it("detects a same-name ZIP replacement without re-reading pinned source or moving scores", async () => {
  const p = project(601);
  const state = await prepare([p], { ...pilot, entries: [] });
  const read = async () =>
    json(join(state.directory, (await json(state.pointer)).snapshot));
  const run = async (week, assets) => {
    const now = due + week * 7 * 86_400_000;
    const { request } = provider(now);
    return assessDiscoveredPublished({
      ...state,
      now: () => now,
      request: async (...args) => {
        const result = await request(...args);
        if (args[0].endsWith("/releases/latest")) {
          if (assets instanceof Error) throw assets;
          result.value.assets = assets;
        }
        return result;
      },
    });
  };
  const a = { id: 11, name: "AddOn.zip" },
    b = { id: 13, name: "Extra.ZIP" };
  expect(await run(0, [b, a, { name: "readme.txt" }])).toMatchObject({
    requests: 7,
    collected: 1,
  });
  const first = await read();
  const pin = first.entries[0];
  expect(pin.release.zipAssets).toEqual({
    source: pin.release.source,
    value: [a, b],
  });
  const card = (s) =>
    loadDiscoveryCatalog(discoveryOf([p]), s).entries.find(
      (e) => e.id === p.id,
    );
  expect(card(first).scores).toHaveLength(1);
  expect(await run(1, [a, { ...b, download_count: 999 }])).toMatchObject({
    requests: 3,
    unchanged: 1,
    reused: 1,
  });
  const saved = await read();
  expect(saved.entries).toEqual(first.entries);
  for (const bad of [
    new Error("HTTP 503"),
    [a, { ...a, id: b.id }],
    [a, { ...b, id: a.id }],
    [{ name: a.name }],
    [{ ...a, id: -1 }],
    [{ ...a, id: 1.25 }],
    [{ ...a, id: Number.MAX_SAFE_INTEGER + 1 }],
  ]) {
    await expect(run(2, bad)).rejects.toThrow(/503|ZIP/);
    expect(await read()).toEqual(saved);
  }
  const replacement = { ...a, id: 21 };
  expect(await run(2, [b, replacement])).toMatchObject({
    requests: 3,
    collected: 1,
  });
  const changed = await read();
  const next = changed.entries[0];
  expect(next.release.zipAssets.value).toEqual([replacement, b]);
  expect(next.release.zipAssets.source.observedAt).not.toEqual(
    pin.release.zipAssets.source.observedAt,
  );
  expect({
    ...next,
    release: { ...next.release, zipAssets: pin.release.zipAssets },
  }).toEqual(pin);
  expect(card(changed).scores).toEqual(card(first).scores);
  expect(await run(3, [])).toMatchObject({ requests: 2, unavailable: 1 });
  expect(card(await read())).toBeUndefined();
  expect(await run(4, [replacement, b])).toMatchObject({
    requests: 3,
    unchanged: 1,
  });
  expect(card(await read()).scores).toEqual(card(first).scores);
});

it("upgrades a name-only release in three reads and rejects unbound package facts", async () => {
  const pin = globalThis.structuredClone(pilot.entries[0]);
  pin.documentation.methodVersion = methodVersion;
  const previous = { ...pilot, entries: [pin] };
  const state = await prepare([], previous);
  const now = due + 7 * 86_400_000;
  const changed = await assessDiscoveredPublished({
    ...state,
    now: () => now,
    request: provider(now, {}, previous).request,
  });
  expect(changed).toMatchObject({ requests: 3, collected: 1 });
  const next = await json(join(state.directory, changed.snapshot));
  const first = next.entries[0];
  expect(first.release.zipAssets.value).toEqual([
    { name: pin.release.assetNames[0], id: 1 },
  ]);
  expect({ ...first, release: pin.release }).toEqual(pin);
  const preRelease = globalThis.structuredClone(next);
  preRelease.entries[0].release.publishedAt = new Date(now + 1).toISOString();
  expect(() => assessGroundedEvidence(preRelease)).toThrow(/ZIP/);
  for (const change of [
    (z) => (z.source.url += "other"),
    (z) => (z.source.observedAt = "invalid"),
    (z) => (z.source.observedAt = "2010-01-01T00:00:00Z"),
    (z) => (z.source.observedAt = pin.release.publishedAt),
    (z) => (z.source.observedAt = new Date(now + 1).toISOString()),
    (z) => (z.value[0].id = 0),
    (z) => (z.value[0].name = "renamed.zip"),
    (z) => z.value.push(z.value[0]),
  ]) {
    const copy = globalThis.structuredClone(next);
    change(copy.entries[0].release.zipAssets);
    expect(() => assessGroundedEvidence(copy)).toThrow(/ZIP/);
  }
  expect(await readFile(state.snapshot, "utf8")).toBe(state.original);
});
