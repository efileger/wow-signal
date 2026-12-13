import supplemental from "../evidence/behavior-projects.json" with { type: "json" };

// The reviewed category identifies the task. Only release evidence can establish
// a match, and without discovery topics the pinned TOC must declare Forever.
function matchesSupplemental(project, pin, attempt) {
  if (!pin?.stableRepositoryPaths || !pin.release?.tag) return false;
  // Manual refresh checks the ID, then resolves the tag by repository name.
  const stable = `https://api.github.com/repositories/${project.id.slice(7)}`;
  const base = pin.manifestTree
    ? stable
    : `https://api.github.com/repos/${project.repository}`;
  const commit = `/commits/${encodeURIComponent(pin.release.tag)}`;
  // A retained attempt may refer to a different tag. Use the time of the
  // actual matching check, not when the collector finished the attempt.
  const rechecked =
    ["collected", "unchanged"].includes(attempt?.status) &&
    attempt.source.url === stable + commit;
  return (
    pin.repository === project.repository &&
    pin.categories.length === 1 &&
    pin.categories[0] === project.category &&
    pin.release.source?.url === `${base}/releases/latest` &&
    pin.revisionSource?.url === base + commit &&
    pin.release.assetNames?.some((name) => /\.zip$/i.test(name)) &&
    ((pin.revision === project.revision &&
      pin.release.tag === project.release) ||
      Math.max(
        releaseTime(pin.release),
        rechecked ? Date.parse(attempt.source.observedAt) : 0,
      ) >= Date.parse(project.observedAt))
  );
}

// A successful replay may describe a historical release. Compare observations,
// not build time, so the same inputs always publish the same set of cards.
export function publicGroundedIds(snapshot, discovery, inventory, assessments) {
  const projects = new Map(discovery.projects.map((p) => [p.id, p]));
  const bags = new Map(inventory.assessments.map((a) => [a.addonId, a]));
  const attempts = new Map(
    (snapshot.assessmentAttempts ?? []).map((a) => [a.addonId, a]),
  );
  const pins = new Map(snapshot.entries.map((e) => [e.addonId, e]));
  const ids = new Set();
  for (const { addonId, tier, revision, compatibility } of assessments) {
    if (tier !== "assessed") continue;
    if (!projects.has(addonId) && compatibility.status === "declared") {
      const extra = supplemental.find((item) => item.id === addonId);
      if (
        extra &&
        matchesSupplemental(extra, pins.get(addonId), attempts.get(addonId))
      )
        projects.set(addonId, extra);
    }
    const project = projects.get(addonId);
    const bag = bags.get(addonId);
    if (bag ? bag.revision.value.sha !== revision : !project) continue;

    const pin = pins.get(addonId);
    const attempt = attempts.get(addonId);
    const confirmed = confirmedReleaseTime(pin, attempt);
    if (
      attempt?.status === "unavailable" &&
      Date.parse(attempt.attemptedAt) >= confirmed
    )
      continue;
    // A withdrawn release can leave the default branch at the same commit.
    if (
      bag &&
      releaseTime(bag.compatibility.release) > confirmed &&
      !matchesPackage(bag, pin.release)
    )
      continue;
    const latest = project?.latestRelease;
    if (
      latest?.status === "observed" &&
      latest.tag !== pin.release.tag &&
      releaseTime(latest) > confirmed
    )
      continue;
    ids.add(addonId);
  }
  return ids;
}

function matchesPackage(bag, pin) {
  const { kind, ref } = bag.revision.value;
  const release = bag.compatibility.release.value;
  return (
    kind === "release-tag" &&
    ref === pin.tag &&
    release?.tag === pin.tag &&
    pin.assetNames.length > 0 &&
    pin.assetNames.every(
      (name) =>
        /\.zip$/i.test(name) &&
        release.assets?.some((asset) => asset.name === name),
    )
  );
}

function releaseTime(release) {
  const observedAt = release?.source?.observedAt;
  if (
    typeof observedAt !== "string" ||
    !Number.isFinite(Date.parse(observedAt))
  )
    throw new Error("Invalid release observation");
  return Date.parse(observedAt);
}

// A manual refresh can leave an attempt for a different tag in the snapshot.
// Only the actual source observation can reconfirm the pinned release.
function confirmedReleaseTime(pin, attempt) {
  const checked = releaseTime(pin.release);
  if (!["collected", "unchanged"].includes(attempt?.status)) return checked;
  const expected = `https://api.github.com/repositories/${pin.addonId.slice(7)}/commits/${encodeURIComponent(pin.release.tag)}`;
  return attempt.source.url === expected
    ? Math.max(checked, releaseTime(attempt))
    : checked;
}
