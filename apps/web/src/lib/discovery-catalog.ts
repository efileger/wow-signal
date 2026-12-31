import discoveryPointer from "../../../../evidence/discovery/published.json";
import type discoveryShape from "../../../../evidence/discovery/github-topics-pilot.json";
import { categoryLabels } from "../../../../scripts/discover-addons.mjs";
import { publicGroundedIds } from "../../../../scripts/public-assessments.mjs";
import { catalogScores } from "./catalog-scores";
import { evidenceDate, loadCatalog, sourceUrl } from "./catalog";
import { behaviorProjects, loadBehavior } from "./behavior";
import {
  activeSnapshot,
  groupGroundedCriteria,
  loadGroundedCatalog,
  loadGroundedAttempts,
  type GroundedSnapshot,
  type GroundedView,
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

// Some READMEs list other add-ons in a three-column directory. Only
// annotate selected rows, without treating a tracker as proof of ownership.
function citationAttributions(release: GroundedView, repositories: string[]) {
  const known = [release.repository, ...repositories].map((name) =>
    name.toLowerCase(),
  );
  return release.tasks.flatMap(({ task, criteria }) =>
    groupGroundedCriteria(criteria).flatMap(({ labels, evidence }) => {
      if (!evidence) return [];
      const cells = evidence.quote.split("|").map((cell) => cell.trim());
      const [start, addon, description, issues, end] = cells;
      if (
        cells.length !== 5 ||
        start ||
        end ||
        !description ||
        !/^\[[^\]]+\]\(https:\/\/www\.curseforge\.com\/wow\/addons\/[\w-]+\)$/i.test(
          addon,
        )
      )
        return [];
      const tracker =
        /^\[Issues\]\(https:\/\/github\.com\/([a-z0-9]+(?:-[a-z0-9]+)*\/(?=[\w.-]*\w)[\w.-]+)\/issues\)$/i.exec(
          issues,
        )?.[1];
      if (!tracker || known.includes(tracker.toLowerCase())) return [];
      return [
        {
          task,
          text: `Check which add-on offers this feature. The README row for “${labels.join(", ")}” links to the issue tracker for ${tracker}.`,
        },
      ];
    }),
  );
}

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
    projects,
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
      // A reviewed bag may also have a README pin. Date the score the
      // player actually sees, independent of the last discovery check.
      let scoreSource;
      if (entry.inventoryComparison) {
        scoreSource = `Reviews as of ${evidenceDate(catalog.observationsAsOf)}`;
      } else {
        if (!evidence?.assessedAt)
          throw new Error(`Missing assessment date for ${entry.id}`);
        scoreSource = `Release ${evidence.releaseTag} · Assessed ${evidenceDate(evidence.assessedAt)}`;
      }
      const topics = evidence?.tasks.flatMap((task) =>
        task.criteria
          .filter((criterion) => criterion.status === "mentioned")
          .map((criterion) => criterion.label),
      );
      const attributions =
        evidence && !entry.inventoryComparison
          ? citationAttributions(evidence, [entry.project, ...entry.aliases])
          : [];
      const name = entry.inventoryComparison
        ? entry.name
        : (evidence?.name ?? entry.name);
      const terms = [name, entry.project, ...entry.aliases]
        .join(" ")
        .toLowerCase();
      const stem = evidence?.packageName?.toLowerCase();
      const profile = profiles.get(entry.id);
      const manualSummary = profile
        ? `${profile.fit} Manual review · ${profile.tradeoff}`
        : undefined;
      return {
        ...entry,
        name,
        terms: stem && !terms.includes(stem) ? `${terms} ${stem}` : terms,
        assessment: entry.inventoryComparison
          ? "Manual estimate"
          : scores[0].method.replace("documented-fit-", "Documented fit · "),
        scoreSource,
        scores,
        attributions,
        summary: entry.inventoryComparison
          ? manualSummary
          : topics &&
            [
              `Release documentation mentions ${topics.join(", ")}.`,
              ...attributions.map(({ text }) => text),
            ].join(" "),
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
