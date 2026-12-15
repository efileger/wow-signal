import type { CatalogScore } from "./catalog-scores";
import type { DiscoveryCatalog } from "./discovery-catalog";
import { catalogHref, catalogPageSize, resultRange } from "./discovery-search";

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

export function comparisonSlug(slug: string, page: number) {
  return page === 1 ? slug : `${slug}/page/${page}`;
}

export function comparisonPages(
  group: ReturnType<typeof comparisons>["groups"][number],
) {
  const total = group.rows.length;
  if (total < 2) return [];
  const { totalPages } = resultRange(total, 1);
  return Array.from({ length: totalPages }, (_, i) => {
    const page = i + 1;
    const { start, end } = resultRange(total, page);
    return {
      ...group,
      rows: group.rows.slice(start, end),
      page,
      total,
      totalPages,
    };
  });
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

// Compute membership from the complete catalog before filtering. An open
// page may load a newer index, so skip groups whose counts are out of date.
export function indexPeerRoutes(
  available: ReturnType<typeof peerRoutes>,
  entries: { id: string; scores: CatalogScore[] }[],
) {
  return available.flatMap((route) => {
    const pages = new Map<string, number>();
    for (const entry of entries) {
      if (
        entry.scores.some(
          (score) =>
            "matched" in score &&
            score.task === route.task &&
            score.method === route.method,
        )
      ) {
        pages.set(entry.id, Math.floor(pages.size / catalogPageSize) + 1);
      }
    }
    return pages.size === route.others + 1 ? [{ ...route, pages }] : [];
  });
}

export function peerLink(
  routes: ReturnType<typeof indexPeerRoutes>,
  entry: { id: string; name: string },
  score: CatalogScore,
) {
  if ("range" in score) return;
  const route = routes.find(
    ({ task, method }) => task === score.task && method === score.method,
  );
  const page = route?.pages.get(entry.id);
  if (!route || !page) return;
  const label = `Compare with ${route.others} ${route.others === 1 ? "other" : "others"}`;
  return {
    href: `/compare/${comparisonSlug(route.slug, page)}/#${encodeURIComponent(entry.id)}`,
    label,
    ariaLabel: `${label} · ${score.task} · ${entry.name}`,
  };
}
