// A successful replay may describe a historical release. Compare observations,
// not build time, so the same inputs always publish the same set of cards.
export function publicGroundedIds(snapshot, discovery, inventory, assessments) {
  const projects = new Map(discovery.projects.map((p) => [p.id, p]));
  const revisions = new Map(
    inventory.assessments.map((a) => [a.addonId, a.revision.value.sha]),
  );
  const attempts = new Map(
    (snapshot.assessmentAttempts ?? []).map((a) => [a.addonId, a]),
  );
  const pins = new Map(snapshot.entries.map((e) => [e.addonId, e]));
  const ids = new Set();
  for (const { addonId, tier, revision } of assessments) {
    if (tier !== "assessed") continue;
    const project = projects.get(addonId);
    const known = revisions.get(addonId);
    if (known ? known !== revision : !project) continue;

    const pin = pins.get(addonId);
    const checked = releaseTime(pin.release);
    const attempt = attempts.get(addonId);
    const attempted = attempt ? Date.parse(attempt.attemptedAt) : 0;
    if (attempt?.status === "unavailable" && attempted >= checked) continue;
    const latest = project?.latestRelease;
    if (
      latest?.status === "observed" &&
      latest.tag !== pin.release.tag &&
      releaseTime(latest) > Math.max(checked, attempted)
    )
      continue;
    ids.add(addonId);
  }
  return ids;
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
