import type { GroundedView } from "./grounded-catalog";

type ManualScore = { score: number | null; range: [number, number] };
export type CatalogScore = { task: string; method: string; score: number } & (
  { range: [number, number] } | { matched: number; total: number }
);

const rounded = (value: number) => Number(value.toFixed(1));

// Use only the eligible pin's replayed task criteria. Repeated quotes earn
// no extra credit, and a task without a match has no score.
export function catalogScores(
  manual: ManualScore | undefined,
  manualMethod: string,
  release?: GroundedView,
): CatalogScore[] {
  if (manual?.score != null)
    return [
      {
        task: "Simple bags and search",
        method: manualMethod,
        score: manual.score,
        range: manual.range,
      },
    ];
  if (release?.tier !== "assessed") return [];
  // The active snapshot may contain multiple generations of extraction.
  const method =
    release.documentationMethod === "grounded-facts-v2"
      ? "documented-fit-v2"
      : "documented-fit-v1";
  return release.tasks.flatMap(({ task, criteria }) => {
    const total = criteria.length;
    const matched = criteria.filter(
      ({ status, evidence }) => status === "mentioned" && evidence,
    ).length;
    return matched
      ? [
          {
            task,
            method,
            score: rounded((100 * matched) / total),
            matched,
            total,
          },
        ]
      : [];
  });
}

export function scoreText(result: CatalogScore) {
  const basis =
    "range" in result
      ? `Possible range ${result.range.map(rounded).join("–")}`
      : `${result.matched}/${result.total} README topics`;
  return `${rounded(result.score)}/100 · ${result.task} · ${basis}`;
}
