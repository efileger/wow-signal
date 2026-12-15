import { assessEvidence } from "../../../../scripts/assess-evidence.mjs";
import published from "../../../../evidence/published.json";

const snapshots = import.meta.glob<{ default: { addons: SnapshotEntry[] } }>(
  "../../../../evidence/snapshots/*.json",
  { eager: true },
);
const judgments = import.meta.glob<{ default: unknown }>(
  "../../../../evidence/observations/*.json",
  { eager: true },
);

interface Source {
  url: string;
  observedAt: string;
}

interface ObservationSource extends Source {
  type: "claimed" | "inspected" | "observed";
}

interface Dimension {
  id: string;
  weight: number;
  rating: number | null;
  status: "current" | "unknown" | "stale" | "conflicting";
  rationale: string;
  observation: { sources: ObservationSource[] } | null;
}

interface Assessment {
  addonId: string;
  name: string;
  revision: {
    value: { kind: string; ref: string; sha: string };
    source: Source;
  };
  compatibility: {
    status: "verified" | "declared" | "incompatible" | "unknown";
    declaration: { value: number[] | null; source: Source };
    runtime: { observation: { sources: ObservationSource[] } | null };
    release: {
      value: {
        id: number;
        tag: string;
        publishedAt: string;
        assets: { id: number; name: string }[];
      } | null;
      source: Source;
    };
    recommendation: "ineligible" | "eligible" | "provisional" | "unknown";
  };
  dimensions: Dimension[];
  score: number | null;
  coverage: { purpose: number; engineering: number; overall: number };
  range: [number, number];
}

interface CatalogResult {
  methodVersion: string;
  evidenceCollectedAt: string;
  observationsAsOf: string;
  client: { name: string; interface: number };
  task: string;
  assessments: Assessment[];
}

interface SnapshotEntry {
  id: string;
  repository: { value: { url: string } };
}

export function sourceUrl(value: string): string {
  const url = URL.parse(value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Expected an HTTP(S) source URL without credentials");
  }
  return url.href;
}

function projectSourceUrl(value: string): string {
  const url = sourceUrl(value);
  if (!url.startsWith("https:")) {
    throw new Error("Add-on project source must be an HTTPS URL");
  }
  return url;
}

export function buildCatalog(
  evidence: { addons: SnapshotEntry[] },
  judgments: unknown,
) {
  // The engine, not the presentation, determines eligibility and order.
  const result = assessEvidence(evidence, judgments) as CatalogResult;
  const sources = new Map(
    evidence.addons.map((addon) => [
      addon.id,
      projectSourceUrl(addon.repository.value.url),
    ]),
  );
  return {
    ...result,
    assessments: result.assessments.map((assessment) => {
      const source = sources.get(assessment.addonId);
      if (!source) throw new Error("Missing source for assessed add-on");
      return { ...assessment, source };
    }),
  };
}

export function loadCatalog() {
  const snapshot =
    snapshots[`../../../../evidence/${published.snapshot}`]?.default;
  const observations =
    judgments[`../../../../evidence/${published.observations}`]?.default;
  if (!snapshot || !observations)
    throw new Error("Published inputs are missing");
  return buildCatalog(snapshot, observations);
}

export function formatNumber(value: number) {
  return Number(value.toFixed(1)).toString();
}

export function evidenceDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
}
