import discoveryPointer from "../../../../evidence/discovery/published.json";
import type discoveryShape from "../../../../evidence/discovery/github-topics-pilot.json";
import { categoryLabels } from "../../../../scripts/discover-addons.mjs";
import { publicGroundedIds } from "../../../../scripts/public-assessments.mjs";
import { catalogScores } from "./catalog-scores";
import { loadCatalog, sourceUrl } from "./catalog";
import { behaviorProjects, loadBehavior } from "./behavior";
import {
  activeSnapshot,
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
  groundedSnapshot: GroundedSnapshot = activeSnapshot(),
) {
  const catalog = loadCatalog();
  const behavior = loadBehavior(catalog, groundedSnapshot.entries);
  const inventory = new Map(
    catalog.assessments.map((entry) => [entry.addonId, entry]),
  );
  const profiles = new Map(
    catalog.assessments.map((entry) => [entry.addonId, playerProfile(entry)]),
  );
  const projects = new Map(
    snapshot.projects.map((project) => [
      project.id,
      {
        ...project,
        latestRelease: project.latestRelease,
        aliases: project.aliases ?? [],
        name: project.project.split("/")[1],
        link: sourceUrl(`https://github.com/${project.project}`),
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
      inventoryComparison: entry.score !== null,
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
  const eligible = publicGroundedIds(
    groundedSnapshot,
    snapshot,
    catalog,
    grounded.values(),
  );
  // A simulation can add evidence to a listing, never create one.
  for (const project of behaviorProjects) {
    const existing = projects.get(project.id);
    if (!existing) {
      const pin = grounded.get(project.id);
      if (pin && eligible.has(project.id))
        projects.set(project.id, {
          id: project.id,
          project: pin.repository,
          name: pin.name,
          link: sourceUrl(`https://github.com/${pin.repository}`),
          categories: [project.category],
          topics: [],
          aliases: [],
          availability: "curated",
          sources: [],
          latestRelease: undefined,
          client: pin.compatibility.status,
          inventoryComparison: false,
        });
      continue;
    }
    if (!behavior[project.id]?.runs.length) continue;
    existing.categories = [
      ...new Set([...existing.categories, project.category]),
    ];
    if (existing.project !== project.repository)
      existing.aliases = [
        ...new Set([...existing.aliases, project.repository]),
      ];
  }
  const entries = [...projects.values()]
    .filter((entry) => entry.inventoryComparison || eligible.has(entry.id))
    .map((entry) => {
      const evidence = eligible.has(entry.id)
        ? grounded.get(entry.id)
        : undefined;
      const attempt = evidence && attempts.get(entry.id);
      const scores = catalogScores(
        inventory.get(entry.id),
        catalog.methodVersion,
        evidence,
      );
      if (!scores.length)
        throw new Error(`Missing catalog score for ${entry.id}`);
      const topics = evidence?.tasks.flatMap((task) =>
        task.criteria
          .filter((criterion) => criterion.status === "mentioned")
          .map((criterion) => criterion.label),
      );
      const name = entry.inventoryComparison
        ? entry.name
        : (evidence?.name ?? entry.name);
      const terms = [name, entry.project, ...entry.aliases]
        .join(" ")
        .toLowerCase();
      const stem = evidence?.packageName?.toLowerCase();
      return {
        ...entry,
        name,
        terms: stem && !terms.includes(stem) ? `${terms} ${stem}` : terms,
        assessment: entry.inventoryComparison
          ? "Manual estimate"
          : scores[0].method.replace("documented-fit-", "Documented fit · "),
        scores,
        summary: entry.inventoryComparison
          ? profiles.get(entry.id)?.fit
          : topics && `Release documentation mentions ${topics.join(", ")}.`,
        grounded: evidence,
        assessmentAttempt:
          attempt?.status === "unavailable" ? undefined : attempt,
        test: behavior[entry.id]?.label ?? "No independent test recorded",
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
    coverage: catalogCoverage(entries, behavior, inventory),
    categories,
    labels,
    compatibility,
    profiles,
    discoveryCollectedAt: snapshot.collectedAt,
    inventoryCollectedAt: catalog.evidenceCollectedAt,
  };
}

// The public entries already contain one listing per stable ID, even when
// multiple tasks or methods apply. Discovery topics cannot verify in-game use.
export function catalogCoverage(
  entries: { id: string; inventoryComparison: boolean }[],
  behavior: Record<string, { status: string }>,
  inventory: ReadonlyMap<string, { compatibility: { status: string } }>,
) {
  const counts = { documented: 0, manual: 0, simulated: 0, inGame: 0 };
  const executed = ["passed", "partial", "failed", "conflicting"];
  for (const { id, inventoryComparison } of entries) {
    if (inventoryComparison) counts.manual++;
    else counts.documented++;
    if (executed.includes(behavior[id]?.status)) counts.simulated++;
    const status = inventory.get(id)?.compatibility.status;
    if (status === "verified" || status === "incompatible") counts.inGame++;
  }
  return counts;
}

export type DiscoveryCatalog = ReturnType<typeof loadDiscoveryCatalog>;
