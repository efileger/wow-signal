import { summarizeBehaviorEvidence } from "../../../../scripts/behavior-evidence.mjs";
import { loadCatalog } from "./catalog";

export interface BehaviorEvidenceView {
  status: string;
  label: string;
  runs: {
    source: string;
    observedAt: string;
    revision: string;
    stale: boolean;
    client: {
      name: string;
      interface: number;
      build?: string;
      apiBuild?: string;
    };
    harness: {
      name: string;
      revision: string;
      version?: string;
      sourceUrl: string;
    };
    scenarioVersion: number;
    scenarios: {
      id: string;
      label: string;
      outcome: "pass" | "fail" | "unsupported";
      detail: string;
    }[];
    limitations: string[];
  }[];
}

export function loadBehavior(catalog: ReturnType<typeof loadCatalog>) {
  const documents = import.meta.glob("../../../../evidence/behavior/*.json", {
    eager: true,
    import: "default",
  });
  return summarizeBehaviorEvidence(
    catalog,
    Object.entries(documents).map(([path, data]) => ({
      source: path.replace("../../../../", ""),
      data,
    })),
  ) as Record<string, BehaviorEvidenceView>;
}
