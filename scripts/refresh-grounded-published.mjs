import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { githubRequests } from "./collect-evidence.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { refreshGroundedEvidence } from "./refresh-grounded.mjs";

const day = (date) => Math.floor(date / 86_400_000);
const read = async (path) => JSON.parse(await readFile(path, "utf8"));

// Check only the reviewed cohort. A successful unchanged release check can
// advance the cadence without dating a new assessment or replacing its input.
export async function refreshPublishedGrounded({
  directory = "evidence/grounded",
  token,
  now = () => Date.now(),
  request = githubRequests({
    fetcher: fetch,
    clock: () => new Date(now()),
    token,
  }),
} = {}) {
  const pointer = join(directory, "published.json");
  const published = await read(pointer);
  assert.match(published.snapshot, /^(?:pilot|refresh)-[a-zA-Z0-9-]+\.json$/);
  assert.ok(
    Number.isSafeInteger(published.refreshDays) && published.refreshDays > 0,
    "Invalid grounded refresh cadence",
  );
  const lastCheck = Date.parse(published.checkedAt);
  assert.ok(Number.isFinite(lastCheck), "Invalid grounded check date");
  const previous = await read(join(directory, published.snapshot));
  const priorAssessment = assessGroundedEvidence(previous);
  if (day(now()) - day(lastCheck) < published.refreshDays) {
    return {
      updated: false,
      requests: 0,
      changed: [],
      collectionExceptions: [],
      assessed: 0,
      reused: priorAssessment.assessments.length,
    };
  }

  const start = Date.now();
  const result = await refreshGroundedEvidence(previous, request);
  const checkedAt = new Date(now()).toISOString();
  assert.ok(
    Date.parse(checkedAt) > lastCheck,
    "Grounded check did not advance",
  );
  let snapshot = published.snapshot;
  const temporaryPointer = `${pointer}-${randomUUID()}.tmp`;
  try {
    if (result.changed.length) {
      snapshot = `refresh-${checkedAt.replaceAll(":", "-").replace(".", "-")}.json`;
      const candidate = join(directory, `${snapshot}-${randomUUID()}.tmp`);
      const content = `${JSON.stringify(result.snapshot, null, 2)}\n`;
      try {
        await writeFile(candidate, content, { flag: "wx" });
        try {
          await link(candidate, join(directory, snapshot));
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
          assert.equal(
            await readFile(join(directory, snapshot), "utf8"),
            content,
            "Immutable grounded snapshot collision",
          );
        }
      } finally {
        await rm(candidate, { force: true });
      }
    }
    await writeFile(
      temporaryPointer,
      `${JSON.stringify({ ...published, snapshot, checkedAt }, null, 2)}\n`,
      { flag: "wx" },
    );
    await rename(temporaryPointer, pointer);
  } finally {
    await rm(temporaryPointer, { force: true });
  }
  return {
    updated: true,
    snapshot,
    checkedAt,
    requests: result.requests,
    durationMs: Date.now() - start,
    changed: result.changed,
    collectionExceptions: result.collectionExceptions,
    assessed: result.assessment.assessed,
    reused: result.assessment.reused,
    exceptions: result.assessment.assessments.flatMap(
      ({ addonId, exceptions }) =>
        exceptions.length ? [{ addonId, exceptions }] : [],
    ),
  };
}

if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(
        await refreshPublishedGrounded({ token: process.env.GITHUB_TOKEN }),
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
