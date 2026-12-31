import { assessGroundedEvidence } from "../../../../scripts/grounded-assessment.mjs";
import pilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import snapshot from "virtual:grounded.json";

export interface AssessmentAttempt {
  addonId: string;
  attemptedAt: string;
  status: "collected" | "unchanged" | "unavailable";
  reason: string | null;
  source: Source;
}

type GroundedEntry = (typeof pilot.entries)[number];
export type GroundedSnapshot = Omit<typeof pilot, "entries"> & {
  entries: (GroundedEntry & { documentation: { methodVersion?: string } })[];
  assessmentAttempts?: AssessmentAttempt[];
};

interface Source {
  url: string;
  observedAt: string;
}
interface Signal {
  status: string;
  source: Source | null;
}
interface GroundedAssessment {
  addonId: string;
  name: string;
  revision: string;
  tier: "discovered" | "assessed";
  assessedAt: string | null;
  compatibility: Signal;
  engineering: {
    documentation: Signal;
    verification: Signal & {
      observedRuns: {
        name: string;
        status: string;
        conclusion: string | null;
      }[];
      totalCount: number | null;
    };
  };
  requirements: {
    required: string[];
    optional: string[];
    conflicting: string[];
    manifestUrl: string;
    source: Source;
  } | null;
  tasks: {
    task: string;
    category: string;
    summary: string;
    unknownTopics: string[];
    reportedDefaults: { line: number; quote: string; source: Source }[];
    criteria: {
      id: string;
      label: string;
      status: string;
      evidence: { line: number; quote: string; source: Source } | null;
    }[];
  }[];
  score: null;
  assessmentScope: string;
}

type ReleaseRelation =
  "snapshot-match" | "different-revision" | "current-release-unknown";

export interface GroundedView extends GroundedAssessment {
  documentationMethod: string;
  packageName?: string;
  repository: string;
  releaseTag: string;
  relation: ReleaseRelation;
}

export const assessmentAttemptLabels = {
  collected: "Release evidence collected",
  unchanged: "Release evidence unchanged",
  unavailable: "Assessment attempt unavailable",
};

export function activeSnapshot() {
  return snapshot;
}

export function loadGroundedAttempts(snapshot = activeSnapshot()) {
  return new Map(
    (snapshot.assessmentAttempts ?? []).map((attempt) => [
      attempt.addonId,
      attempt,
    ]),
  );
}

export const releaseRelationLabels: Record<ReleaseRelation, string> = {
  "snapshot-match": "Matches the published inventory snapshot revision.",
  "different-revision":
    "Historical evidence: a different revision from the published inventory snapshot.",
  "current-release-unknown":
    "Pinned historical evidence; current release has not been established by discovery.",
};

// Discovery is keyed by repository ID, independent of the display name or
// aliases. Only the separate inventory snapshot supplies known revisions.
export function loadGroundedCatalog(
  knownRevisions: ReadonlyMap<string, string>,
  snapshot = activeSnapshot(),
  projects?: ReadonlyMap<string, { project: string; aliases: string[] }>,
) {
  const result = assessGroundedEvidence(snapshot) as {
    assessments: GroundedAssessment[];
  };
  const metadata = new Map(
    snapshot.entries.map((entry) => [entry.addonId, entry]),
  );
  return new Map<string, GroundedView>(
    result.assessments.map((assessment) => {
      const entry = metadata.get(assessment.addonId);
      if (!entry) throw new Error("Missing grounded identity metadata");
      // Use the pinned manifest, since release archives can include desktop apps.
      const packageName =
        assessment.compatibility.status === "declared"
          ? entry.manifestPath.match(/(?:^|\/)([a-z0-9][\w.-]*)\.toc$/i)?.[1]
          : undefined;
      const current = knownRevisions.get(assessment.addonId);
      // Automatic pins keep the first repository slug. Wait for discovery
      // and release evidence to agree before replacing it on public pages.
      const project = projects?.get(assessment.addonId);
      const renamed =
        project?.project === entry.repository &&
        project.aliases.some((alias) => alias.split("/")[1] === entry.name) &&
        !current &&
        !pilot.entries.some((pin) => pin.addonId === assessment.addonId);
      const name = renamed ? entry.repository.split("/")[1] : assessment.name;
      const relation: ReleaseRelation = current
        ? current === assessment.revision
          ? "snapshot-match"
          : "different-revision"
        : "current-release-unknown";
      return [
        assessment.addonId,
        {
          ...assessment,
          packageName,
          name:
            packageName && name.toLowerCase() === "addon" ? packageName : name,
          documentationMethod:
            entry.documentation?.methodVersion ?? "grounded-facts-v1",
          repository: entry.repository,
          releaseTag: entry.release.tag,
          relation,
        },
      ];
    }),
  );
}

// Preserve all criterion labels but quote a repeated attributed README line
// just once. Unknown criteria remain separately visible.
export function groupGroundedCriteria(
  criteria: GroundedAssessment["tasks"][number]["criteria"],
) {
  const groups = new Map<
    string,
    {
      labels: string[];
      status: string;
      evidence: GroundedAssessment["tasks"][number]["criteria"][number]["evidence"];
    }
  >();
  for (const criterion of criteria) {
    const { evidence } = criterion;
    const key = evidence
      ? JSON.stringify([evidence.source.url, evidence.line, evidence.quote])
      : criterion.id;
    const group = groups.get(key);
    if (group) group.labels.push(criterion.label);
    else
      groups.set(key, {
        labels: [criterion.label],
        status: criterion.status,
        evidence,
      });
  }
  return [...groups.values()];
}
