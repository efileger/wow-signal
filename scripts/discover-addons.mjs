import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectDiscoveryReleases } from "./discovery-releases.mjs";

const topicFacets = {
  inventory: ["bags-inventory", "inventory", "bags"],
  professions: [
    "professions",
    "crafting",
    "tradeskills",
    "gathering",
    "fishing",
  ],
  quests: ["quests", "quests-leveling", "quest-tracker", "leveling"],
  "action-bars": ["action-bars", "hotbars"],
  "unit-frames": ["unit-frames", "raid-frames"],
  navigation: ["navigation", "map-minimap", "world-map", "minimap"],
  economy: ["auction", "auction-house", "auction-economy"],
  utility: ["quality-of-life", "utility"],
};
export const categoryLabels = {
  inventory: "Bags and inventory",
  professions: "Professions and gathering",
  quests: "Questing and character leveling",
  "action-bars": "Action bars",
  "unit-frames": "Unit and raid frames",
  navigation: "Maps and navigation",
  economy: "Auction house and gold",
  utility: "Quality of life",
  unmapped: "Other or unmapped",
};
const addonTopics = [
  "wow-addon",
  "world-of-warcraft-addon",
  "warcraft-addon",
  "wowaddon",
  "wow-forever-addon",
];
const foreverTopics = ["wow-forever", "wow-forever-addon"];
// A bounded category-stratified sample, not an exhaustive or authoritative census.
// Ten serial requests per due refresh (one page per query).
export const discoveryQueries = [
  ["is:public topic:wow-forever topic:professions", 100],
  ["is:public topic:wow-forever-addon topic:professions", 25],
  ["is:public topic:wow-forever topic:quests", 25],
  ["is:public topic:wow-forever topic:action-bars", 25],
  ["is:public topic:wow-forever topic:bags-inventory", 25],
  ["is:public topic:wow-forever topic:inventory", 25],
  ["is:public topic:wow-forever topic:unit-frames", 25],
  ["is:public topic:wow-forever topic:map-minimap", 25],
  ["is:public topic:wow-forever topic:auction-house", 50],
  ["is:public topic:wow-forever topic:quality-of-life", 25],
];

export function normalizeRepository(item) {
  // Never persist accessible private or internal repository names or topics.
  assert.ok(
    item?.private === false &&
      (item.visibility === undefined || item.visibility === "public"),
    "Discovery returned a non-public or unclassified repository",
  );
  assert.ok(
    Number.isSafeInteger(item?.id) && item.id > 0,
    "Invalid repository ID",
  );
  assert.ok(
    typeof item.full_name === "string" &&
      /^[\w.-]+\/[\w.-]+$/.test(item.full_name) &&
      item.full_name.split("/").every((part) => part !== "." && part !== ".."),
    "Invalid repository name",
  );
  assert.ok(
    Array.isArray(item.topics) &&
      item.topics.every((topic) => typeof topic === "string"),
    "Invalid repository topics",
  );
  const topics = [...new Set(item.topics)].sort();
  if (!addonTopics.some((topic) => topics.includes(topic))) return null;
  const categories = Object.entries(topicFacets)
    .filter(([, aliases]) => aliases.some((alias) => topics.includes(alias)))
    .map(([category]) => category);
  return {
    id: `github:${item.id}`,
    project: item.full_name,
    categories: categories.length ? categories : ["unmapped"],
    topics,
    client: foreverTopics.some((topic) => topics.includes(topic))
      ? "declared"
      : "unknown",
  };
}

export function mergeDiscovery(previous, observations) {
  const old = new Map(previous.map((record) => [record.id, record]));
  assert.equal(
    old.size,
    previous.length,
    "Duplicate identities in previous discovery snapshot",
  );
  const next = new Map();
  for (const { repository, source } of observations) {
    const record = normalizeRepository(repository);
    if (!record) continue;
    const existing = next.get(record.id);
    const prior = old.get(record.id);
    if (existing) {
      // Do not silently merge contradictory records from a changing index.
      assert.equal(
        existing.project,
        record.project,
        "Conflicting repository names in discovery results",
      );
      assert.deepEqual(
        existing.topics,
        record.topics,
        "Conflicting repository topics in discovery results",
      );
    }
    const aliases = [
      ...new Set([
        ...(prior?.aliases ?? []),
        ...(prior && prior.project !== record.project ? [prior.project] : []),
      ]),
    ]
      .filter((alias) => alias !== record.project)
      .sort();
    next.set(record.id, {
      ...record,
      aliases,
      availability: "seen",
      sources: [...(existing?.sources ?? []), source],
      ...(prior?.latestRelease ? { latestRelease: prior.latestRelease } : {}),
    });
  }
  for (const record of previous) {
    // A missing result from a bounded search does not establish deletion.
    if (!next.has(record.id))
      next.set(record.id, { ...record, availability: "not-seen" });
  }
  return [...next.values()].sort((a, b) => a.project.localeCompare(b.project));
}

export async function collectDiscovery({
  previous,
  fetcher = fetch,
  clock = () => new Date(),
  token,
} = {}) {
  if (previous) {
    assert.equal(previous.schemaVersion, 1);
    assert.equal(previous.provider, "github-topics");
    assert.ok(Array.isArray(previous.projects));
  }
  const observations = [];
  const queries = [];
  for (const [query, limit] of discoveryQueries) {
    const url = new URL("https://api.github.com/search/repositories");
    url.searchParams.set("q", query);
    url.searchParams.set("per_page", String(limit));
    const response = await fetcher(url.href, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wow-signal-discovery",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok(
      response.ok,
      `Discovery failed: GitHub returned ${response.status} (Retry-After: ${response.headers.get("retry-after") ?? "unknown"})`,
    );
    const data = await response.json();
    assert.ok(
      data.incomplete_results === false &&
        Array.isArray(data.items) &&
        Number.isSafeInteger(data.total_count) &&
        data.total_count >= 0 &&
        data.items.length === Math.min(limit, data.total_count),
      "Incomplete or malformed discovery response",
    );
    const source = { url: url.href, observedAt: clock().toISOString() };
    queries.push({
      ...source,
      total: data.total_count,
      returned: data.items.length,
    });
    observations.push(
      ...data.items.map((repository) => ({ repository, source })),
    );
  }
  const releases = await collectDiscoveryReleases(
    mergeDiscovery(previous?.projects ?? [], observations),
    { fetcher, clock },
  );
  const collectedAt = clock().toISOString();
  assert.ok(
    !previous || Date.parse(collectedAt) >= Date.parse(previous.collectedAt),
    "Discovery refresh predates the preceding observation",
  );
  return {
    schemaVersion: 1,
    provider: "github-topics",
    collectedAt,
    queries,
    ...releases,
  };
}

if (import.meta.main) {
  const previousPath = process.argv[2];
  const data = await collectDiscovery({
    previous: previousPath
      ? JSON.parse(await readFile(previousPath, "utf8"))
      : undefined,
    token: process.env.GITHUB_TOKEN,
  });
  const directory = ".cache/discovery";
  await mkdir(directory, { recursive: true });
  const target = join(
    directory,
    `${data.collectedAt.replaceAll(":", "-")}-${randomUUID()}.json`,
  );
  const temporary = `${target}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, {
      flag: "wx",
    });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(target);
}
