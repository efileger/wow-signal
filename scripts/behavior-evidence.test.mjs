import { describe, expect, it } from "vitest";
import originalInventory from "../evidence/behavior/inventory-wowlua.json";
import akRetest from "../evidence/behavior/akforeverbags-v0-6-0.json";
import launch from "../evidence/snapshots/inventory-launch.json";
import refreshedInventory from "../evidence/snapshots/inventory-2026-11-30T00-33-41.254Z.json";
import observations from "../evidence/observations/inventory-launch-v0.2.json";
import { assessEvidence } from "./assess-evidence.mjs";
import tidyPilot from "../evidence/behavior/action-bars-tidy.json";
import behaviorProjects from "../evidence/behavior-projects.json";
import { summarizeBehaviorEvidence } from "./behavior-evidence.mjs";

const revision = "a".repeat(40);
const previousRevision = "b".repeat(40);
const catalog = {
  client: { name: "World of Warcraft: Forever", interface: 16001 },
  assessments: [
    {
      addonId: "github:1",
      revision: { value: { sha: revision } },
      score: 80,
      compatibility: { status: "incompatible", recommendation: "ineligible" },
    },
    { addonId: "github:2", revision: { value: { sha: revision } } },
  ],
};
function run(outcomes = ["pass"], overrides = {}) {
  return {
    source: "evidence/behavior/example.json",
    data: {
      schemaVersion: 1,
      evidenceKind: "simulated",
      observedAt: "2026-11-29T15:00:00Z",
      client: { ...catalog.client, build: "1.60.1" },
      harness: {
        name: "Example harness",
        revision: "abc123",
        sourceUrl: "https://example.com/harness",
      },
      scenarioVersion: 1,
      results: [
        {
          addonId: "github:1",
          revision,
          scenarios: outcomes.map((outcome, index) => ({
            id: `scenario-${index}`,
            label: `Example scenario ${index}`,
            detail: `Example result: ${outcome}`,
            outcome,
          })),
          limitations: ["Not an actual client"],
        },
      ],
      ...overrides,
    },
  };
}
const summary = (...documents) => summarizeBehaviorEvidence(catalog, documents);

describe("independent simulated evidence", () => {
  it("retains the simulation as history after a same-commit release change", () => {
    const doc = {
      source: "evidence/behavior/inventory-wowlua.json",
      data: originalInventory,
    };
    for (const result of originalInventory.results) {
      const replay = (change) => {
        const assessed = assessEvidence(
          globalThis.structuredClone(launch),
          observations,
        );
        const addon = assessed.assessments.find(
          (a) => a.addonId === result.addonId,
        );
        change(addon.compatibility.release, addon.revision.value);
        const before = globalThis.structuredClone(addon);
        const status = summarizeBehaviorEvidence(assessed, [doc])[
          result.addonId
        ];
        expect(addon).toEqual(before);
        return status;
      };
      expect(
        replay((release) => {
          release.value.assets[0].downloads++;
          release.source.observedAt = "2026-12-15T00:00:00Z";
        }).status,
      ).toBe("partial");
      for (const change of [
        (release, revision) => {
          release.value.tag = revision.ref = "retag";
        },
        (_release, revision) => {
          revision.kind = "default-branch";
        },
        (release) => {
          release.value = null;
        },
        (release) => {
          release.value.assets = [];
        },
        (release) => {
          release.value.assets[0].id++;
        },
        (release) => {
          release.value.assets[0].name = "other.zip";
        },
      ]) {
        expect(replay(change)).toMatchObject({
          status: "stale",
          label: expect.stringMatching(/package/i),
          runs: [
            {
              stale: true,
              release: result.release,
              scenarios: result.scenarios,
            },
          ],
        });
      }
    }
  });

  it("withholds package credit when recorded provenance conflicts with probe pins", () => {
    for (const patch of [{ assetId: 1 }, { archiveSha256: "f".repeat(64) }]) {
      const data = globalThis.structuredClone(akRetest);
      Object.assign(data.results[0], patch);
      const doc = { source: "evidence/behavior/test.json", data };
      const replay = summarizeBehaviorEvidence(
        assessEvidence(refreshedInventory, observations),
        [doc],
      );
      expect(replay[data.results[0].addonId].status).toBe("stale");
    }
  });

  it("replays the new AKForeverBags release without carrying old behavior or score forward", () => {
    const catalog = assessEvidence(refreshedInventory, observations);
    const addonId = akRetest.results[0].addonId;
    const original = {
      source: "evidence/behavior/inventory-wowlua.json",
      data: originalInventory,
    };
    const retest = {
      source: "evidence/behavior/akforeverbags-v0-6-0.json",
      data: akRetest,
    };
    expect(summarizeBehaviorEvidence(catalog, [original])[addonId].status).toBe(
      "stale",
    );
    const evidence = summarizeBehaviorEvidence(catalog, [original, retest])[
      addonId
    ];
    expect(evidence.status).toBe("partial");
    expect(evidence.runs.map(({ stale }) => stale)).toEqual([true, false]);
    expect(evidence.runs[1].scenarios.map(({ outcome }) => outcome)).toEqual([
      "pass",
      "pass",
      "unsupported",
      "unsupported",
      "pass",
      "unsupported",
    ]);
    expect(
      catalog.assessments.find((entry) => entry.addonId === addonId).score,
    ).toBeNull();
  });

  it("requires both releases when the catalog shows grounded evidence for an unscored inventory project", () => {
    const [run] = akRetest.results;
    const data = assessEvidence(
      globalThis.structuredClone(refreshedInventory),
      observations,
    );
    const entry = data.assessments.find((a) => a.addonId === run.addonId);
    expect(entry.score).toBeNull();
    const release = entry.compatibility.release.value;
    const pin = {
      addonId: run.addonId,
      revision: run.revision,
      release: {
        tag: release.tag,
        assetNames: release.assets.map((a) => a.name),
      },
    };
    const replay = (changes) =>
      summarizeBehaviorEvidence(
        data,
        [{ source: "evidence/behavior/test.json", data: akRetest }],
        [],
        [{ ...pin, ...changes }],
      )[run.addonId].status;
    expect(replay({})).toBe("partial");
    const zip = release.assets[0];
    const observed = (id) =>
      replay({
        release: {
          ...pin.release,
          zipAssets: { value: [{ name: zip.name, id }] },
        },
      });
    expect(observed(zip.id)).toBe("partial");
    expect(observed(zip.id + 1)).toBe("stale");
    expect(
      replay({ release: { ...pin.release, assetNames: ["Replaced.zip"] } }),
    ).toBe("stale");
    expect(replay({ release: { ...pin.release, tag: "v0.7.0" } })).toBe(
      "stale",
    );
    expect(replay({ revision: previousRevision })).toBe("stale");
    release.assets[0].id++;
    expect(replay({})).toBe("stale");
  });

  it("replays the released action-bar pilot if its revision joins the assessed cohort", () => {
    const release = tidyPilot.results[0];
    const tidyCatalog = {
      client: catalog.client,
      assessments: [
        {
          addonId: release.addonId,
          revision: {
            value: {
              sha: release.revision,
              kind: "release-tag",
              ref: release.release,
            },
          },
          compatibility: {
            release: {
              value: {
                tag: release.release,
                assets: [
                  { id: release.assetId, name: "Tidy-v0.3.5-forever.zip" },
                ],
              },
            },
          },
        },
      ],
    };
    const documents = [
      { source: "evidence/behavior/tidy.json", data: tidyPilot },
    ];
    const evidence = summarizeBehaviorEvidence(tidyCatalog, documents)[
      release.addonId
    ];
    expect(evidence.status).toBe("partial");
    expect(
      evidence.runs[0].scenarios.map(({ id, outcome }) => [id, outcome]),
    ).toEqual([
      ["load", "pass"],
      ["default-path", "pass"],
      ["enable-replacement", "pass"],
      ["configuration", "pass"],
      ["layout-and-bindings", "unsupported"],
    ]);
    expect(() => summarizeBehaviorEvidence(catalog, documents)).toThrow(
      /Unknown or invalid add-on revision/,
    );
  });

  it("associates Tidy with the independent supplemental project, without treating its older test as current", () => {
    const documents = [
      { source: "evidence/behavior/action-bars-tidy.json", data: tidyPilot },
    ];
    const [project] = behaviorProjects;
    const tested = tidyPilot.results[0];
    expect(project.id).toBe(tested.addonId);
    expect(
      summarizeBehaviorEvidence(catalog, documents, behaviorProjects)[
        project.id
      ],
    ).toMatchObject({
      status: "stale",
      runs: [{ revision: tested.revision, stale: true, release: "v0.3.5" }],
    });
    expect(
      summarizeBehaviorEvidence(catalog, documents, [
        { ...project, revision: tested.revision },
      ])[project.id].status,
    ).toBe("stale");
    const pinned = { addonId: project.id, revision: tested.revision };
    const fromPin = (release) =>
      summarizeBehaviorEvidence(catalog, documents, behaviorProjects, [
        { ...pinned, release },
      ])[project.id].status;
    const assetNames = ["Tidy-v0.3.5-forever.zip"];
    expect(fromPin({ tag: tested.release, assetNames })).toBe("partial");
    const observed = (id) =>
      fromPin({
        tag: tested.release,
        assetNames,
        zipAssets: { value: [{ name: assetNames[0], id }] },
      });
    expect(observed(tested.assetId)).toBe("partial");
    expect(observed(tested.assetId + 1)).toBe("stale");
    expect(
      fromPin({
        tag: tested.release,
        assetNames: ["Other.zip", ...assetNames],
        zipAssets: {
          value: [
            { name: "Other.zip", id: tested.assetId },
            { name: assetNames[0], id: tested.assetId + 1 },
          ],
        },
      }),
    ).toBe("stale");
    expect(fromPin({ tag: "retag", assetNames })).toBe("stale");
    expect(fromPin({ tag: tested.release, assetNames: ["new.zip"] })).toBe(
      "stale",
    );
    expect(fromPin(null)).toBe("stale");
    // A newer release must not inherit the matching simulation of the
    // historical identity record, even after a successful assessment.
    expect(
      summarizeBehaviorEvidence(
        catalog,
        documents,
        [{ ...project, revision: tested.revision }],
        [{ addonId: project.id, revision: project.revision }],
      )[project.id].status,
    ).toBe("stale");
    expect(() =>
      summarizeBehaviorEvidence(catalog, documents, [
        { ...project, id: "github:1" },
      ]),
    ).toThrow();
    expect(() =>
      summarizeBehaviorEvidence(catalog, documents, [
        { ...project, repository: "../Tidy" },
      ]),
    ).toThrow();
    expect(() =>
      summarizeBehaviorEvidence(catalog, documents, [project, project]),
    ).toThrow();
  });

  it("distinguishes passing, failing, partial coverage, unsupported and missing", () => {
    expect(summary(run())["github:1"].status).toBe("passed");
    expect(summary(run(["fail"]))["github:1"].status).toBe("failed");
    expect(summary(run(["pass", "unsupported"]))["github:1"].status).toBe(
      "partial",
    );
    expect(summary(run(["unsupported"]))["github:1"].status).toBe(
      "unsupported",
    );
    expect(summary(run())["github:2"].status).toBe("missing");
    expect(summary()["github:1"].status).toBe("missing");
  });

  it("retains both outcomes when comparable observations disagree", () => {
    const first = run();
    const second = run(["fail"], { observedAt: "2026-11-29T16:00:00Z" });
    second.source = "evidence/behavior/example-second.json";
    const evidence = summary(first, second)["github:1"];
    expect(evidence.status).toBe("conflicting");
    expect(evidence.runs.map(({ scenarios }) => scenarios[0].outcome)).toEqual([
      "pass",
      "fail",
    ]);
    expect(evidence.runs.map(({ source }) => source)).toEqual([
      first.source,
      second.source,
    ]);
  });

  it("does not call different harness builds a contradictory repeat", () => {
    const first = run();
    const second = run(["fail"], {
      harness: { ...first.data.harness, revision: "other-build" },
    });
    second.source = "evidence/behavior/other-harness.json";
    expect(summary(first, second)["github:1"].status).toBe("failed");
  });

  it("requires an emulated build only for executed scenarios", () => {
    expect(() => summary(run(["pass"], { client: catalog.client }))).toThrow();
    expect(
      summary(run(["unsupported"], { client: catalog.client }))["github:1"]
        .status,
    ).toBe("unsupported");
  });

  it("retains and labels stale revisions without affecting current results", () => {
    const old = run(["fail"]);
    old.data.results[0].revision = previousRevision;
    expect(summary(old)["github:1"]).toMatchObject({
      status: "stale",
      runs: [{ stale: true, revision: previousRevision }],
    });
    const current = run();
    current.source = "evidence/behavior/retest.json";
    const evidence = summary(old, current)["github:1"];
    expect(evidence.status).toBe("passed");
    expect(evidence.runs.map(({ stale }) => stale)).toEqual([true, false]);
  });

  it("fails closed on mismatched target, invalid dates, evidence type and inputs", () => {
    for (const override of [
      { schemaVersion: 2 },
      { evidenceKind: "real-client" },
      { scenarioVersion: 2 },
      { client: { name: "Other game", interface: 16001 } },
      { client: { ...catalog.client, interface: 99999 } },
      { observedAt: "yesterday" },
      {
        harness: { name: "x", revision: "a", sourceUrl: "javascript:void(0)" },
      },
      {
        harness: {
          name: "x",
          revision: "a",
          sourceUrl: "https://a:b@example.com",
        },
      },
    ])
      expect(() => summary(run(["pass"], override))).toThrow();
    for (const patch of [
      { addonId: "github:unknown" },
      { revision: "not a sha" },
      { scenarios: [] },
      { limitations: [] },
      {
        scenarios: [
          { id: "load", label: "Load", detail: "bad", outcome: "error" },
        ],
      },
      {
        scenarios: [
          run().data.results[0].scenarios[0],
          run().data.results[0].scenarios[0],
        ],
      },
    ]) {
      const input = run();
      Object.assign(input.data.results[0], patch);
      expect(() => summary(input)).toThrow();
    }
  });

  it("does not touch scores, compatibility, or the source record", () => {
    const input = run();
    const before = JSON.parse(JSON.stringify({ catalog, input }));
    summary(input);
    expect({ catalog, input }).toEqual(before);
  });
});
