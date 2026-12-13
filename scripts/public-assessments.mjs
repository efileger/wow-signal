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
  for (const { addonId, tier, revision } of assessments) {
    if (tier !== "assessed") continue;
    const project = projects.get(addonId);
    const bag = bags.get(addonId);
    if (bag ? bag.revision.value.sha !== revision : !project) continue;

    const pin = pins.get(addonId);
    const checked = releaseTime(pin.release);
    const attempt = attempts.get(addonId);
    const attempted = attempt ? Date.parse(attempt.attemptedAt) : 0;
    if (attempt?.status === "unavailable" && attempted >= checked) continue;
    const confirmed = Math.max(checked, attempted);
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
