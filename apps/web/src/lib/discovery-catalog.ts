import discoveryPointer from "../../../../evidence/discovery/published.json";
import type discoveryShape from "../../../../evidence/discovery/github-topics-pilot.json";
import { categoryLabels } from "../../../../scripts/discover-addons.mjs";
import { loadCatalog, sourceUrl } from "./catalog";
import { behaviorProjects, loadBehavior } from "./behavior";
import {
  loadGroundedCatalog,
  loadGroundedAttempts,
  type GroundedSnapshot,
} from "./grounded-catalog";

import { playerProfile } from "./player-view";

type DiscoveryRelease = {
  source: { url: string; observedAt: string };
} & (
  | { status: "unavailable" }
  | {
      status: "observed";
      id: number;
      tag: string;
      publishedAt: string;
      permalink: string;
    }
);

type DiscoverySnapshot = Omit<typeof discoveryShape, "projects"> & {
  projects: (Omit<(typeof discoveryShape)["projects"][number], "aliases"> & {
    aliases: string[];
    latestRelease?: DiscoveryRelease;
  })[];
};
const snapshots = import.meta.glob<DiscoverySnapshot>(
  "../../../../evidence/discovery/github-topics-*.json",
  { eager: true, import: "default" },
);
const discovery =
  snapshots[`../../../../evidence/discovery/${discoveryPointer.snapshot}`];
if (!discovery) throw new Error("Missing published discovery snapshot");

export function loadDiscoveryCatalog(
  snapshot = discovery!,
  groundedSnapshot?: GroundedSnapshot,
) {
  const catalog = loadCatalog();
  const behavior = loadBehavior(catalog);
  const profiles = new Map(
    catalog.assessments.map((entry) => [entry.addonId, playerProfile(entry)]),
  );
  const projects = new Map(
    snapshot.projects.map((project) => [
      project.id,
      {
        ...project,
        latestRelease: project.latestRelease,
        aliases: project.aliases,
        name: project.project.split("/")[1],
        link: sourceUrl(`https://github.com/${project.project}`),
        assessment: "Discovered · not assessed",
        test: "No independent test recorded",
        inventoryComparison: false,
      },
    ]),
  );
  for (const entry of catalog.assessments) {
    const existing = projects.get(entry.addonId);
    const assessedProject = new URL(entry.source).pathname.slice(1);
    projects.set(entry.addonId, {
      id: entry.addonId,
      project: existing?.project ?? assessedProject,
      name: entry.name,
      link: existing?.link ?? entry.source,
      categories: [...new Set(["inventory", ...(existing?.categories ?? [])])],
      topics: existing?.topics ?? [],
      aliases: [
        ...new Set([
          ...(existing?.aliases ?? []),
          ...(existing && existing.project !== assessedProject
            ? [assessedProject]
            : []),
        ]),
      ],
      availability: existing?.availability ?? "curated",
      sources: existing?.sources ?? [],
      latestRelease: existing?.latestRelease,
      client: entry.compatibility.status,
      assessment:
        entry.score === null
          ? "Inventory assessment incomplete or stale"
          : "Assessed for simple bags and search",
      test: behavior[entry.addonId]?.label ?? "No independent test recorded",
      inventoryComparison: true,
    });
  }
  // Some independently evaluated projects have no discovery topics. Keep
  // their observed identity separate from the topic sample and never rank them.
  for (const project of behaviorProjects) {
    if (!behavior[project.id]?.runs.length) continue;
    const existing = projects.get(project.id);
    projects.set(project.id, {
      ...existing,
      id: project.id,
      project: existing?.project ?? project.repository,
      name: existing?.name ?? project.repository.split("/")[1],
      link:
        existing?.link ?? sourceUrl(`https://github.com/${project.repository}`),
      categories: [
        ...new Set([...(existing?.categories ?? []), project.category]),
      ],
      topics: existing?.topics ?? [],
      aliases: [
        ...new Set([
          ...(existing?.aliases ?? []),
          ...(existing && existing.project !== project.repository
            ? [project.repository]
            : []),
        ]),
      ],
      availability: existing?.availability ?? "curated",
      sources: existing?.sources ?? [],
      latestRelease: existing?.latestRelease,
      client: existing?.client ?? "unknown",
      assessment: existing?.inventoryComparison
        ? existing.assessment
        : "Independent simulation · not ranked",
      test: behavior[project.id].label,
      inventoryComparison: existing?.inventoryComparison ?? false,
    });
  }
  const grounded = loadGroundedCatalog(
    new Map(
      catalog.assessments.map((entry) => [
        entry.addonId,
        entry.revision.value.sha,
      ]),
    ),
    groundedSnapshot,
  );
  const attempts = loadGroundedAttempts(groundedSnapshot);
  const entries = [...projects.values()]
    .map((entry) => {
      const evidence = grounded.get(entry.id);
      const attempt = attempts.get(entry.id);
      // Never replace the owner's manual inventory judgment or independent
      // simulation label with a collection attempt or a documentation signal.
      const assessment =
        entry.inventoryComparison || behavior[entry.id]?.runs.length
          ? entry.assessment
          : evidence?.tier === "assessed"
            ? attempt?.status === "unavailable"
              ? "Pinned release facts assessed · refresh unavailable · not ranked"
              : "Pinned release facts assessed · not ranked"
            : evidence
              ? "Reviewed release · assessment incomplete"
              : attempt
                ? "Assessment attempted · evidence unavailable"
                : entry.assessment;
      return {
        ...entry,
        name: entry.inventoryComparison
          ? entry.name
          : (evidence?.name ?? entry.name),
        assessment,
        grounded: evidence,
        assessmentAttempt: attempt,
        test: behavior[entry.id]?.runs.length
          ? behavior[entry.id].label
          : entry.test,
        behavior:
          !entry.inventoryComparison && behavior[entry.id]?.runs.length
            ? behavior[entry.id]
            : undefined,
        behaviorProject: behaviorProjects.find(({ id }) => id === entry.id),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const labels = categoryLabels as Record<string, string>;
  const categories = Object.entries(labels).filter(([id]) =>
    entries.some((entry) => entry.categories.includes(id)),
  );
  const compatibility: Record<string, string> = {
    declared: "Forever support declared · not tested in game",
    unknown: "Forever support uncertain",
    verified: "In-game tested · worked",
    incompatible: "In-game issue · incompatible",
  };
  return {
    client: catalog.client.name,
    entries,
    categories,
    labels,
    compatibility,
    profiles,
    discoveryCollectedAt: snapshot.collectedAt,
    inventoryCollectedAt: catalog.evidenceCollectedAt,
  };
}

export type DiscoveryCatalog = ReturnType<typeof loadDiscoveryCatalog>;
