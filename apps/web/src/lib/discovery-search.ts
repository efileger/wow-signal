import type { CatalogScore } from "./catalog-scores";
export const catalogPageSize = 40;
export const notSeenNotice =
  "Not returned by the latest bounded discovery search. Last observation retained; removal is not established.";

export function catalogPagePath(page: number) {
  return page === 1 ? "/catalog/" : `/catalog/page/${page}/`;
}

export function catalogHref(id: string, position: number) {
  return `${catalogPagePath(Math.floor(position / catalogPageSize) + 1)}#${encodeURIComponent(id)}`;
}

export interface SearchEntry {
  id: string;
  name: string;
  terms: string;
  categories: string[];
  categoryLabels: string[];
  href: string;
  assessment: string;
  scoreSource: string;
  scores: CatalogScore[];
  summary?: string;
  support: string;
  notice?: string;
  inventoryComparison?: boolean;
}

// Players may type a straight apostrophe in a displayed name like Bleakfiber’s.
export function searchText(value: string) {
  return value.trim().toLowerCase().replaceAll("’", "'");
}

export function filterDiscovery(
  entries: readonly SearchEntry[],
  query: string,
  category: string,
) {
  const term = searchText(query);
  // A player may know a dotted title for a hyphenated package. Keep
  // repository and alias punctuation literal.
  const packageTerm = term.replaceAll(/\b\.\b/g, "-");
  return entries.filter(
    (entry) =>
      (searchText(entry.terms).includes(term) ||
        (packageTerm !== term &&
          searchText(entry.name).includes(packageTerm))) &&
      (category === "all" || entry.categories.includes(category)),
  );
}

export function resultRange(count: number, page: number) {
  const start = (page - 1) * catalogPageSize;
  return {
    start,
    end: Math.min(start + catalogPageSize, count),
    totalPages: Math.max(1, Math.ceil(count / catalogPageSize)),
  };
}

// Only a stable project fragment can move. Reconstruct the static route
// from the index order so an arbitrary or stale href cannot redirect a visit.
export function movedProject(
  entries: readonly Pick<SearchEntry, "id" | "href">[],
  hash: string,
  currentPath: string,
) {
  const match = /^#github(?::|%3[Aa])([1-9]\d*)$/.exec(hash);
  if (!match) return;
  const id = `github:${match[1]}`;
  const position = entries.findIndex((entry) => entry.id === id);
  if (
    position < 0 ||
    entries.findLastIndex((entry) => entry.id === id) !== position
  )
    return;
  const path = catalogPagePath(Math.floor(position / catalogPageSize) + 1);
  const href = `${path}#${encodeURIComponent(id)}`;
  if (path !== currentPath && entries[position].href === href)
    return { id, href };
}
