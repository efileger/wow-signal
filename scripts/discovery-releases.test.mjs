import { expect, it } from "vitest";
import {
  collectDiscoveryReleases,
  releaseBudget,
  releaseSample,
} from "./discovery-releases.mjs";

const projects = Array.from({ length: 12 }, (_, index) => ({
  id: `github:${index + 1}`,
  project: `author/project-${index + 1}`,
  categories: [index < 8 ? "inventory" : "quests"],
  availability: "seen",
}));
const clock = () => new Date("2026-12-10T00:00:00Z");
const release = (project) => ({
  id: 123,
  url: `https://api.github.com/repos/${project}/releases/123`,
  tag_name: "v1.0",
  published_at: "2026-12-09T00:00:00Z",
  draft: false,
  prerelease: false,
});
const response = (data, status = 200) => ({
  ok: status === 200,
  status,
  headers: { get: () => null },
  json: async () => data,
});

it("bounds public release reads, includes different facets, rotates unchecked projects first, and retains unseen evidence", async () => {
  const calls = [];
  const first = await collectDiscoveryReleases(projects, {
    clock,
    fetcher: async (url, options) => {
      calls.push(url);
      expect(new globalThis.Headers(options.headers).has("authorization")).toBe(
        false,
      );
      expect(options.redirect).toBe("error");
      const [, id] = url.match(/repositories\/(\d+)\/releases\/latest$/);
      return response(release(`author/project-${id}`));
    },
  });
  expect(calls).toHaveLength(releaseBudget);
  expect(first.releaseRequests).toBe(releaseBudget);
  const observed = first.projects.filter((p) => p.latestRelease);
  expect(new Set(observed.flatMap((p) => p.categories))).toEqual(
    new Set(["inventory", "quests"]),
  );
  expect(observed[0].latestRelease).toMatchObject({
    status: "observed",
    id: 123,
    tag: "v1.0",
    publishedAt: "2026-12-09T00:00:00Z",
    source: { observedAt: clock().toISOString() },
  });
  const unavailable = { ...observed[0], availability: "not-seen" };
  const following = first.projects.map((p) =>
    p.id === unavailable.id ? unavailable : p,
  );
  const next = releaseSample(following);
  expect(next.slice(0, 4).every((p) => !p.latestRelease)).toBe(true);
  expect(next.some((p) => p.id === unavailable.id)).toBe(false);
  const second = await collectDiscoveryReleases(following, {
    clock,
    fetcher: async () => response(null, 404),
  });
  expect(second.projects.find((p) => p.id === unavailable.id)).toEqual(
    unavailable,
  );
  expect(
    second.projects.find((p) => p.id === next[0].id).latestRelease,
  ).toMatchObject({ status: "unavailable" });
  expect(projects.every((p) => !p.latestRelease)).toBe(true);
});

it.each([
  [403, {}, "unexplained"],
  [
    403,
    { "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": "123" },
    "unexplained",
  ],
  [
    403,
    { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "123" },
    "throttled",
  ],
  [403, { "Retry-After": "60" }, "throttled"],
  [429, {}, "throttled"],
])(
  "stops on HTTP %i with %j and reports only safe diagnostics",
  async (status, headers, reason) => {
    let requests = 0;
    const result = collectDiscoveryReleases(projects, {
      clock,
      fetcher: async () => {
        requests++;
        return new globalThis.Response("private response", {
          status,
          headers: { ...headers, Authorization: "secret" },
        });
      },
    });
    await expect(result).rejects.toThrow(
      `Release discovery failed for github:1: HTTP ${status} (${reason}). Retry-After: ${headers["Retry-After"] ?? "unknown"}, X-RateLimit-Remaining: ${headers["X-RateLimit-Remaining"] ?? "unknown"}, X-RateLimit-Reset: ${headers["X-RateLimit-Reset"] ?? "unknown"}`,
    );
    await expect(result).rejects.not.toThrow(/secret|private response/);
    expect(requests).toBe(1);
  },
);

it("identifies failed requests without exposing transport details", async () => {
  await expect(
    collectDiscoveryReleases(projects, {
      clock,
      fetcher: async () => {
        throw new Error("private transport details");
      },
    }),
  ).rejects.toThrow(/^Release discovery request failed for github:1$/);
});

it("keeps malformed release bodies out of the log", async () => {
  await expect(
    collectDiscoveryReleases(projects, {
      clock,
      fetcher: async () => new globalThis.Response("private response"),
    }),
  ).rejects.toThrow(/^Invalid release JSON for github:1 \(HTTP 200\)$/);
});

it("rejects mismatched repository, draft and malformed stable release responses", async () => {
  const project = projects[0];
  for (const value of [
    response({ ...release(project.project), draft: true }),
    response(release("different/repository")),
    response({ ...release(project.project), prerelease: true }),
    response({ ...release(project.project), published_at: "" }),
  ]) {
    await expect(
      collectDiscoveryReleases([project], {
        clock,
        fetcher: async () => value,
      }),
    ).rejects.toThrow(/Invalid or conflicting/);
  }
  expect(project).not.toHaveProperty("latestRelease");
});
