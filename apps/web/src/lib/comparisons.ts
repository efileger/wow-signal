import type { CatalogScore } from "./catalog-scores";
import type { DiscoveryCatalog } from "./discovery-catalog";
import { catalogHref } from "./discovery-search";

// Each catalog covers one client. Its per-entry client field is the
// compatibility declaration, not a separate game version.
export function comparisons({ entries }: DiscoveryCatalog) {
  const results = entries.flatMap((entry, position) =>
    entry.scores.flatMap((score) => {
      if ("range" in score) return [];
      const release = entry.grounded;
      const task = release?.tasks.find((task) => task.task === score.task);
      if (!task || !release)
        throw new Error(`Missing scored task for ${entry.id}`);
      return [
        { entry, score, task, release, href: catalogHref(entry.id, position) },
      ];
    }),
  );
  const groups = Array.from(
    Map.groupBy(results, ({ score }) =>
      JSON.stringify([score.task, score.method]),
    ).values(),
    (rows) => {
      const { task, method } = rows[0].score;
      const category = rows[0].task.category;
      return { task, method, category, slug: `${category}-${method}`, rows };
    },
  ).sort(
    (a, b) => a.task.localeCompare(b.task) || a.method.localeCompare(b.method),
  );
  return {
    groups,
    manual: entries
      .filter((entry) => entry.inventoryComparison)
      .flatMap((entry) => entry.scores),
  };
}

// Send only the available routes to filtered search, never the evidence
// or a copy of the catalog. Counts refer to the full, unfiltered index.
export function peerRoutes(model: DiscoveryCatalog) {
  return comparisons(model)
    .groups.filter((group) => group.rows.length > 1)
    .map(({ task, method, slug, rows }) => ({
      task,
      method,
      slug,
      others: rows.length - 1,
    }));
}

export function peerLink(
  routes: ReturnType<typeof peerRoutes>,
  entry: { id: string; name: string },
  score: CatalogScore,
) {
  if ("range" in score) return;
  const route = routes.find(
    ({ task, method }) => task === score.task && method === score.method,
  );
  if (!route) return;
  const label = `Compare with ${route.others} ${route.others === 1 ? "other" : "others"}`;
  return {
    href: `/compare/${route.slug}/#${encodeURIComponent(entry.id)}`,
    label,
    ariaLabel: `${label} · ${score.task} · ${entry.name}`,
  };
}
