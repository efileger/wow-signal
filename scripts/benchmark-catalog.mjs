import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempDisposableSync,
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
import { assessGroundedEvidence } from "./grounded-assessment.mjs";
import { publicGroundedIds } from "./public-assessments.mjs";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";
import { compareRefresh } from "./refresh-evidence.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const snapshotPath = "evidence/snapshots/inventory-launch.json";
const observationsPath = "evidence/observations/inventory-launch-v0.2.json";
const behaviorPath = "evidence/behavior/inventory-wowlua.json";
const discoveryPath = "evidence/discovery/github-topics-pilot.json";
const discoveryPointerPath = "evidence/discovery/published.json";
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

// The grounded contract requires numeric repository IDs. Use a distinct range
// and synthetic repository paths only in the non-deployable scratch build.
const syntheticPrefix = "github:9000000000";
const pilotPath = "evidence/grounded/pilot-2026-11-29.json";
const pilot = read(pilotPath);
const matchingPin = ({ categories }) =>
  pilot.entries.find((entry) => categories.includes(entry.categories[0]));

export function expandDiscoveryFixtures(discovery, size) {
  assert.ok(Number.isSafeInteger(size) && size >= discovery.projects.length);
  const supported = discovery.projects.filter(matchingPin);
  return {
    ...synthetic(discovery),
    projects: Array.from({ length: size }, (_, index) => {
      const template = synthetic(supported[index % supported.length]);
      const serial = String(index + 1).padStart(5, "0");
      return {
        ...template,
        id: `${syntheticPrefix}${serial}`,
        project: `benchmark-synthetic/benchmark-${serial}-${template.project.split("/")[1]}`,
        aliases: template.aliases.map(
          (_, i) => `benchmark-synthetic/alias-${serial}-${i}`,
        ),
      };
    }),
  };
}

// Replace the active discovery pointer as well as its target in the scratch
// checkout; a later production refresh must not change benchmark input.
export function discoveryScratchInputs(fixture) {
  const entries = fixture.projects.map((project) => {
    const template = matchingPin(project);
    const pin = JSON.parse(
      JSON.stringify(template).replaceAll(template.repository, project.project),
    );
    return {
      ...pin,
      addonId: project.id,
      name: project.project.split("/")[1],
      categories: project.categories,
    };
  });
  return [
    ["evidence/grounded/published.json", { snapshot: "pilot-2026-11-29.json" }],
    [pilotPath, { ...pilot, entries }],
    [
      discoveryPointerPath,
      { snapshot: "github-topics-pilot.json", refreshDays: 1 },
    ],
    [discoveryPath, fixture],
  ];
}

function discoveryRowIds(page) {
  return [
    ...page.toString().matchAll(/<li\b[^>]*\bdata-discovery-row\b[^>]*>/g),
  ].map(([row]) => row.match(/\bdata-id="([^"]+)"/)?.[1]);
}

export function assertSyntheticDiscoveryRows(page, fixture) {
  const ids = discoveryRowIds(page).filter((id) =>
    id?.startsWith(syntheticPrefix),
  );
  assert.deepEqual(
    ids.toSorted(),
    fixture.projects.map(({ id }) => id).toSorted(),
    "Scratch catalog must render every intended synthetic discovery identity exactly once",
  );
  return ids.length;
}

// Validate both static cards and the index against the assessed subset.
// Keep discovery and overlap metrics for the entire input population.
export function publishedCoverage(
  { snapshot, discovery, supplemental, publicIds },
  pages,
  index,
) {
  const inputs = [...snapshot.addons, ...discovery.projects, ...supplemental];
  const ids = [...publicIds].sort();
  assert.deepEqual(
    discoveryRowIds(globalThis.Buffer.concat(pages)).sort(),
    ids,
    "Published benchmark must render every actual catalog identity exactly once",
  );
  assert.deepEqual(
    index.map(({ id }) => id).sort(),
    ids,
    "Published benchmark must index every actual catalog identity exactly once",
  );
  const evidenceTiers = {};
  for (const { assessment } of index) {
    evidenceTiers[assessment] = (evidenceTiers[assessment] ?? 0) + 1;
  }
  return {
    catalogEntries: ids.length,
    discoveryProjects: discovery.projects.length,
    notSeen: discovery.projects.filter(
      ({ availability }) => availability === "not-seen",
    ).length,
    curatedInventoryEntries: snapshot.addons.length,
    supplementalBehaviorProjects: supplemental.length,
    overlap: inputs.length - new Set(inputs.map(({ id }) => id)).size,
    evidenceTiers,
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
// output in the working checkout. Mark every benchmark build non-deployable.
function build(fixture, withBrowser, discoveryMode = false, published = false) {
  try {
    mkdirSync(join(root, ".cache"), { recursive: true });
    using directoryHandle = mkdtempDisposableSync(join(root, ".cache/scale-"));
    const scratch = directoryHandle.path;
    for (const path of [
      "apps/web/src",
      "apps/web/public",
      "apps/web/tsconfig.json",
      "apps/web/astro.config.mjs",
      "scripts",
      "package.json",
      "evidence",
    ]) {
      const dest = join(scratch, path);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(root, path), dest, { recursive: true });
    }
    // Do not include independent behavior files for real IDs in a synthetic catalog.
    if (!discoveryMode)
      rmSync(join(scratch, "evidence/behavior"), {
        recursive: true,
        force: true,
      });
    const replacements = published
      ? []
      : discoveryMode
        ? discoveryScratchInputs(fixture)
        : [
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
          ];
    for (const [path, value] of replacements) {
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
          WOW_SIGNAL_REVISION: published
            ? "published-benchmark-do-not-deploy"
            : "synthetic-benchmark-do-not-deploy",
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
    const page = readFileSync(
      join(directory, discoveryMode ? "catalog/index.html" : "index.html"),
    );
    const index = discoveryMode
      ? readFileSync(join(directory, "catalog/search.json"))
      : null;
    const allCatalogPages = discoveryMode
      ? [
          page,
          ...readdirSync(join(directory, "catalog"), { recursive: true })
            .filter((path) => /^page\/\d+\/index\.html$/.test(path))
            .map((path) => readFileSync(join(directory, "catalog", path))),
        ]
      : [];
    const syntheticRows =
      discoveryMode && !published
        ? assertSyntheticDiscoveryRows(
            globalThis.Buffer.concat(allCatalogPages),
            fixture,
          )
        : null;
    if (discoveryMode && !published) {
      assert.deepEqual(
        JSON.parse(index)
          .filter(({ id }) => id.startsWith(syntheticPrefix))
          .map(({ id }) => id)
          .toSorted(),
        fixture.projects.map(({ id }) => id).toSorted(),
      );
    }
    const files = readdirSync(directory, { recursive: true })
      .map((path) => statSync(join(directory, path)))
      .filter((stat) => stat.isFile());
    return {
      seconds,
      artifactBytes: files.reduce((sum, stat) => sum + stat.size, 0),
      pageBytes: page.byteLength,
      pageGzipBytes: gzipSync(page).byteLength,
      ...(discoveryMode
        ? {
            ...(published
              ? publishedCoverage(fixture, allCatalogPages, JSON.parse(index))
              : { syntheticRows }),
            staticPages: allCatalogPages.length,
            largestCatalogPageBytes: Math.max(
              ...allCatalogPages.map((html) => html.byteLength),
            ),
            searchIndexBytes: index.byteLength,
            searchIndexGzipBytes: gzipSync(index).byteLength,
          }
        : {}),
      ...(withBrowser
        ? {
            browser: browserBenchmark(
              directory,
              page.byteLength,
              discoveryMode,
              published,
            ),
          }
        : {}),
    };
  } catch (error) {
    // Report failures from setup, build and cleanup without losing later samples.
    return { error: error.message };
  }
}

function browserBenchmark(directory, pageBytes, discoveryMode, published) {
  if (pageBytes > 25 * 1024 ** 2)
    return { skipped: "Page exceeds the Pages per-file size limit" };
  const result = spawnSync(
    "python3",
    [
      join(root, "scripts/benchmark-catalog-browser.py"),
      directory,
      ...(discoveryMode ? ["--discovery"] : []),
      ...(published ? ["--published"] : []),
    ],
    { encoding: "utf8", timeout: discoveryMode ? 120_000 : 60_000 },
  );
  if (result.status !== 0)
    return {
      error:
        result.error?.message ??
        (result.stderr.slice(-1500) ||
          `Browser exited ${result.status} (${result.signal})`),
    };
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { error: "Missing or invalid browser JSON" };
  }
}

export function buildSucceeded(result, withBrowser) {
  if (!Number.isFinite(result?.artifactBytes) || result.error !== undefined)
    return false;
  if (!withBrowser) return true;
  const { browser } = result;
  return (
    browser?.detailOpened === true &&
    browser.horizontalOverflow === false &&
    browser.error === undefined &&
    browser.skipped === undefined &&
    browser.failure === undefined
  );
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

function benchmarkPublished(withBrowser) {
  const inventory = read("evidence/published.json");
  const discovery = read(discoveryPointerPath);
  const grounded = read("evidence/grounded/published.json");
  const paths = {
    inventory: `evidence/${inventory.snapshot}`,
    observations: `evidence/${inventory.observations}`,
    discovery: `evidence/discovery/${discovery.snapshot}`,
    grounded: `evidence/grounded/${grounded.snapshot}`,
    supplemental: "evidence/behavior-projects.json",
  };
  const fixture = {
    snapshot: read(paths.inventory),
    observations: read(paths.observations),
    discovery: read(paths.discovery),
    supplemental: read(paths.supplemental),
  };
  const assessment = assessEvidence(fixture.snapshot, fixture.observations);
  const pins = read(paths.grounded);
  fixture.publicIds = publicGroundedIds(
    pins,
    fixture.discovery,
    assessment,
    assessGroundedEvidence(pins).assessments,
  );
  for (const { score, addonId } of assessment.assessments) {
    if (score !== null) fixture.publicIds.add(addonId);
  }
  return {
    synthetic: false,
    providerRequestsPerformed: 0,
    paths,
    inputBytes: Object.fromEntries(
      Object.entries(paths).map(([name, path]) => [
        name,
        statSync(join(root, path)).size,
      ]),
    ),
    retainedEvidenceBytes: readdirSync(join(root, "evidence"), {
      recursive: true,
    })
      .map((path) => statSync(join(root, "evidence", path)))
      .filter((stat) => stat.isFile())
      .reduce((sum, stat) => sum + stat.size, 0),
    rankableInventory: assessment.assessments.filter(
      ({ score }) => score !== null,
    ).length,
    pinnedGroundedInputs: pins.entries.length,
    inventoryAssessment: time(() =>
      assessEvidence(fixture.snapshot, fixture.observations),
    ),
    build: build(fixture, withBrowser, true, true),
  };
}

function main() {
  const sizeOption = process.argv.find((arg) => arg.startsWith("--size="));
  const sizes = sizeOption ? [Number(sizeOption.slice(7))] : [100, 1000, 10000];
  const discoveryMode = process.argv.includes("--discovery");
  const withBrowser = process.argv.includes("--browser");
  const published = process.argv.includes("--published");
  const withBuild =
    published ||
    discoveryMode ||
    withBrowser ||
    process.argv.includes("--build");
  function report(sample) {
    console.log(JSON.stringify(sample));
    if (withBuild && !buildSucceeded(sample.build, withBrowser))
      process.exitCode = 1;
  }
  assert.ok(
    !published || (!sizeOption && !discoveryMode),
    "--published uses unmodified active evidence, not a synthetic size",
  );
  const machine = {
    platform: platform(),
    cpu: cpus()[0].model,
    logicalCpus: availableParallelism(),
    memoryBytes: totalmem(),
    node: process.version,
  };
  if (published) {
    report({ machine, ...benchmarkPublished(withBrowser) });
    return;
  }
  const snapshot = read(snapshotPath);
  const observations = read(observationsPath);
  const behavior = read(behaviorPath);
  const discovery = discoveryMode ? read(discoveryPath) : null;
  console.log(
    JSON.stringify({
      machine,
      provenance: discoveryMode
        ? {
            discoveryPath,
            pilotPath,
            actualEntries: discovery.projects.length,
            retainedRealInventoryEntries: snapshot.addons.length,
            synthetic: true,
            providerRequestsPerformed: 0,
          }
        : {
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
    if (discoveryMode) {
      const fixture = expandDiscoveryFixtures(discovery, size);
      report({
        size,
        discoveryInput: bytes(fixture),
        realInventoryEntries: snapshot.addons.length,
        build: build(fixture, withBrowser, true),
      });
      continue;
    }
    const fixture = expandFixtures(snapshot, observations, behavior, size);
    report(benchmark(fixture, withBuild, withBrowser));
  }
}

if (import.meta.main) main();
