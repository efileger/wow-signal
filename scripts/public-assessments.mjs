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
    const checked = Date.parse(pin.release.source.observedAt);
    const attempt = attempts.get(addonId);
    const attempted = attempt ? Date.parse(attempt.attemptedAt) : 0;
    if (attempt?.status === "unavailable" && attempted >= checked) continue;
    const latest = project?.latestRelease;
    if (
      latest?.status === "observed" &&
      latest.tag !== pin.release.tag &&
      Date.parse(latest.source.observedAt) > Math.max(checked, attempted)
    )
      continue;
    ids.add(addonId);
  }
  return ids;
}
