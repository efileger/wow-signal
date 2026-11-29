import {
  evidenceIsStale,
  evidenceStaleAfter,
} from "../../../../scripts/freshness.mjs";
const evidenceDate = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));

// The no-script fallback is deterministic; compute age on the reader's visit
// so a failed refresh does not leave a misleading baked-in "fresh" status.
export function freshnessText(collectedAt: string, now?: number): string {
  return now !== undefined && evidenceIsStale(collectedAt, now)
    ? "Source checks are 14 days old or more. Check the add-on pages for changes."
    : `Source checks may be outdated from ${evidenceDate(evidenceStaleAfter(collectedAt))}.`;
}

export function updateEvidenceFreshness() {
  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-evidence-freshness]",
  )) {
    const collectedAt = element.dataset.collectedAt;
    if (collectedAt) {
      const now = Date.now();
      element.textContent = freshnessText(collectedAt, now);
      element.dataset.stale = String(evidenceIsStale(collectedAt, now));
    }
  }
}
