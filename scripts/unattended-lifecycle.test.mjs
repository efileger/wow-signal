import { Buffer } from "node:buffer";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadDiscoveryCatalog } from "../apps/web/src/lib/discovery-catalog.ts";
import launch from "../evidence/snapshots/inventory-launch.json" with { type: "json" };
import reviews from "../evidence/observations/inventory-launch-v0.2.json" with { type: "json" };
import { assessDiscoveredPublished } from "./assess-discovered-published.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import { collectDiscovery, discoveryQueries } from "./discover-addons.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { refreshPublishedDiscovery } from "./refresh-discovery-published.mjs";

const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const save = (path, data) => writeFile(path, JSON.stringify(data));
async function current(directory) {
  const { snapshot } = await read(join(directory, "published.json"));
  return read(join(directory, snapshot));
}

const date = (day) => new Date(Date.UTC(2026, 11, day, 10));
const file = (text) => ({
  encoding: "base64",
  content: Buffer.from(text).toString("base64"),
});

// Both schedules read the same public repository through their HTTP adapters.
function provider(version, readmeStatus) {
  const repository = {
    id: 789,
    full_name: "example/Pockets",
    private: false,
    visibility: "public",
    topics: ["wow-forever", "wow-addon", "bags-inventory"],
  };
  const sha = String(version).repeat(40);
  const tree = (version + 3).toString().repeat(40);
  const readme = [
    "Unified bags.",
    "Search bags and equipped items.",
    "Installation instructions.",
  ][version - 1];
  const base = "https://api.github.com/repositories/789";
  const responses = new Map([
    [base, repository],
    [
      base + "/releases/latest",
      {
        id: version,
        tag_name: "v" + version,
        published_at: date(version - 1).toISOString(),
        assets: [{ id: version, name: "Pockets.zip" }],
        draft: false,
        prerelease: false,
        url: "https://api.github.com/repos/example/Pockets/releases/" + version,
      },
    ],
    [base + "/commits/v" + version, { sha, commit: { tree: { sha: tree } } }],
    [
      base + "/git/trees/" + tree + "?recursive=1",
      {
        sha: tree,
        truncated: false,
        tree: ["Pockets.toc", "README.md"].map((path) => ({
          path,
          type: "blob",
          mode: "100644",
        })),
      },
    ],
    [base + "/contents/Pockets.toc?ref=" + sha, file("## Interface: 16001")],
    [base + "/readme?ref=" + sha, file(readme)],
    [
      base + "/commits/" + sha + "/check-runs?per_page=100",
      { total_count: 0, check_runs: [] },
    ],
  ]);
  return async (url) => {
    if (url.startsWith("https://api.github.com/search/repositories?")) {
      const query = new URL(url).searchParams.get("q");
      const items = query.includes("topic:bags-inventory") ? [repository] : [];
      return globalThis.Response.json({
        items,
        total_count: items.length,
        incomplete_results: false,
      });
    }
    if (!responses.has(url)) throw Error("Unexpected request " + url);
    const status = url.includes("/readme?") ? readmeStatus : 200;
    return globalThis.Response.json(status === 200 ? responses.get(url) : {}, {
      status,
    });
  };
}

it("discovers a project, retires its old guidance and recovers at the same new SHA without manual edits", async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), "unattended-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  // The historical launch has no pending inventory replacements.
  await save(join(root, "published.json"), {
    snapshot: "launch.json",
    observations: "reviews.json",
  });
  await save(join(root, "launch.json"), launch);
  await save(join(root, "reviews.json"), reviews);
  const discoveryDirectory = join(root, "discovery");
  const directory = join(root, "grounded");
  await mkdir(discoveryDirectory);
  await mkdir(directory);
  await save(join(discoveryDirectory, "published.json"), {
    snapshot: "github-topics-empty.json",
    refreshDays: 1,
  });
  await save(join(discoveryDirectory, "github-topics-empty.json"), {
    schemaVersion: 1,
    provider: "github-topics",
    collectedAt: date(0).toISOString(),
    projects: [],
  });
  const pointer = join(directory, "published.json");
  await save(pointer, { snapshot: "pilot-empty.json" });
  await save(join(directory, "pilot-empty.json"), {
    schemaVersion: 1,
    clientInterface: 16001,
    entries: [],
  });

  const listing = async () =>
    loadDiscoveryCatalog(
      await current(discoveryDirectory),
      await current(directory),
    ).entries.find((entry) => entry.id === "github:789");
  async function run(day, version, status = 200, repeated = false) {
    const clock = () => date(day);
    const now = () => clock().getTime();
    const fetcher = provider(version, status);
    const discovery = await refreshPublishedDiscovery({
      directory: discoveryDirectory,
      now,
      collect: ({ previous }) => collectDiscovery({ previous, fetcher, clock }),
    });
    expect(discovery.requests).toBe(repeated ? 0 : discoveryQueries.length + 1);
    return assessDiscoveredPublished({
      directory,
      inventoryDirectory: root,
      discoveryDirectory,
      supplemental: [],
      now,
      request: githubRequests({ fetcher, clock }),
    });
  }

  expect(await listing()).toBeUndefined();
  const first = await run(1, 1);
  expect(first).toMatchObject({ collected: 1, requests: 7 });
  expect(await listing()).toMatchObject({
    inventoryComparison: false,
    scores: [{ method: "documented-fit-v3", score: 25 }],
    summary: expect.stringContaining("Bag organization"),
    grounded: { revision: "1".repeat(40), releaseTag: "v1" },
  });
  const saved = await readFile(join(directory, first.snapshot), "utf8");
  await expect(run(2, 2, 503)).rejects.toThrow(/GitHub returned 503/);
  expect((await read(pointer)).snapshot).toBe(first.snapshot);
  // Discovery has observed a newer tag. The retained pin is historical only.
  expect(await listing()).toBeUndefined();

  expect(await run(3, 2, 404)).toMatchObject({ collected: 1, requests: 7 });
  const unknown = assessGroundedEvidence(await current(directory))
    .assessments[0];
  expect(unknown).toMatchObject({
    revision: "2".repeat(40),
    tier: "discovered",
    score: null,
    engineering: { documentation: { status: "unknown" } },
  });
  expect(await listing()).toBeUndefined();
  expect(await run(3, 2, 200, true)).toMatchObject({ requests: 0 });
  expect(await run(9, 2)).toMatchObject({ requests: 0 });
  expect(await run(10, 2)).toMatchObject({ collected: 1, requests: 7 });
  const recovered = await listing();
  expect(recovered).toMatchObject({
    name: "Pockets",
    scores: [{ matched: 2, total: 4, score: 50 }],
    summary: expect.stringContaining("Item search"),
    grounded: { revision: "2".repeat(40), releaseTag: "v2" },
  });
  expect(recovered.summary).not.toContain("Bag organization");
  expect(
    recovered.grounded.tasks[0].criteria.find((c) => c.id === "search")
      .evidence,
  ).toMatchObject({
    quote: "Search bags and equipped items.",
    source: {
      url:
        "https://api.github.com/repositories/789/readme?ref=" + "2".repeat(40),
    },
  });
  expect(await run(17, 2)).toMatchObject({ unchanged: 1, requests: 3 });
  expect((await listing()).scores).toEqual(recovered.scores);
  // A successful read with no topic matches is reusable, unlike a 404.
  expect(await run(18, 3)).toMatchObject({ collected: 1, requests: 7 });
  expect((await current(directory)).entries[0].documentation.value).toEqual([]);
  expect(await listing()).toBeUndefined();
  expect(await run(25, 3)).toMatchObject({ unchanged: 1, requests: 3 });
  expect(await readFile(join(directory, first.snapshot), "utf8")).toBe(saved);
});
