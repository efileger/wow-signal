import assert from "node:assert/strict";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { assessEvidence } from "./assess-evidence.mjs";
import { collectEvidence } from "./collect-evidence.mjs";
import { compareRefresh } from "./refresh-evidence.mjs";

// A successful candidate changes only a new immutable snapshot and the pointer.
// The selected observation/method remains unchanged until reviewed separately.
export async function refreshPublished({
  directory = "evidence",
  collect = collectEvidence,
  token,
} = {}) {
  const pointer = join(directory, "published.json");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const published = await read(pointer);
  const previous = await read(join(directory, published.snapshot));
  const observations = await read(join(directory, published.observations));
  const start = Date.now();
  let requests = 0;
  const snapshot = await collect({
    previous,
    token,
    onRequest: () => requests++,
  });
  const changes = compareRefresh(
    {
      snapshot: previous,
      observations,
      assessment: assessEvidence(previous, observations),
    },
    {
      snapshot,
      observations,
      assessment: assessEvidence(snapshot, observations),
    },
  );
  assert.ok(
    Date.parse(snapshot.collectedAt) >= Date.parse(previous.collectedAt),
    "Refresh cannot predate the published collection",
  );
  const metrics = { requests, durationMs: Date.now() - start, ...changes };
  if (isDeepStrictEqual(snapshot, previous))
    return { ...metrics, updated: false };
  const filename = `snapshots/inventory-${snapshot.collectedAt.replaceAll(":", "-")}.json`;
  const content = `${JSON.stringify(snapshot, null, 2)}\n`;
  const candidate = join(directory, `${filename}-${randomUUID()}.tmp`);
  try {
    await writeFile(candidate, content, { flag: "wx" });
    try {
      await link(candidate, join(directory, filename));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      assert.equal(
        await readFile(join(directory, filename), "utf8"),
        content,
        "Immutable snapshot collision",
      );
    }
  } finally {
    await rm(candidate, { force: true });
  }
  const temporary = `${pointer}.tmp`;
  await writeFile(
    temporary,
    `${JSON.stringify({ ...published, snapshot: filename }, null, 2)}\n`,
  );
  await rename(temporary, pointer);
  return { ...metrics, updated: true, snapshot: filename };
}

if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(
        await refreshPublished({ token: process.env.GITHUB_TOKEN }),
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
