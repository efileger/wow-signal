import assert from "node:assert/strict";

export const releaseBudget = 8;

// Oldest checked first, preferring category coverage among equally old
// observations. Missing-from-search projects retain historical observations.
export function releaseSample(projects) {
  const pending = projects
    .filter((entry) => entry.availability === "seen")
    .map((entry) => ({
      entry,
      checked: entry.latestRelease?.source.observedAt ?? "",
    }))
    .sort(
      (a, b) =>
        a.checked.localeCompare(b.checked) ||
        a.entry.project.localeCompare(b.entry.project),
    );
  const selected = [];
  const categories = new Set();
  while (pending.length && selected.length < releaseBudget) {
    const index = pending.findIndex(
      ({ entry, checked }) =>
        checked === pending[0].checked &&
        entry.categories.some((category) => !categories.has(category)),
    );
    const [{ entry }] = pending.splice(Math.max(index, 0), 1);
    selected.push(entry);
    entry.categories.forEach((category) => categories.add(category));
  }
  return selected;
}

export async function collectDiscoveryReleases(projects, { fetcher, clock }) {
  const observations = new Map();
  for (const entry of releaseSample(projects)) {
    assert.match(entry.id, /^github:[1-9]\d*$/);
    // Use the stable repository ID rather than a potentially reassigned name.
    const url = `https://api.github.com/repositories/${entry.id.slice(7)}/releases/latest`;
    const response = await fetcher(url, {
      // Public reads only: never use credentials to expose a release from a
      // repository that may have changed visibility since topic discovery.
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wow-signal-discovery",
      },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Error(`Release discovery request failed for ${entry.id}`);
    });
    const source = { url, observedAt: clock().toISOString() };
    if (response.status === 404) {
      // Could mean no stable GitHub release, source removal, or lost access.
      observations.set(entry.id, { status: "unavailable", source });
      continue;
    }
    if (!response.ok) {
      const retry = response.headers.get("retry-after");
      const remaining = response.headers.get("x-ratelimit-remaining");
      const reset = response.headers.get("x-ratelimit-reset");
      const throttled =
        response.status === 429 ||
        (response.status === 403 && (remaining === "0" || retry));
      throw new Error(
        `Release discovery failed for ${entry.id}: HTTP ${response.status} (${throttled ? "throttled" : "unexplained"}). ` +
          `Retry-After: ${retry ?? "unknown"}, X-RateLimit-Remaining: ${remaining ?? "unknown"}, X-RateLimit-Reset: ${reset ?? "unknown"}`,
      );
    }
    // JSON parser errors can include fragments of the response body.
    const data = await response.json().catch(() => {
      throw new Error(
        `Invalid release JSON for ${entry.id} (HTTP ${response.status})`,
      );
    });
    assert.ok(
      Number.isSafeInteger(data?.id) &&
        data.id > 0 &&
        data.draft === false &&
        data.prerelease === false &&
        typeof data.tag_name === "string" &&
        data.tag_name.length > 0 &&
        typeof data.published_at === "string" &&
        Number.isFinite(Date.parse(data.published_at)) &&
        data.url ===
          `https://api.github.com/repos/${entry.project}/releases/${data.id}`,
      "Invalid or conflicting public release metadata",
    );
    observations.set(entry.id, {
      status: "observed",
      id: data.id,
      tag: data.tag_name,
      publishedAt: data.published_at,
      source,
      permalink: `https://github.com/${entry.project}/releases/tag/${encodeURIComponent(data.tag_name)}`,
    });
  }
  return {
    projects: projects.map((entry) =>
      observations.has(entry.id)
        ? { ...entry, latestRelease: observations.get(entry.id) }
        : entry,
    ),
    releaseRequests: observations.size,
  };
}
