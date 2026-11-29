import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assessEvidence } from "./assess-evidence.mjs";
import { collectEvidence } from "./collect-evidence.mjs";

// Compare values and their source URLs separately from collection timestamps.
// A successful collection of unchanged values is still a new observation.
function providerValues(snapshot) {
  return Object.fromEntries(
    snapshot.addons.map(({ id, name, ...fields }) => [
      id,
      {
        name,
        ...Object.fromEntries(
          Object.entries(fields).map(([key, { value, source }]) => [
            key,
            { value, url: source.url },
          ]),
        ),
      },
    ]),
  );
}

export function compareRefresh(previous, next) {
  assert.deepEqual(next.snapshot.client, previous.snapshot.client);
  assert.equal(next.snapshot.provider, previous.snapshot.provider);
  assert.deepEqual(
    next.snapshot.addons.map(({ id }) => id).sort(),
    previous.snapshot.addons.map(({ id }) => id).sort(),
    "Refresh must cover the entire published cohort",
  );
  const observationInput = (observations) => {
    const input = { ...observations };
    delete input.methodVersion;
    return input;
  };
  // The engine's effective method (including implicit legacy versions) is
  // authoritative, not the presence or absence of an input version field.
  return {
    previousCollectedAt: previous.snapshot.collectedAt,
    previousMethodVersion: previous.assessment.methodVersion,
    providerValuesChanged: !isDeepStrictEqual(
      providerValues(previous.snapshot),
      providerValues(next.snapshot),
    ),
    manualObservationInputChanged: !isDeepStrictEqual(
      observationInput(previous.observations),
      observationInput(next.observations),
    ),
    methodChanged:
      previous.assessment.methodVersion !== next.assessment.methodVersion,
    changedRevisionAddonIds: next.snapshot.addons
      .filter(
        (addon) =>
          addon.revision.value.sha !==
          previous.snapshot.addons.find(({ id }) => id === addon.id).revision
            .value.sha,
      )
      .map(({ id }) => id),
  };
}

export async function prepareRefresh({
  directory,
  publishedSnapshot,
  publishedObservations,
  observations = publishedObservations,
  collect = collectEvidence,
}) {
  const previous = {
    snapshot: publishedSnapshot,
    observations: publishedObservations,
    assessment: assessEvidence(publishedSnapshot, publishedObservations),
  };
  const snapshot = await collect();
  assert.ok(
    Date.parse(snapshot.collectedAt) >=
      Date.parse(publishedSnapshot.collectedAt),
    "Refresh cannot predate the published collection",
  );
  const next = {
    snapshot,
    observations,
    assessment: assessEvidence(snapshot, observations),
  };
  const checkpoint = {
    schemaVersion: 1,
    ...next,
    changes: compareRefresh(previous, next),
  };
  await mkdir(directory, { recursive: true });
  const stamp = snapshot.collectedAt.replaceAll(":", "-");
  const filename = join(directory, `${stamp}-${randomUUID()}.json`);
  const temporary = `${filename}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(checkpoint, null, 2)}\n`, {
      flag: "wx",
    });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return filename;
}

if (import.meta.main) {
  try {
    const [snapshotPath, observationPath, reviewedPath = observationPath] =
      process.argv.slice(2);
    assert.ok(
      snapshotPath && observationPath,
      "Usage: node --use-env-proxy scripts/refresh-evidence.mjs <published-snapshot.json> <published-observations.json> [reviewed-observations.json]",
    );
    const read = async (path) => JSON.parse(await readFile(path, "utf8"));
    console.log(
      await prepareRefresh({
        directory: ".cache/refresh",
        publishedSnapshot: await read(snapshotPath),
        publishedObservations: await read(observationPath),
        observations: await read(reviewedPath),
        collect: () => collectEvidence({ token: process.env.GITHUB_TOKEN }),
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
