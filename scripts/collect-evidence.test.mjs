import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it } from "vitest";
import { collectAndSave, collectEvidence } from "./collect-evidence.mjs";

const repos = [
  ["Jaliborc/Bagnon", 905553, "Bagnon.toc"],
  ["Cidan/BetterBags", 716469792, "BetterBags_Camelot.toc"],
  ["APGM82/BagsForever", 1411699833, "BagsForever/BagsForever.toc"],
  ["ajkatz/AKForeverBags", 1379284941, "AKForeverBags.toc"],
  ["Shweep8/bagsmith", 1448404926, "BagSmith/BagSmith.toc"],
  ["gsnerf/Baud-Bag", 77284675, "BaudBag.toc"],
  ["doadin/Baggins", 220860568, "Baggins.toc"],
  [
    "Bleakfiber/BleakfibersBags-Forever",
    1411053455,
    "BleakfibersBags-Forever/BleakfibersBags-Forever.toc",
  ],
  ["bdotqw/Warpee", 1351558104, "Warpee.toc"],
  ["SeanShaffer88/Rummage", 1432516620, "Rummage/Rummage.toc"],
  ["lancem87/SimpleBagList", 1457399136, "SimpleBagList.toc"],
  [
    "CrobIT-Solution/AdiBagsForever",
    1453370109,
    "AdiBags_FE/AdiBags_FE_Camelot.toc",
  ],
];
const sha = "a".repeat(40);
const observedAt = "2026-11-25T00:00:00.000Z";
const clock = () => new Date(observedAt);

function fixtureFetch({
  failure,
  repository = {},
  rateLimit = false,
  changed = false,
} = {}) {
  const requests = [];
  const fetcher = async (url) => {
    requests.push(url);
    const endpoint = new URL(url);
    expect(endpoint.origin).toBe("https://api.github.com");
    const [slug, id, toc] = repos.find(([slug]) =>
      endpoint.pathname.startsWith(`/repos/${slug}`),
    );
    const path = endpoint.pathname.slice(`/repos/${slug}`.length);
    const response = (body, status = 200) =>
      new globalThis.Response(JSON.stringify(body), {
        status,
        headers: rateLimit
          ? { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795640400" }
          : {},
      });
    if (failure && slug === repos[3][0] && path === "/releases")
      return response({}, failure);
    if (!path)
      return response({
        id,
        private: false,
        visibility: "public",
        ...repository,
        default_branch: "main",
        stargazers_count: 0,
        ...(id === 905553 ? {} : { pushed_at: observedAt }),
        license: id === 905553 ? null : { spdx_id: "MIT" },
      });
    if (path === "/releases") {
      expect(endpoint.searchParams.get("per_page")).toBe("5");
      return response(
        id === 905553
          ? []
          : [
              { draft: false, prerelease: true, id: 3, tag_name: "beta" },
              {
                draft: false,
                prerelease: false,
                id: 10,
                tag_name: "v1.0",
                published_at: observedAt,
                assets: [
                  { id: 20, name: "addon.zip", download_count: 0 },
                  { id: 21, name: "extras.zip" },
                  { id: 22, name: "release.json", download_count: 30 },
                ],
              },
            ],
      );
    }
    if (path.startsWith("/commits/")) {
      expect(path).toBe(id === 905553 ? "/commits/main" : "/commits/v1.0");
      return response({ sha: changed && id === 905553 ? "b".repeat(40) : sha });
    }
    expect(endpoint.searchParams.get("ref")).toBe(
      changed && id === 905553 ? "b".repeat(40) : sha,
    );
    if (path === `/contents/${toc}`)
      return id === 1379284941
        ? response({}, 404)
        : response({
            encoding: "base64",
            content: Buffer.from(
              slug === "doadin/Baggins"
                ? "## Interface: 120105\n## Interface-Forever: 16001\n## Notes: discarded source text\n"
                : "## Interface: 16001, 120000\n## Notes: discarded source text\n",
            ).toString("base64"),
          });
    if (path === "/contents/.github/workflows")
      return id === 905553
        ? response({}, 404)
        : response([{ type: "file", name: "tests.yml" }]);
    throw Error(`Unexpected fixture request: ${url}`);
  };
  return { fetcher, requests };
}

const directories = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

async function outputDirectory() {
  const dir = await mkdtemp(join(tmpdir(), "wow-evidence-"));
  directories.push(dir);
  return dir;
}

describe("GitHub evidence contract", () => {
  it("collects twelve bounded public observations, distinguishing missing and zero", async () => {
    const { fetcher, requests } = fixtureFetch();
    const result = await collectEvidence({ fetcher, clock });
    expect(result.schemaVersion).toBe(1);
    expect(result.client.interface).toBe(16001);
    expect(result.addons.map((addon) => addon.id)).toEqual(
      repos.map(([, id]) => `github:${id}`),
    );
    expect(requests).toHaveLength(60);
    const [bagnon, betterBags, , ak] = result.addons;
    expect(bagnon.repository.value).toMatchObject({
      stars: 0,
      pushedAt: null,
      license: null,
    });
    expect(bagnon.release.value).toBeNull();
    expect(bagnon.revision.value).toMatchObject({
      kind: "default-branch",
      ref: "main",
      sha,
    });
    expect(betterBags.release.value).toMatchObject({
      id: 10,
      tag: "v1.0",
      assets: [
        { id: 20, name: "addon.zip", downloads: 0 },
        { id: 21, name: "extras.zip", downloads: null },
      ],
    });
    expect(betterBags.revision.value).toMatchObject({
      kind: "release-tag",
      ref: "v1.0",
      sha,
    });
    expect(betterBags.clientDeclaration).toEqual({
      value: [16001, 120000],
      source: {
        url: `https://api.github.com/repos/Cidan/BetterBags/contents/BetterBags_Camelot.toc?ref=${sha}`,
        observedAt,
      },
    });
    expect(ak.clientDeclaration.value).toBeNull();
    expect(
      result.addons.find((addon) => addon.name === "Baggins").clientDeclaration
        .value,
    ).toEqual([120105, 16001]);
    expect(betterBags.workflows.value).toEqual(["tests.yml"]);
    expect(bagnon.workflows.value).toBeNull();
    expect(JSON.stringify(result)).not.toContain("discarded source text");
  });

  it("keeps independent replayable snapshots on repeated collection", async () => {
    const dir = await outputDirectory();
    const first = await collectAndSave(dir, { ...fixtureFetch(), clock });
    const second = await collectAndSave(dir, { ...fixtureFetch(), clock });
    expect(first).not.toBe(second);
    expect(await readdir(dir)).toHaveLength(2);
    expect(JSON.parse(await readFile(first, "utf8"))).toEqual(
      JSON.parse(await readFile(second, "utf8")),
    );
  });

  it.each([503, 429, 403])(
    "preserves complete evidence when a provider request fails (%i)",
    async (failure) => {
      const dir = await outputDirectory();
      const first = await collectAndSave(dir, { ...fixtureFetch(), clock });
      const previous = await readFile(first, "utf8");
      await expect(
        collectAndSave(dir, { ...fixtureFetch({ failure }), clock }),
      ).rejects.toThrow(`${failure}`);
      expect(await readdir(dir)).toHaveLength(1);
      expect(await readFile(first, "utf8")).toBe(previous);
    },
  );

  it("stops after quota exhaustion without requesting the next endpoint", async () => {
    const { fetcher, requests } = fixtureFetch({ rateLimit: true });
    await expect(collectEvidence({ fetcher, clock })).rejects.toThrow(
      /rate limit reached/i,
    );
    expect(requests).toHaveLength(1);
  });

  it("rejects a malformed required provider identifier", async () => {
    const dir = await outputDirectory();
    await expect(
      collectAndSave(dir, {
        ...fixtureFetch({ repository: { id: undefined } }),
        clock,
      }),
    ).rejects.toThrow(/repository ID/i);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("incremental cadence", () => {
  const afterDays = (days) => () =>
    new Date(Date.parse(observedAt) + days * 86_400_000);

  it("does not request anything early or advance the collection timestamp", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    const { fetcher, requests } = fixtureFetch();
    expect(
      await collectEvidence({ previous, fetcher, clock: afterDays(0.5) }),
    ).toEqual(previous);
    expect(requests).toHaveLength(0);
  });

  it.each([
    { id: 123 },
    { private: true, visibility: "private" },
    { visibility: "internal" },
    { visibility: undefined },
    { private: undefined },
  ])(
    "stops before incremental reads for invalid identity %o",
    async (repository) => {
      const dir = await outputDirectory();
      const first = await collectAndSave(dir, { ...fixtureFetch(), clock });
      const original = await readFile(first, "utf8");
      const { fetcher, requests } = fixtureFetch({ repository });
      await expect(
        collectAndSave(dir, {
          previous: JSON.parse(original),
          fetcher,
          clock: afterDays(1),
        }),
      ).rejects.toThrow(/repository/i);
      expect(requests).toEqual([
        "https://api.github.com/repos/Jaliborc/Bagnon",
      ]);
      expect(await readdir(dir)).toHaveLength(1);
      expect(await readFile(first, "utf8")).toBe(original);
    },
  );

  it("requires a fresh public identity for missing-content-only retries", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    previous.addons[0].workflows.source.observedAt =
      afterDays(-7)().toISOString();
    const { fetcher, requests } = fixtureFetch({
      repository: { visibility: "private" },
    });
    await expect(collectEvidence({ previous, fetcher, clock })).rejects.toThrow(
      /repository/i,
    );
    expect(requests).toEqual(["https://api.github.com/repos/Jaliborc/Bagnon"]);
    const retry = fixtureFetch();
    const next = await collectEvidence({ previous, ...retry, clock });
    expect(retry.requests).toHaveLength(2);
    expect(next.addons[0].workflows.source.observedAt).toBe(observedAt);
  });

  it("rechecks release and revision daily, retaining pinned content evidence", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    const { fetcher, requests } = fixtureFetch();
    const next = await collectEvidence({
      previous,
      fetcher,
      clock: afterDays(1),
    });
    expect(requests).toHaveLength(36);
    expect(next.addons[0].repository).toEqual(previous.addons[0].repository);
    expect(next.addons[1].clientDeclaration).toEqual(
      previous.addons[1].clientDeclaration,
    );
    expect(next.addons[1].repository).toEqual(previous.addons[1].repository);
    expect(next.addons[1].revision.source.observedAt).toBe(
      afterDays(1)().toISOString(),
    );
  });

  it("fetches pinned content again on a changed revision; preserves prior input", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    const { fetcher, requests } = fixtureFetch({ changed: true });
    const next = await collectEvidence({
      previous,
      fetcher,
      clock: afterDays(1),
    });
    expect(requests).toHaveLength(38);
    expect(next.addons[0].revision.value.sha).toBe("b".repeat(40));
    expect(next.addons[0].clientDeclaration.source.url).toContain(
      "b".repeat(40),
    );
    expect(previous.addons[0].revision.value.sha).toBe(sha);
  });

  it("refreshes repository metadata weekly and retries missing pinned observations", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    const { fetcher, requests } = fixtureFetch();
    const next = await collectEvidence({
      previous,
      fetcher,
      clock: afterDays(7),
    });
    expect(requests).toHaveLength(38);
    expect(next.addons[3].clientDeclaration.source.observedAt).toBe(
      afterDays(7)().toISOString(),
    );
    expect(next.addons[1].repository.source.observedAt).toBe(
      afterDays(7)().toISOString(),
    );
  });

  it("uses a less frequent, bounded release schedule for stable entries", async () => {
    const previous = await collectEvidence({ ...fixtureFetch(), clock });
    for (const addon of previous.addons) {
      if (addon.release.value)
        addon.release.value.publishedAt = afterDays(-31)().toISOString();
      if (addon.repository.value.pushedAt)
        addon.repository.value.pushedAt = afterDays(-31)().toISOString();
    }
    const { fetcher, requests } = fixtureFetch();
    const next = await collectEvidence({
      previous,
      fetcher,
      clock: afterDays(1),
    });
    expect(requests).toHaveLength(3);
    expect(next.addons[1].release).toEqual(previous.addons[1].release);
    await collectEvidence({ previous: next, fetcher, clock: afterDays(3) });
    expect(requests).toHaveLength(39);
  });
});
