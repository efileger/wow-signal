import type { CatalogScore } from "./catalog-scores";
export const catalogPageSize = 40;
export const notSeenNotice =
  "Not returned by the latest bounded discovery search. Last observation retained; removal is not established.";

export function catalogPagePath(page: number) {
  return page === 1 ? "/catalog/" : `/catalog/page/${page}/`;
}

export interface SearchEntry {
  id: string;
  name: string;
  terms: string;
  categories: string[];
  categoryLabels: string[];
  href: string;
  assessment: string;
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
