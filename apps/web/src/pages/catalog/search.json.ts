import { loadDiscoveryCatalog } from "../../lib/discovery-catalog";
import {
  catalogPagePath,
  catalogPageSize,
  notSeenNotice,
  type SearchEntry,
} from "../../lib/discovery-search";

export function GET() {
  const { entries, labels, compatibility } = loadDiscoveryCatalog();
  const index: SearchEntry[] = entries.map((entry, position) => ({
    id: entry.id,
    name: entry.name,
    terms: [entry.name, entry.project, ...entry.aliases]
      .join(" ")
      .toLowerCase(),
    categories: entry.categories,
    categoryLabels: entry.categories.map((category) => labels[category]),
    href: `${catalogPagePath(Math.floor(position / catalogPageSize) + 1)}#${encodeURIComponent(entry.id)}`,
    assessment: entry.assessment,
    scores: entry.scores,
    summary: entry.summary,
    inventoryComparison: entry.inventoryComparison || undefined,
    support: `${compatibility[entry.client]} · ${entry.test}`,
    ...(entry.availability === "not-seen" ? { notice: notSeenNotice } : {}),
  }));
  return new Response(JSON.stringify(index), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
