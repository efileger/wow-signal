import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import pilot from "../evidence/grounded/pilot-2026-11-29.json" with { type: "json" };
import behaviorProjects from "../evidence/behavior-projects.json" with { type: "json" };
import { normalizeRepository } from "./discover-addons.mjs";
import { assessEvidence } from "./assess-evidence.mjs";
import {
  githubRequests,
  inventoryManifestPaths,
  isServiceUnavailable,
} from "./collect-evidence.mjs";
import {
  collectGroundedChecks,
  collectGroundedEvidence,
} from "./collect-grounded-evidence.mjs";
import {
  assessGroundedEvidence,
  canReuseDocumentation,
  evidencePaths,
  isGitObjectId,
  taskProfiles,
  validateAssessmentAttempts,
  validateGroundedEntry,
  validateGroundedZipAssets,
} from "./grounded-assessment.mjs";

export const assessmentBudget = 50;
const requestsPerPin = 7;
const legacyLimit = 10;
const validLimit = (limit) =>
  Number.isSafeInteger(limit) && limit > 0 && limit <= assessmentBudget;
const day = (date) => Math.floor(date / 86_400_000);
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const supported = (categories) =>
  categories.some((category) => Object.hasOwn(taskProfiles, category));
const stableId = /^github:[1-9]\d*$/;

// Retry after seven calendar days or an observed release change. Pinned projects
// remain candidates even after disappearing from bounded topic searches.
export function selectAssessmentCandidates(
  previous,
  discovery,
  now,
  limit,
  inventory = [],
  supplemental = [],
) {
  assert.ok(
    discovery?.schemaVersion === 1 &&
      discovery.provider === "github-topics" &&
      Array.isArray(discovery.projects),
    "Invalid discovery snapshot",
  );
  const pinned = new Map(
    previous.entries.map((entry) => [entry.addonId, entry]),
  );
  const attempts = new Map(
    validateAssessmentAttempts(previous).map((entry) => [entry.addonId, entry]),
  );
  const projects = new Map();
  for (const project of discovery.projects) {
    assert.ok(
      stableId.test(project.id) &&
        Number.isSafeInteger(Number(project.id.slice(7))) &&
        !projects.has(project.id) &&
        typeof project.project === "string" &&
        Array.isArray(project.categories) &&
        project.categories.every((category) => typeof category === "string") &&
        ["seen", "not-seen"].includes(project.availability),
      "Invalid or duplicate discovery identity",
    );
    projects.set(project.id, project);
  }
  const bags = new Map(inventory.map((item) => [item.addonId, item]));
  // Reuse reviewed identities only. No simulation result enters assessment.
  const extras = new Map();
  for (const { id, repository, category } of supplemental) {
    assert.ok(
      stableId.test(id) &&
        Number.isSafeInteger(Number(id.slice(7))) &&
        !extras.has(id) &&
        typeof repository === "string" &&
        supported([category]),
      "Invalid or duplicate supplemental identity",
    );
    extras.set(id, { repository, category });
  }
  const ids = new Set([
    ...projects.keys(),
    ...pinned.keys(),
    ...bags.keys(),
    ...extras.keys(),
  ]);
  const due = [...ids]
    .flatMap((addonId) => {
      const prior = pinned.get(addonId);
      const project = projects.get(addonId);
      const bag = bags.get(addonId);
      const extra = !project && !bag && extras.get(addonId);
      // The inventory refresh already polls unreleased projects. Only a
      // stable packaged release can supply a grounded replacement assessment.
      const release = bag?.compatibility.release?.value;
      if (
        bag &&
        (!release?.assets?.length ||
          bag.revision.value.kind !== "release-tag" ||
          bag.revision.value.ref !== release.tag)
      )
        return [];
      const unscored =
        bag?.score === null &&
        bag.compatibility.declaration.status === "declared" &&
        bag.compatibility.recommendation !== "ineligible" &&
        inventoryManifestPaths.has(addonId);
      const supportedProject = project && supported(project.categories);
      if (
        !prior &&
        !unscored &&
        !extra &&
        !(supportedProject && project.client === "declared")
      )
        return [];
      const categories = new Set(
        extra
          ? [extra.category]
          : supportedProject
            ? project.categories
            : prior?.categories,
      );
      if (unscored) categories.add("inventory");
      const attempt = attempts.get(addonId);
      if (attempt && day(Date.parse(attempt.attemptedAt)) === day(now))
        return [];
      const last =
        attempt?.attemptedAt ??
        prior?.revisionSource?.observedAt ??
        prior?.manifest?.source.observedAt;
      const latest = project?.latestRelease;
      // A known declaration is fetched on SHA change. Release checks alone
      // advance the revision observation date even when the SHA is identical.
      const changed =
        (unscored &&
          last &&
          bag.revision.value.sha !== prior?.revision &&
          Date.parse(bag.compatibility.declaration.source.observedAt) >
            Date.parse(last)) ||
        (prior &&
          latest?.status === "observed" &&
          latest.tag !== prior.release.tag &&
          Date.parse(latest.source.observedAt) > Date.parse(last));
      if (last && !changed && day(now) - day(Date.parse(last)) < 7) return [];
      return [
        {
          addonId,
          extra,
          retained:
            project?.availability === "not-seen" && !bag ? project : undefined,
          categories: [...categories],
          prior,
          last: last ?? "",
          observed: unscored || latest?.status === "observed",
          changed: !!changed,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(!!a.last) - Number(!!b.last) ||
        (a.last
          ? Date.parse(a.last) - Date.parse(b.last)
          : Number(b.observed) - Number(a.observed)) ||
        a.addonId.localeCompare(b.addonId),
    );

  // Take turns even under sustained discovery or frequent release changes.
  // Rotate the first turn by UTC day and let busy queues use all spare slots.
  const queues = [
    due.filter((c) => !c.last),
    due.filter((c) => c.changed),
    due.filter((c) => c.last && !c.changed),
  ];
  const start = day(now) % queues.length;
  const order = [...queues.slice(start), ...queues.slice(0, start)];
  const batch = [];
  for (let row = 0; row < due.length && batch.length < limit; row++) {
    for (const queue of order) {
      if (queue[row]) batch.push(queue[row]);
    }
  }
  return batch.slice(0, limit);
}

// Only complete bounded recursive trees can establish a unique selection.
// Symlinks, submodules and directories are not regular manifests.
export function selectManifest(data, sha, preferredPath, assetNames = []) {
  assert.ok(
    data?.sha === sha &&
      typeof data.truncated === "boolean" &&
      Array.isArray(data.tree),
    "Invalid pinned tree response",
  );
  // For a previously reviewed path, even a large complete tree needs only
  // an exact lookup. Never infer a new path outside the normal bound.
  if (!data.truncated && data.tree.length > 10_000 && preferredPath) {
    const matches = data.tree.filter((item) => item?.path === preferredPath);
    if (
      matches.length === 1 &&
      matches[0].type === "blob" &&
      ["100644", "100755"].includes(matches[0].mode)
    )
      return { path: preferredPath };
  }
  if (data.truncated || data.tree.length > 10_000)
    return {
      reason:
        "Pinned recursive tree is incomplete or exceeds the assessment bound.",
    };
  const files = new Set();
  for (const item of data.tree) {
    assert.ok(
      typeof item?.path === "string" &&
        typeof item.type === "string" &&
        typeof item.mode === "string",
      "Malformed pinned tree entry",
    );
    if (
      item.type !== "blob" ||
      !["100644", "100755"].includes(item.mode) ||
      !/\.toc$/i.test(item.path)
    )
      continue;
    assert.ok(
      item.path
        .split("/")
        .every(
          (part) =>
            part && part !== "." && part !== ".." && !part.includes("\0"),
        ),
      "Invalid manifest path",
    );
    assert.ok(!files.has(item.path), "Duplicate manifest tree entry");
    files.add(item.path);
  }
  // A previously reviewed or selected exact manifest path is stronger than
  // guessing which module to assess from this release's source filenames.
  if (files.has(preferredPath)) return { path: preferredPath };
  if (files.size === 1) return { path: [...files][0] };
  const clientSuffix = /(?:^|[-_. ])(?:forever|camelot)\.toc$/i;
  const variants = [...files].filter((path) =>
    clientSuffix.test(path.split("/").at(-1)),
  );
  if (variants.length === 1) return { path: variants[0] };
  // A package can ship next to test stubs, libraries or option modules.
  // Require every ZIP to name the same top-level add-on, with no ties.
  if (assetNames.length) {
    const candidates = [...files].flatMap((path) => {
      const filename = path.split("/").at(-1);
      const variant = clientSuffix.test(filename);
      const stem = variant
        ? filename.replace(clientSuffix, "")
        : filename.slice(0, -4);
      const root = path === filename;
      return stem && (root || path === `${stem}/${filename}`)
        ? [{ path, stem, root, variant }]
        : [];
    });
    let selected;
    for (const name of assetNames) {
      const matches = candidates.filter(({ stem }) => {
        if (!name.toLowerCase().startsWith(stem.toLowerCase())) return false;
        return /^(?:[-_.]v?\d[\w.-]*)?\.zip$/i.test(name.slice(stem.length));
      });
      const choices = variants.length
        ? matches.filter((item) => item.variant)
        : matches;
      const [choice] = choices;
      // Name.toc may accompany Name_Camelot.toc in the same directory.
      // A different path or a stem that looks like a version is a tie.
      if (
        choices.length !== 1 ||
        (selected && choice !== selected) ||
        matches.some(
          (item) => item.root !== choice.root || item.stem !== choice.stem,
        )
      ) {
        selected = undefined;
        break;
      }
      selected = choice;
    }
    // With several client variants, only accept a single package family.
    // A separate product or a variant buried in a test tree stays ambiguous.
    if (selected && !variants.length) return { path: selected.path };
    const modules = candidates.filter((item) => item.variant);
    if (
      selected &&
      modules.length === variants.length &&
      modules.every(
        (item) =>
          item === selected || item.stem.startsWith(`${selected.stem}_`),
      )
    )
      return { path: selected.path };
  }
  return {
    reason: files.size
      ? "Multiple pinned TOC manifests; Forever/Camelot selection is ambiguous."
      : "No regular pinned TOC manifest found.",
  };
}

const unfinished = (run) => run.status !== "completed" || !run.conclusion;

// Only terminal conclusions understood by the existing check-status replay
// can replace a pending job. A new provider outcome needs explicit handling.
const conclusions = new Set([
  "success",
  "failure",
  "timed_out",
  "action_required",
  "startup_failure",
  "cancelled",
  "stale",
  "neutral",
  "skipped",
]);

// A smaller or unrelated sample must never make an unfinished job look passed.
function resolvesChecks(previous, next) {
  if (!next.value) return false;
  const { runs, totalCount } = next.value;
  const jobs = new Map(runs.map((run) => [run.url, run]));
  return (
    Date.parse(next.source.observedAt) >
      Date.parse(previous.source.observedAt) &&
    totalCount === runs.length &&
    totalCount === jobs.size &&
    totalCount >= previous.value.totalCount &&
    runs.every((run) => {
      const url = URL.parse(run.url);
      return (
        url?.protocol === "https:" &&
        url.href === run.url &&
        run.headSha === next.revision &&
        run.status === "completed" &&
        conclusions.has(run.conclusion)
      );
    }) &&
    previous.value.runs.every((old) => {
      const run = jobs.get(old.url);
      return (
        run &&
        run.headSha === old.headSha &&
        run.name === old.name &&
        (unfinished(old) || old.conclusion === run.conclusion)
      );
    })
  );
}

async function collectCandidate(candidate, get, currentProject) {
  const { addonId, categories, prior } = candidate;
  const base = `/repositories/${addonId.slice(7)}`;
  const unavailable = (reason, source) => ({
    status: "unavailable",
    reason,
    source,
  });
  const repository = await get(base, true);
  if (repository.value === null)
    return unavailable("Public repository is unavailable.", repository.source);
  const repo = repository.value;
  assert.equal(`github:${repo.id}`, addonId, "Repository identity mismatch");
  if (
    repo.private === true &&
    ["private", "internal"].includes(repo.visibility)
  )
    return unavailable("Repository is not public.", repository.source);
  assert.ok(
    repo.private === false &&
      repo.visibility === "public" &&
      typeof repo.full_name === "string" &&
      /^[\w.-]+\/[\w.-]+$/.test(repo.full_name) &&
      repo.full_name.split("/").every((part) => part !== "." && part !== ".."),
    "Invalid public repository identity",
  );
  if (repo.full_name.toLowerCase() === currentProject.toLowerCase())
    return unavailable(
      "The WoW Signal repository is not an assessment target.",
      repository.source,
    );
  if (candidate.extra && repo.full_name !== candidate.extra.repository)
    return unavailable(
      "Supplemental repository name changed.",
      repository.source,
    );
  if (candidate.retained) {
    const current = normalizeRepository(repo);
    if (
      !current ||
      current.client !== "declared" ||
      current.project !== candidate.retained.project ||
      !isDeepStrictEqual(current.categories, candidate.retained.categories)
    ) {
      return unavailable(
        "Retained project identity, categories or Forever topics changed.",
        repository.source,
      );
    }
  }
  const release = await get(`${base}/releases/latest`, true);
  if (release.value === null)
    return unavailable("No latest stable release available.", release.source);
  const {
    tag_name: tag,
    published_at: publishedAt,
    assets,
    draft,
    prerelease,
  } = release.value;
  assert.ok(
    typeof tag === "string" &&
      !!tag &&
      draft === false &&
      prerelease === false &&
      Number.isFinite(Date.parse(publishedAt)) &&
      Array.isArray(assets) &&
      assets.every((asset) => typeof asset?.name === "string" && !!asset.name),
    "Invalid stable release response",
  );
  const zipAssets = {
    source: release.source,
    value: assets
      .filter(({ name }) => /\.zip$/i.test(name))
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  };
  const assetNames = zipAssets.value.map(({ name }) => name);
  if (!assetNames.length)
    return unavailable(
      "Latest stable release has no ZIP asset.",
      release.source,
    );
  const releaseFacts = {
    tag,
    publishedAt,
    assetNames,
    zipAssets,
    source: release.source,
  };
  validateGroundedZipAssets(addonId, releaseFacts);
  const revision = await get(
    `${base}/commits/${encodeURIComponent(tag)}`,
    true,
  );
  if (revision.value === null)
    return unavailable(
      "Release tag cannot be resolved to a commit.",
      revision.source,
    );
  const sha = revision.value?.sha;
  const treeSha = revision.value?.commit?.tree?.sha;
  assert.ok(
    isGitObjectId(sha) &&
      isGitObjectId(treeSha) &&
      sha.length === treeSha.length,
    "Expected consistent full Git commit and tree object IDs",
  );
  const pending =
    prior?.stableRepositoryPaths &&
    prior.revision === sha &&
    prior.checks?.revision === sha &&
    prior.checks.status !== "conflicting" &&
    prior.checks.value?.runs.some(
      (run) => run.headSha === sha && unfinished(run),
    );
  if (
    prior &&
    prior.repository === repo.full_name &&
    prior.revision === sha &&
    prior.release.tag === tag &&
    prior.release.publishedAt === publishedAt &&
    isDeepStrictEqual([...prior.release.assetNames].sort(), assetNames) &&
    isDeepStrictEqual(prior.categories, categories) &&
    // A README 404 is inconclusive even at a fixed SHA. An empty sample is valid.
    prior.documentation?.value != null &&
    canReuseDocumentation(prior) &&
    prior.manifest?.value != null &&
    ["manifest", "documentation", "checks"].every(
      (field) =>
        prior[field]?.revision === sha &&
        prior[field]?.status !== "conflicting",
    )
  ) {
    // A replaced ZIP can keep the same name, tag and source commit.
    // Refresh its own dated evidence independently of revision-pinned facts.
    let entry = prior;
    if (!isDeepStrictEqual(prior.release.zipAssets?.value, zipAssets.value))
      entry = {
        ...prior,
        release: { ...prior.release, assetNames, zipAssets },
      };
    if (pending) {
      const checks = await collectGroundedChecks(prior, get);
      validateGroundedEntry({ ...entry, checks });
      if (resolvesChecks(prior.checks, checks)) entry = { ...entry, checks };
    }
    if (entry !== prior)
      return {
        status: "collected",
        reason: null,
        source: revision.source,
        release,
        entry,
      };
    return {
      status: "unchanged",
      reason: null,
      source: revision.source,
      release,
    };
  }
  const tree = await get(`${base}/git/trees/${treeSha}?recursive=1`, true);
  if (tree.value === null)
    return unavailable("Pinned recursive tree unavailable.", tree.source);
  const selection = selectManifest(
    tree.value,
    treeSha,
    inventoryManifestPaths.get(addonId) ??
      pilot.entries.find((entry) => entry.addonId === addonId)?.manifestPath,
    assetNames,
  );
  if (!selection.path) return unavailable(selection.reason, tree.source);
  const entry = {
    addonId,
    name: prior?.name ?? repo.full_name.split("/")[1],
    repository: repo.full_name,
    categories,
    repositoryVisibility: "public",
    repositorySource: repository.source,
    stableRepositoryPaths: true,
    revision: sha,
    revisionSource: revision.source,
    release: releaseFacts,
    manifestPath: selection.path,
    manifestTree: { revision: sha, sha: treeSha, source: tree.source },
  };
  // Confirm the chosen regular blob before fetching optional README/checks.
  const manifestPath = evidencePaths(entry).manifest;
  const manifest = await get(manifestPath, true);
  if (manifest.value === null)
    return unavailable(
      "Selected pinned manifest unavailable.",
      manifest.source,
    );
  const collected = await collectGroundedEvidence([entry], (path, optional) =>
    path === manifestPath ? manifest : get(path, optional),
  );
  // A missing README can independently require a full collection at the same SHA.
  if (pending && !resolvesChecks(prior.checks, collected.entries[0].checks))
    collected.entries[0].checks = prior.checks;
  if (
    candidate.extra &&
    !collected.entries[0].manifest.value?.interfaces?.includes(
      collected.clientInterface,
    )
  )
    return unavailable(
      "Supplemental release does not declare Forever in the pinned TOC.",
      manifest.source,
    );
  return {
    status: "collected",
    reason: null,
    source: revision.source,
    release,
    entry: collected.entries[0],
  };
}

export async function assessDiscoveredPublished({
  directory = "evidence/grounded",
  discoveryDirectory = "evidence/discovery",
  inventoryDirectory = "evidence",
  supplemental = behaviorProjects,
  token,
  now = () => Date.now(),
  wait = delay,
  limit: override,
  currentProject = process.env.GITHUB_REPOSITORY ?? "efileger/wow-signal",
  request = githubRequests({
    fetcher: fetch,
    clock: () => new Date(now()),
    token,
  }),
} = {}) {
  const pointer = join(directory, "published.json");
  const published = await read(pointer);
  const {
    dailyLimit = legacyLimit,
    lastBatchLimit = legacyLimit,
    lastBatchWasTopUp = false,
    lastBatchFailedId,
  } = published;
  const limit = override ?? dailyLimit;
  assert.ok(
    validLimit(limit) && validLimit(lastBatchLimit),
    "Invalid assessment batch limit",
  );
  assert.match(published.snapshot, /^(?:pilot|refresh)-[a-zA-Z0-9-]+\.json$/);
  const previous = await read(join(directory, published.snapshot));
  const priorAssessment = assessGroundedEvidence(previous);
  const start = now();
  const attempts = new Map(
    validateAssessmentAttempts(previous).map((entry) => [entry.addonId, entry]),
  );
  const alreadyAttempted = [...attempts.values()].filter(
    (a) => day(Date.parse(a.attemptedAt)) === day(start),
  ).length;
  const lastDay = day(Date.parse(published.lastBatchAt));
  assert.ok(
    lastBatchFailedId === undefined ||
      (Number.isFinite(lastDay) &&
        typeof lastBatchFailedId === "string" &&
        stableId.test(lastBatchFailedId) &&
        Number.isSafeInteger(Number(lastBatchFailedId.slice(7))) &&
        day(Date.parse(attempts.get(lastBatchFailedId)?.attemptedAt)) !==
          lastDay),
    "Invalid failed assessment identity",
  );
  const failure = (addonId) => ({ addonId, reason: "Latest release HTTP 503" });
  // A failed read spends one slot but must not advance an observation.
  const failedToday = lastDay === day(start) ? lastBatchFailedId : undefined;
  const metrics = {
    updated: false,
    limit,
    alreadyAttempted: alreadyAttempted + Number(!!failedToday),
    partial: !!failedToday,
    failure: failedToday ? failure(failedToday) : undefined,
    failed: 0,
    requests: 0,
    retries: 0,
    attempted: 0,
    collected: 0,
    unchanged: 0,
    unavailable: 0,
  };
  // Older pointers predate configurable capacity and used ten slots.
  // Allow one increase, never a second pass over today's work or unused slots.
  let topUp = false;
  if (published.lastBatchAt !== undefined) {
    assert.ok(Number.isFinite(lastDay), "Invalid last assessment batch date");
    if (day(start) < lastDay) return metrics;
    topUp = day(start) === lastDay;
    if (topUp && lastBatchWasTopUp) return metrics;
  }
  const available =
    limit - Math.max(metrics.alreadyAttempted, topUp ? lastBatchLimit : 0);
  if (available <= 0) return metrics;
  const discoveryPointer = await read(
    join(discoveryDirectory, "published.json"),
  );
  assert.match(
    discoveryPointer.snapshot,
    /^github-topics-[a-zA-Z0-9-]+\.json$/,
  );
  const discovery = await read(
    join(discoveryDirectory, discoveryPointer.snapshot),
  );
  const active = await read(join(inventoryDirectory, "published.json"));
  const inventory = assessEvidence(
    await read(join(inventoryDirectory, active.snapshot)),
    await read(join(inventoryDirectory, active.observations)),
  );
  const due = selectAssessmentCandidates(
    previous,
    discovery,
    start,
    Infinity,
    inventory.assessments,
    supplemental,
  ).filter(({ addonId }) => addonId !== failedToday);
  const candidates = due.slice(0, available);
  metrics.deferred = due.length - candidates.length;
  if (!candidates.length) return metrics;
  const send = (path, optional) => {
    assert.equal(
      day(start),
      day(now()),
      "Assessment batch crossed UTC day boundary",
    );
    assert.ok(
      ++metrics.requests <= candidates.length * requestsPerPin,
      "Assessment request budget exceeded",
    );
    return request(path, optional);
  };
  const get = async (path, optional) => {
    let result;
    try {
      result = await send(path, optional);
    } catch (error) {
      // Spend only savings from completed pins. Reserve all seven reads
      // for every unfinished pin, including the one in progress.
      if (
        error?.transientGitHubRead !== true ||
        metrics.failed ||
        metrics.retries >= 2 ||
        metrics.requests + 1 > metrics.attempted * requestsPerPin
      )
        throw error;
      await wait(1_000);
      metrics.retries++;
      try {
        result = await send(path, optional);
      } catch (retryError) {
        // A later 503 cannot explain a different initial failure.
        if (
          isServiceUnavailable(retryError, path) &&
          !isServiceUnavailable(error, path)
        )
          throw error;
        throw retryError;
      }
    }
    assert.ok(
      result &&
        Object.hasOwn(result, "value") &&
        result.source?.url === `https://api.github.com${path}` &&
        Number.isFinite(Date.parse(result.source.observedAt)),
      "Malformed assessment observation",
    );
    return result;
  };
  const entries = new Map(
    previous.entries.map((entry) => [entry.addonId, entry]),
  );
  const batch = [];
  let unconfirmed;
  let peer;
  for (const candidate of candidates) {
    const path = `/repositories/${candidate.addonId.slice(7)}/releases/latest`;
    let result;
    try {
      result = await collectCandidate(candidate, get, currentProject);
    } catch (error) {
      if (metrics.partial || !isServiceUnavailable(error, path)) throw error;
      metrics.partial = true;
      metrics.failure = failure(candidate.addonId);
      metrics.failed++;
      metrics.attempted++;
      unconfirmed = error;
      continue;
    }
    const { status, reason, source, entry } = result;
    if (status !== "unavailable") {
      peer = { path, value: result.release.value };
      unconfirmed = undefined;
    }
    if (entry) entries.set(candidate.addonId, entry);
    const attempt = {
      addonId: candidate.addonId,
      attemptedAt: new Date(now()).toISOString(),
      status,
      reason,
      source,
    };
    attempts.set(candidate.addonId, attempt);
    batch.push(attempt);
    metrics.attempted++;
    metrics[status]++;
  }
  // Require a successful release read after the 503. If the failure was
  // last, spend one of its unused reads to reconfirm an earlier peer.
  if (unconfirmed) {
    if (!peer) throw unconfirmed;
    const confirmation = await get(peer.path, true);
    if (!isDeepStrictEqual(confirmation.value, peer.value)) throw unconfirmed;
  }
  const next = {
    ...previous,
    entries: [...entries.values()],
    assessmentAttempts: [...attempts.values()].sort((a, b) =>
      a.addonId.localeCompare(b.addonId),
    ),
  };
  const replay = assessGroundedEvidence(next, priorAssessment, batch);
  const lastBatchAt = new Date(now()).toISOString();
  // A batch belongs to the UTC day on which it began. Record its completion
  // and refuse publishing across midnight to avoid double-counting daily work.
  assert.equal(
    day(start),
    day(Date.parse(lastBatchAt)),
    "Assessment batch crossed UTC day boundary",
  );
  const snapshot = `refresh-${lastBatchAt.replaceAll(":", "-").replace(".", "-")}.json`;
  const candidate = join(directory, `${snapshot}-${randomUUID()}.tmp`);
  const temporaryPointer = `${pointer}-${randomUUID()}.tmp`;
  const content = `${JSON.stringify(next, null, 2)}\n`;
  try {
    await writeFile(candidate, content, { flag: "wx" });
    try {
      await link(candidate, join(directory, snapshot));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      assert.equal(
        await readFile(join(directory, snapshot), "utf8"),
        content,
        "Immutable assessment snapshot collision",
      );
    }
    await writeFile(
      temporaryPointer,
      `${JSON.stringify({ ...published, snapshot, lastBatchAt, lastBatchLimit: limit, lastBatchWasTopUp: topUp, lastBatchFailedId: metrics.failure?.addonId }, null, 2)}\n`,
      { flag: "wx" },
    );
    await rename(temporaryPointer, pointer);
  } finally {
    await rm(candidate, { force: true });
    await rm(temporaryPointer, { force: true });
  }
  return {
    ...metrics,
    updated: true,
    snapshot,
    lastBatchAt,
    durationMs: now() - start,
    assessed: replay.assessed,
    reused: replay.reused,
    batch,
    exceptions: replay.assessments.flatMap(({ addonId, exceptions }) =>
      exceptions.length ? [{ addonId, exceptions }] : [],
    ),
  };
}

if (import.meta.main) {
  try {
    const result = await assessDiscoveredPublished({
      token: process.env.GITHUB_TOKEN,
    });
    if (result.partial)
      console.error(
        `::warning::One assessment failed today for ${result.failure.addonId}. ${result.failure.reason}. Eligible again next UTC day.`,
      );
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
