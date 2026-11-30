import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, cpus, platform, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { assessEvidence } from "./assess-evidence.mjs";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";
import { compareRefresh } from "./refresh-evidence.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const snapshotPath = "evidence/snapshots/inventory-launch.json";
const observationsPath = "evidence/observations/inventory-launch-v0.2.json";
const behaviorPath = "evidence/behavior/inventory-wowlua.json";
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const synthetic = (value) =>
  JSON.parse(JSON.stringify(value), (_, item) =>
    typeof item === "string" && /^https?:\/\//.test(item)
      ? item.replace(/^https?:\/\/[^/]+/, "https://example.invalid")
      : item,
  );

// Replay the shape of reviewed launch inputs; these artificial identities are
// not provider entries. No network requests or add-on executions are made.
export function expandFixtures(snapshot, observations, behavior, size) {
  assert.ok(
    Number.isSafeInteger(size) && size >= snapshot.addons.length,
    "Use at least one complete launch cohort",
  );
  const expandedSnapshot = { ...snapshot, addons: [] };
  const expandedObservations = { ...observations, addons: [] };
  const expandedBehavior = { ...synthetic(behavior), results: [] };
  for (let i = 0; i < size; i++) {
    const template = snapshot.addons[i % snapshot.addons.length];
    const addon = synthetic(template);
    const id = `synthetic:${i + 1}`;
    addon.name = `Synthetic ${template.name} ${i + 1}`;
    addon.id = id;
    addon.repository.value.id = i + 1;
    expandedSnapshot.addons.push(addon);
    const observation = observations.addons.find(
      ({ addonId }) => addonId === template.id,
    );
    if (observation)
      expandedObservations.addons.push({
        ...synthetic(observation),
        addonId: id,
      });
    const result = behavior.results.find(
      ({ addonId }) => addonId === template.id,
    );
    if (result)
      expandedBehavior.results.push({ ...synthetic(result), addonId: id });
  }
  return {
    snapshot: expandedSnapshot,
    observations: expandedObservations,
    behavior: expandedBehavior,
  };
}

export function changeRevisions(snapshot, count) {
  return {
    ...snapshot,
    addons: snapshot.addons.map((addon, i) =>
      i < count
        ? {
            ...addon,
            revision: {
              ...addon.revision,
              value: { ...addon.revision.value, sha: "f".repeat(40) },
            },
          }
        : addon,
    ),
  };
}

function time(operation, runs = 7) {
  operation(); // Warm interpreter/ICs before measuring.
  const samples = Array.from({ length: runs }, () => {
    const start = globalThis.performance.now();
    operation();
    return globalThis.performance.now() - start;
  }).sort((a, b) => a - b);
  const round = (ms) => Number(ms.toFixed(2));
  return {
    medianMs: round(samples[Math.floor(samples.length / 2)]),
    p95Ms: round(samples[Math.ceil(0.95 * samples.length) - 1]),
    runs,
  };
}

function bytes(value) {
  const text = json(value);
  return {
    raw: globalThis.Buffer.byteLength(text),
    gzip: gzipSync(text).byteLength,
  };
}

// Scratch-only actual Astro build. Never overwrite evidence files or build
// output in the working checkout. The resulting page is explicitly synthetic.
function build(fixture, withBrowser) {
  mkdirSync(join(root, ".cache"), { recursive: true });
  const scratch = mkdtempSync(join(root, ".cache/scale-"));
  try {
    for (const path of [
      "apps/web/src",
      "apps/web/tsconfig.json",
      "scripts",
      "package.json",
      "evidence",
    ]) {
      const dest = join(scratch, path);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(root, path), dest, { recursive: true });
    }
    // Do not include independent behavior files for real IDs in a synthetic catalog.
    rmSync(join(scratch, "evidence/behavior"), {
      recursive: true,
      force: true,
    });
    for (const [path, value] of [
      [
        "evidence/published.json",
        {
          snapshot: snapshotPath.replace("evidence/", ""),
          observations: observationsPath.replace("evidence/", ""),
        },
      ],
      [snapshotPath, fixture.snapshot],
      [observationsPath, fixture.observations],
      [behaviorPath, fixture.behavior],
    ]) {
      mkdirSync(dirname(join(scratch, path)), { recursive: true });
      writeFileSync(join(scratch, path), json(value));
    }
    symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
    const start = globalThis.performance.now();
    const result = spawnSync(
      process.execPath,
      [join(root, "node_modules/.bin/astro"), "build"],
      {
        cwd: join(scratch, "apps/web"),
        env: {
          ...process.env,
          ASTRO_TELEMETRY_DISABLED: "1",
          WOW_SIGNAL_REVISION: "synthetic-benchmark-do-not-deploy",
          NODE_OPTIONS: "--max-old-space-size=3072",
        },
        encoding: "utf8",
        timeout: 180_000,
      },
    );
    const seconds = Number(
      ((globalThis.performance.now() - start) / 1000).toFixed(2),
    );
    if (result.status !== 0)
      return {
        seconds,
        error:
          result.error?.message ??
          (result.stderr.slice(-1500) ||
            `Build exited ${result.status} (${result.signal})`),
      };
    const directory = join(scratch, "apps/web/dist");
    const page = readFileSync(join(directory, "index.html"));
    const files = readdirSync(directory, { recursive: true })
      .map((path) => statSync(join(directory, path)))
      .filter((stat) => stat.isFile());
    return {
      seconds,
      artifactBytes: files.reduce((sum, stat) => sum + stat.size, 0),
      pageBytes: page.byteLength,
      pageGzipBytes: gzipSync(page).byteLength,
      ...(withBrowser
        ? { browser: browserBenchmark(directory, page.byteLength) }
        : {}),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function browserBenchmark(directory, pageBytes) {
  if (pageBytes > 25 * 1024 ** 2)
    return { skipped: "Page exceeds the Pages per-file size limit" };
  const result = spawnSync(
    "python3",
    [join(root, "scripts/benchmark-catalog-browser.py"), directory],
    { encoding: "utf8", timeout: 60_000 },
  );
  return result.status === 0
    ? JSON.parse(result.stdout)
    : { error: result.error?.message ?? result.stderr.slice(-1500) };
}

function benchmark(fixture, withBuild, withBrowser) {
  const { snapshot, observations, behavior } = fixture;
  const size = snapshot.addons.length;
  const changed = Math.ceil(size * 0.01);
  const revised = changeRevisions(snapshot, changed);
  const assessment = assessEvidence(snapshot, observations);
  const previous = { snapshot, observations, assessment };
  const next = {
    snapshot: revised,
    observations,
    assessment: assessEvidence(revised, observations),
  };
  const documents = [{ source: behaviorPath, data: behavior }];
  const changedIds = new Set(
    revised.addons.slice(0, changed).map(({ id }) => id),
  );
  const delta = { ...revised, addons: revised.addons.slice(0, changed) };
  const deltaObservations = {
    ...observations,
    addons: observations.addons.filter(({ addonId }) =>
      changedIds.has(addonId),
    ),
  };
  const changes = compareRefresh(previous, next);
  assert.equal(changes.changedRevisionAddonIds.length, changed);
  return {
    size,
    changed,
    baselineFullCollectionRequests: size * 5,
    snapshot: bytes(snapshot),
    observations: bytes(observations),
    replayCheckpoint: bytes({ schemaVersion: 1, ...next, changes }),
    fullAssessment: time(() => assessEvidence(revised, observations)),
    changedOnlyAssessment: time(() => assessEvidence(delta, deltaObservations)),
    fullCompare: time(() => compareRefresh(previous, next)),
    behaviorRecords: behavior.results.length,
    behaviorSummarization: time(() =>
      summarizeBehaviorEvidence(assessment, documents),
    ),
    behaviorRecord: bytes(behavior),
    ...(withBuild ? { build: build(fixture, withBrowser) } : {}),
  };
}

if (import.meta.main) {
  const sizeOption = process.argv.find((arg) => arg.startsWith("--size="));
  const sizes = sizeOption ? [Number(sizeOption.slice(7))] : [100, 1000, 10000];
  const snapshot = read(snapshotPath);
  const observations = read(observationsPath);
  const behavior = read(behaviorPath);
  console.log(
    JSON.stringify({
      machine: {
        platform: platform(),
        cpu: cpus()[0].model,
        logicalCpus: availableParallelism(),
        memoryBytes: totalmem(),
        node: process.version,
      },
      provenance: {
        snapshotPath,
        observationsPath,
        behaviorPath,
        actualEntries: snapshot.addons.length,
        synthetic: true,
        changeRate: 0.01,
        providerRequestsPerformed: 0,
      },
    }),
  );
  for (const size of sizes) {
    const fixture = expandFixtures(snapshot, observations, behavior, size);
    console.log(
      JSON.stringify(
        benchmark(
          fixture,
          process.argv.includes("--build") ||
            process.argv.includes("--browser"),
          process.argv.includes("--browser"),
        ),
      ),
    );
  }
}
