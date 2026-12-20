import { describe, expect, it } from "vitest";
import {
  categoryLabels,
  collectDiscovery,
  discoveryQueries,
  mergeDiscovery,
  normalizeRepository,
} from "./discover-addons.mjs";

const repo = (id, full_name, topics) => ({
  id,
  full_name,
  topics,
  private: false,
  visibility: "public",
});
const source = {
  url: "https://api.github.com/search/repositories?q=test",
  observedAt: "2026-11-29T00:00:00Z",
};
const observation = (repository) => ({ repository, source });
const forever = ["wow-addon", "wow-forever"];

function response(
  items,
  incomplete_results = false,
  status = 200,
  total = items.length,
) {
  return {
    ok: status === 200,
    status,
    headers: { get: () => null },
    json: async () => ({
      items,
      incomplete_results,
      total_count: total,
    }),
  };
}

describe("GitHub topic discovery", () => {
  it("normalizes author categories and alternate labels without assigning behavior", () => {
    expect(
      normalizeRepository(
        repo(123, "author/addon", [
          ...forever,
          "bags",
          "bags-inventory",
          "tradeskills",
          "other-topic",
        ]),
      ),
    ).toEqual({
      id: "github:123",
      project: "author/addon",
      categories: ["inventory", "professions"],
      topics: [
        "bags",
        "bags-inventory",
        "other-topic",
        "tradeskills",
        "wow-addon",
        "wow-forever",
      ],
      client: "declared",
    });
    expect(
      normalizeRepository(
        repo(1, "a/b", ["wow-addon", "wow-classic", "unrecognized"]),
      ),
    ).toMatchObject({ client: "unknown", categories: ["unmapped"] });
    expect(
      normalizeRepository(repo(1, "a/b", ["wow-forever", "bot"])),
    ).toBeNull();
    expect(
      normalizeRepository(repo(1, "a/b", ["wow-forever-addon", "crafting"])),
    ).toMatchObject({ client: "declared", categories: ["professions"] });
  });
  it("deduplicates repeated results by stable ID, records a rename, and retains vanished entries without claiming deletion", () => {
    const prior = mergeDiscovery(
      [],
      [
        observation(repo(1, "a/old", forever)),
        observation(repo(2, "a/vanished", forever)),
      ],
    );
    const renamed = observation(repo(1, "a/new", [...forever, "crafting"]));
    const result = mergeDiscovery(prior, [
      renamed,
      renamed,
      observation(repo(3, "a/added", forever)),
    ]);
    expect(result).toHaveLength(3);
    expect(result.find((entry) => entry.id === "github:1")).toMatchObject({
      project: "a/new",
      aliases: ["a/old"],
      categories: ["professions"],
      availability: "seen",
      sources: [source, source],
    });
    expect(result.find((entry) => entry.id === "github:2")).toEqual({
      ...prior.find((entry) => entry.id === "github:2"),
      availability: "not-seen",
    });
    expect(result.find((entry) => entry.id === "github:3")).toMatchObject({
      availability: "seen",
    });
    expect(prior.find((entry) => entry.id === "github:2").availability).toBe(
      "seen",
    );
  });
  it("fails closed for private, internal or unclassified responses", () => {
    const publicRepo = repo(1, "a/b", forever);
    expect(() => normalizeRepository({ ...publicRepo, private: true })).toThrow(
      /non-public/,
    );
    expect(() =>
      normalizeRepository({ ...publicRepo, visibility: "internal" }),
    ).toThrow(/non-public/);
    expect(() =>
      normalizeRepository({ ...publicRepo, private: undefined }),
    ).toThrow(/non-public/);
    expect(
      discoveryQueries.every(([query]) =>
        query.split(" ").includes("is:public"),
      ),
    ).toBe(true);
  });
  it("rejects contradictory records and malformed identities", () => {
    expect(() =>
      mergeDiscovery(
        [],
        [
          observation(repo(1, "a/b", forever)),
          observation(repo(1, "a/c", forever)),
        ],
      ),
    ).toThrow(/Conflicting/);
    expect(() =>
      normalizeRepository(repo(1, "javascript:bad", forever)),
    ).toThrow(/Invalid repository name/);
  });
  it("samples all eight player facets within the bounded search budget", () => {
    const categories = new Set(
      discoveryQueries.flatMap(
        ([query]) =>
          normalizeRepository(
            repo(1, "a/b", [
              "wow-addon",
              ...query
                .split(" ")
                .filter((term) => term.startsWith("topic:"))
                .map((term) => term.slice(6)),
            ]),
          ).categories,
      ),
    );
    expect(categories).toEqual(
      new Set(
        Object.keys(categoryLabels).filter(
          (category) => category !== "unmapped",
        ),
      ),
    );
    expect(discoveryQueries).toHaveLength(10);
    expect(new Set(discoveryQueries.map(([query]) => query)).size).toBe(10);
    expect(discoveryQueries.filter(([, limit]) => limit !== 25)).toEqual([
      ["is:public topic:wow-forever topic:professions", 100],
      ["is:public topic:wow-forever topic:auction-house", 50],
    ]);
  });
  it("finds inventory-only projects and joins overlapping bag results by ID", async () => {
    const shared = repo(1, "a/shared", [
      ...forever,
      "inventory",
      "bags-inventory",
    ]);
    const result = await collectDiscovery({
      clock: () => new Date(source.observedAt),
      fetcher: async (url) => {
        if (url.endsWith("/releases/latest")) return response([], false, 404);
        const query = new URL(url).searchParams.get("q");
        if (query === "is:public topic:wow-forever topic:inventory")
          return response([
            shared,
            repo(2, "b/solo", [...forever, "inventory"]),
          ]);
        return response(query.endsWith("topic:bags-inventory") ? [shared] : []);
      },
    });
    expect(
      result.projects.map(({ id, categories, sources }) => [
        id,
        categories,
        sources.length,
      ]),
    ).toEqual([
      ["github:1", ["inventory"], 2],
      ["github:2", ["inventory"], 1],
    ]);
    expect(result.releaseRequests).toBe(2);
  });
  it("preserves both sources when the 100th profession result also matches auction-house", async () => {
    const page = Array.from({ length: 100 }, (_, i) =>
      repo(i + 1, `a/project-${i + 1}`, [...forever, "professions"]),
    );
    const shared = page.at(-1);
    shared.topics.push("auction-house");
    const result = await collectDiscovery({
      clock: () => new Date(source.observedAt),
      fetcher: async (url) => {
        if (url.endsWith("/releases/latest")) return response([], false, 404);
        const query = new URL(url).searchParams.get("q");
        if (query === "is:public topic:wow-forever topic:professions")
          return response(page, false, 200, 101);
        return response(query.endsWith("topic:auction-house") ? [shared] : []);
      },
    });
    expect(result.projects).toHaveLength(100);
    expect(result.releaseRequests).toBe(8);
    const sources = result.queries.filter(({ returned }) => returned > 0);
    expect(sources.map(({ total, returned }) => [total, returned])).toEqual([
      [101, 100],
      [1, 1],
    ]);
    expect(result.projects.find((p) => p.id === "github:100")).toMatchObject({
      categories: ["professions", "economy"],
      sources: sources.map(({ url, observedAt }) => ({ url, observedAt })),
    });
  });
  it.each([
    [99, false],
    [100, true],
    [101, false],
  ])(
    "rejects an invalid 100-result page (rows %i, incomplete %s)",
    async (count, incomplete) => {
      const items = Array.from({ length: count }, (_, i) =>
        repo(i + 1, `a/project-${i + 1}`, forever),
      );
      await expect(
        collectDiscovery({
          fetcher: async () => response(items, incomplete, 200, 101),
        }),
      ).rejects.toThrow(/Incomplete/);
    },
  );
  it("makes only the bounded queries, preserves source timestamps, and refreshes complete observation", async () => {
    const urls = [];
    const clock = () => new Date(source.observedAt);
    const fetcher = async (url) => {
      urls.push(new URL(url));
      return url.endsWith("/releases/latest")
        ? response([], false, 404)
        : response([repo(9, "a/b", forever)]);
    };
    const previous = await collectDiscovery({ fetcher, clock });
    expect(
      urls
        .filter((url) => url.pathname === "/search/repositories")
        .map((url) => [
          url.searchParams.get("q"),
          Number(url.searchParams.get("per_page")),
        ]),
    ).toEqual(discoveryQueries);
    expect(previous.projects).toHaveLength(1);
    expect(previous.releaseRequests).toBe(1);
    expect(previous.projects[0].latestRelease.status).toBe("unavailable");
    expect(previous.projects[0].sources).toHaveLength(discoveryQueries.length);
    const refreshed = await collectDiscovery({
      previous,
      fetcher: async () => response([]),
      clock: () => new Date("2026-11-30T00:00:00Z"),
    });
    expect(refreshed.projects[0]).toEqual({
      ...previous.projects[0],
      availability: "not-seen",
    });
    expect(refreshed.collectedAt).not.toEqual(previous.collectedAt);
  });
  it("rejects partial or rate-limited collections without modifying last complete data", async () => {
    const previous = await collectDiscovery({
      fetcher: async (url) =>
        url.endsWith("/releases/latest")
          ? response([], false, 404)
          : response([repo(3, "a/b", forever)]),
      clock: () => new Date(source.observedAt),
    });
    const original = JSON.stringify(previous);
    await expect(
      collectDiscovery({ previous, fetcher: async () => response([], true) }),
    ).rejects.toThrow(/Incomplete/);
    await expect(
      collectDiscovery({
        previous,
        fetcher: async () => response([], false, 429),
      }),
    ).rejects.toThrow(/429/);
    await expect(
      collectDiscovery({
        previous,
        fetcher: async () => ({
          ...response([]),
          json: async () => ({
            items: [],
            total_count: 5,
            incomplete_results: false,
          }),
        }),
      }),
    ).rejects.toThrow(/Incomplete/);
    expect(JSON.stringify(previous)).toBe(original);
  });
});
