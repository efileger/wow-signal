import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectDiscovery, discoveryQueries } from "./discover-addons.mjs";
import { releaseBudget } from "./discovery-releases.mjs";

const day = (date) => Math.floor(date / 86_400_000);
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const validName = (path) => /^github-topics-[a-zA-Z0-9-]+\.json$/.test(path);

export async function refreshPublishedDiscovery({
  directory = "evidence/discovery",
  collect = collectDiscovery,
  token,
  now = () => Date.now(),
} = {}) {
  const pointer = join(directory, "published.json");
  const published = await read(pointer);
  assert.ok(
    validName(published.snapshot),
    "Invalid published discovery snapshot name",
  );
  assert.ok(
    Number.isSafeInteger(published.refreshDays) && published.refreshDays > 0,
    "Invalid discovery refresh cadence",
  );
  const previous = await read(join(directory, published.snapshot));
  assert.ok(
    Number.isFinite(Date.parse(previous.collectedAt)),
    "Invalid previous discovery date",
  );
  if (
    day(now()) - day(Date.parse(previous.collectedAt)) <
    published.refreshDays
  ) {
    return { updated: false, requests: 0, projects: previous.projects.length };
  }
  const start = Date.now();
  const next = await collect({ previous, token });
  assert.ok(
    next.schemaVersion === previous.schemaVersion &&
      next.provider === previous.provider,
    "Discovery schema or provider changed",
  );
  assert.ok(
    Date.parse(next.collectedAt) > Date.parse(previous.collectedAt),
    "Discovery observation did not advance",
  );
  const priorIds = new Set(previous.projects.map(({ id }) => id));
  const nextIds = new Set(next.projects.map(({ id }) => id));
  assert.equal(
    nextIds.size,
    next.projects.length,
    "Duplicate discovery identities",
  );
  assert.ok(
    [...priorIds].every((id) => nextIds.has(id)),
    "Discovery dropped a previously observed identity",
  );
  assert.equal(
    next.queries.length,
    discoveryQueries.length,
    "Incomplete discovery query set",
  );
  assert.ok(
    Number.isSafeInteger(next.releaseRequests) &&
      next.releaseRequests >= 0 &&
      next.releaseRequests <= releaseBudget,
    "Invalid release discovery request count",
  );
  const stamp = next.collectedAt.replaceAll(":", "-").replace(".", "-");
  const snapshot = `github-topics-${stamp}.json`;
  assert.ok(validName(snapshot));
  const content = `${JSON.stringify(next, null, 2)}\n`;
  const candidate = join(directory, `${snapshot}-${randomUUID()}.tmp`);
  const temporaryPointer = `${pointer}-${randomUUID()}.tmp`;
  try {
    await writeFile(candidate, content, { flag: "wx" });
    try {
      await link(candidate, join(directory, snapshot));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      assert.equal(
        await readFile(join(directory, snapshot), "utf8"),
        content,
        "Immutable discovery snapshot collision",
      );
    }
    await writeFile(
      temporaryPointer,
      `${JSON.stringify({ ...published, snapshot }, null, 2)}\n`,
      { flag: "wx" },
    );
    await rename(temporaryPointer, pointer);
  } finally {
    await rm(candidate, { force: true });
    await rm(temporaryPointer, { force: true });
  }
  return {
    updated: true,
    snapshot,
    requests: next.queries.length + next.releaseRequests,
    releaseRequests: next.releaseRequests,
    durationMs: Date.now() - start,
    projects: next.projects.length,
    newProjects: [...nextIds].filter((id) => !priorIds.has(id)).length,
    notSeen: next.projects.filter(
      (project) => project.availability === "not-seen",
    ).length,
  };
}

if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(
        await refreshPublishedDiscovery({ token: process.env.GITHUB_TOKEN }),
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
