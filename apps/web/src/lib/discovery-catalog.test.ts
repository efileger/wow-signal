import { describe, expect, it } from "vitest";
import pilot from "../../../../evidence/discovery/github-topics-pilot.json";
import { publicGroundedIds } from "../../../../scripts/public-assessments.mjs";
import { assessGroundedEvidence } from "../../../../scripts/grounded-assessment.mjs";
import { catalogCoverage, loadDiscoveryCatalog } from "./discovery-catalog";
import groundedPilot from "../../../../evidence/grounded/pilot-2026-11-29.json";
import type { AssessmentAttempt, GroundedSnapshot } from "./grounded-catalog";

const craft = "github:1416961253";
const skill = "github:1379474234";
const polestar = "github:1417882268";
const adventure = "github:1383966873";
const recent = "2026-12-10T19:55:27.789Z";
function attempt(
  addonId: string,
  status: AssessmentAttempt["status"],
  tag = groundedPilot.entries.find((pin) => pin.addonId === addonId)?.release
    .tag ?? "v1",
): AssessmentAttempt {
  const endpoint =
    status === "unavailable"
      ? "releases/latest"
      : `commits/${encodeURIComponent(tag)}`;
  return {
    addonId,
    status,
    attemptedAt: recent,
    reason: status === "unavailable" ? "No eligible release" : null,
    source: {
      url: `https://api.github.com/repositories/${addonId.slice(7)}/${endpoint}`,
      observedAt: recent,
    },
  };
}

describe("public assessments", () => {
  it("flags a different add-on's tracker only for the scored README row", () => {
    const snapshot: GroundedSnapshot = structuredClone(groundedPilot);
    const pin = snapshot.entries.find((item) => item.addonId === craft)!;
    pin.categories = ["quests", "inventory"];
    pin.documentation.methodVersion = "grounded-facts-v3";
    const discovery = {
      ...pilot,
      projects: pilot.projects.map((project) => ({
        ...project,
        aliases: project.id === craft ? ["former/ladder"] : [],
      })),
    };
    const tracker = "https://github.com/author/different-addon/issues";
    const row = (link: string) =>
      `| [Tools](https://www.curseforge.com/wow/addons/tools) | Adds quest automation. | [Issues](${link}) |`;
    const read = (...quotes: string[]) => {
      pin.documentation.value = [...quotes, "Search your bags."].map(
        (quote, i) => ({ line: i + 1, quote }),
      );
      return loadDiscoveryCatalog(discovery, snapshot).entries.find(
        (entry) => entry.id === craft,
      )!;
    };
    const result = read(row(tracker));
    expect(result.scores).toMatchObject([
      { task: "Find and progress quests", score: 25, matched: 1, total: 4 },
      { task: "Find stored items and equipment", score: 25 },
    ]);
    expect(result.attributions).toEqual([
      {
        task: result.scores[0].task,
        text: expect.stringContaining("Quest management and rewards"),
      },
    ]);
    expect(result.summary).toContain("author/different-addon");
    expect(result.summary).toContain(result.attributions[0].text);

    for (const first of [
      row(`https://github.com/${pin.repository.toUpperCase()}/issues`),
      row("https://github.com/former/ladder/issues"),
      row(tracker.replace("github.com", "github.com.example")),
      row(tracker.replace("github.com", "github.com@elsewhere.example")),
      row(tracker.replace("different-addon", "..")),
      row(tracker + "/1"),
      `Quest automation has [Issues](${tracker}).`,
      "Adds quest automation.",
    ]) {
      // A later matching row was saved but is not the selected citation.
      const control = read(first, row(tracker));
      expect(control.scores).toEqual(result.scores);
      expect(control.attributions).toEqual([]);
      expect(control.summary).not.toContain("issue tracker");
    }
  });

  it("omits discoveries, simulation-only projects and their unique filters", () => {
    const result = loadDiscoveryCatalog(
      {
        ...pilot,
        projects: [
          { ...pilot.projects[0], id: adventure, categories: ["action-bars"] },
        ],
      },
      groundedPilot,
    );
    expect(result.entries.map(({ id }) => id)).not.toContain(adventure);
    expect(result.entries.map(({ id }) => id)).not.toContain(
      "github:1454614865",
    );
    expect(result.categories.map(([id]) => id)).not.toContain("action-bars");
    expect(
      result.entries.every(
        (entry) =>
          entry.inventoryComparison || entry.grounded?.tier === "assessed",
      ),
    ).toBe(true);
  });

  it("indexes only the selected Forever manifest stem for the eligible identity", () => {
    const snapshot: GroundedSnapshot = structuredClone(groundedPilot);
    const pin = snapshot.entries.find((item) => item.addonId === craft)!;
    const read = () => loadDiscoveryCatalog(pilot, snapshot).entries;
    const project = () => read().find((item) => item.id === craft);
    const original = "craft ladder saintmodx/craft-ladder";
    expect(project()).toMatchObject({
      name: "Craft Ladder",
      terms: original + " craftladder",
    });
    expect(read().find((item) => item.id === skill)?.terms).toBe(
      "skillup forever cjber/skillup-forever skillupforever",
    );
    snapshot.assessmentAttempts = [attempt(craft, "unavailable")];
    expect(read().some((item) => item.terms.includes("craftladder"))).toBe(
      false,
    );
    snapshot.assessmentAttempts = [];

    const { manifest } = pin;
    const source = manifest.source.url;
    function select(path: string) {
      manifest.source.url = source.replace(
        "CraftLadder/CraftLadder.toc",
        path.split("/").map(encodeURIComponent).join("/"),
      );
      pin.manifestPath = path;
    }
    select("PrivateFolder/Pack.Name-1_2.TOC");
    expect(project()?.terms).toBe(original + " pack.name-1_2");
    select("folder/Bad Name.toc");
    expect(project()?.terms).toBe(original);
    select("folder/craft-ladder.toc");
    expect(project()?.terms).toBe(original);
    select("folder/Other.toc");
    manifest.value.interfaces = [123];
    expect(project()?.terms).toBe(original);
    manifest.source.url = source;
    expect(project).toThrow(/revision-pinned/);
    Object.assign(pin, { manifest: null });
    expect(project()?.terms).toBe(original);
  });

  it("updates a repository-derived name only after the pin confirms the rename", () => {
    const snapshot = structuredClone(groundedPilot);
    const pin = snapshot.entries.find((entry) => entry.addonId === craft)!;
    const project = {
      ...pilot.projects.find((entry) => entry.id === craft)!,
      aliases: ["first/OldSlug", "former/AnotherName"],
    };
    const discovery = { ...pilot, projects: [project] };
    const read = () =>
      loadDiscoveryCatalog(discovery, snapshot).entries.find(
        (entry) => entry.id === project.id,
      )!;
    pin.addonId = project.id = "github:9876543210";
    pin.name = "OldSlug";
    const result = read();
    expect(result.name).toBe("craft-ladder");
    expect(result.terms).toContain("saintmodx/craft-ladder");
    expect(result.terms).toContain("first/oldslug");
    expect(result.terms).toContain("former/anothername");
    expect(pin.name).toBe("OldSlug");

    project.project = "newer/unconfirmed";
    expect(read().name).toBe("OldSlug");
    project.project = pin.repository;
    pin.name = "Slug";
    expect(read().name).toBe("Slug");
    pin.name = "Craft Ladder";
    expect(read().name).toBe("Craft Ladder");
    // A label still supported by the declared package is not obsolete.
    project.aliases.push("former/CraftLadder");
    pin.name = "CraftLadder";
    expect(read().name).toBe("CraftLadder");
  });

  it("derives release requirements without a profile and withdraws old declarations", () => {
    const snapshot = structuredClone(groundedPilot);
    const pin = snapshot.entries.find((entry) => entry.addonId === craft)!;
    const discovery = structuredClone(pilot);
    const project = discovery.projects.find((entry) => entry.id === craft)!;
    pin.addonId = project.id = "github:9876543210";
    const read = () =>
      loadDiscoveryCatalog(discovery, snapshot).entries.find(
        (entry) => entry.id === pin.addonId,
      )!;
    expect(
      loadDiscoveryCatalog(discovery, snapshot).profiles.has(pin.addonId),
    ).toBe(false);
    const first = read();
    expect(first.grounded?.requirements).toMatchObject({
      required: [],
      optional: ["AuctionDB", "Auctionator"],
      conflicting: [],
    });
    expect(first.grounded?.tasks[0].unknownTopics).toEqual([]);

    // A previous declaration must disappear before the new manifest arrives.
    const manifest = pin.manifest;
    Object.assign(manifest.value, { requiredDependencies: ["OldData"] });
    expect(read().grounded?.requirements?.required).toEqual(["OldData"]);
    const changed = "b".repeat(40);
    for (const source of [pin.release.source, pin.revisionSource]) {
      source.url = source.url.replace(pin.release.tag, "v-next");
    }
    pin.release.tag = "v-next";
    pin.revision = changed;
    for (const field of [pin.documentation, pin.checks]) {
      field.source.url = field.source.url.replace(field.revision, changed);
      field.revision = changed;
    }
    expect(read().grounded?.requirements).toBeNull();
    expect(read().terms).not.toContain("craftladder");
    Object.assign(manifest.value, {
      requiredDependencies: ["auctionDB", "PriceData"],
    });
    manifest.source.url = manifest.source.url.replace(
      manifest.revision,
      changed,
    );
    manifest.revision = changed;
    const next = read();
    expect(next.grounded?.requirements).toMatchObject({
      required: ["PriceData"],
      conflicting: ["auctionDB"],
      optional: ["Auctionator"],
      manifestUrl: `https://github.com/${pin.repository}/blob/${changed}/${pin.manifestPath}`,
    });
    expect(next.scores).toEqual(first.scores);
    Object.assign(manifest, { status: "conflicting" });
    expect(read().grounded?.requirements).toBeNull();
    expect(read().terms).not.toContain("craftladder");
  });

  it("withdraws unavailable and incomplete assessments and restores a successful recheck", () => {
    const snapshot: GroundedSnapshot = {
      ...groundedPilot,
      entries: groundedPilot.entries.map((entry) =>
        entry.addonId === polestar
          ? { ...entry, documentation: { ...entry.documentation, value: [] } }
          : entry,
      ),
      assessmentAttempts: [
        attempt(craft, "unavailable"),
        attempt(skill, "unchanged"),
        attempt(polestar, "collected"),
        attempt(adventure, "unavailable"),
      ],
    };
    const entries = loadDiscoveryCatalog(pilot, snapshot).entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.size).toBe(entries.length);
    for (const id of [craft, polestar, adventure])
      expect(byId.has(id)).toBe(false);
    expect(byId.get(skill)).toMatchObject({
      assessment: "Documented fit · v1",
      // The December recheck did not replace the November evidence.
      scoreSource: "Release v1.15.6 · Assessed Nov 30, 2026",
      scores: [
        { score: 100, matched: 5, total: 5, method: "documented-fit-v1" },
      ],
      assessmentAttempt: { status: "unchanged" },
      grounded: { tier: "assessed", score: null },
    });
    snapshot.assessmentAttempts = [attempt(craft, "unchanged")];
    expect(
      loadDiscoveryCatalog(pilot, snapshot).entries.find(
        (entry) => entry.id === craft,
      )?.grounded?.tier,
    ).toBe("assessed");
  });

  it("keeps a manual bag review's trade-off with its fit in catalog summaries", () => {
    const { entries, profiles } = loadDiscoveryCatalog(pilot, groundedPilot);
    for (const entry of entries) {
      if (!entry.inventoryComparison) {
        expect(entry.summary).not.toContain("Manual review");
        continue;
      }
      const profile = profiles.get(entry.id);
      if (!profile) {
        expect(entry.summary).toBeUndefined();
        continue;
      }
      expect(entry.summary).toContain(profile.fit);
      expect(entry.summary).toContain(`Manual review · ${profile.tradeoff}`);
    }
  });

  it("requires the current packaged inventory release even at the same commit", () => {
    const { addonId, revision: sha, release } = groundedPilot.entries[0];
    const assessments = assessGroundedEvidence(groundedPilot).assessments;
    const revision = { kind: "release-tag", ref: release.tag, sha };
    const packaged = {
      tag: release.tag,
      assets: release.assetNames.map((name) => ({ name })),
    };
    function included(
      value = revision,
      current: typeof packaged | null = packaged,
      observedAt = "2026-12-04T00:00:00Z",
      assessmentAttempts: AssessmentAttempt[] = [],
    ) {
      const bag = {
        addonId,
        score: null,
        revision: { value },
        compatibility: { release: { value: current, source: { observedAt } } },
      };
      return publicGroundedIds(
        { ...groundedPilot, assessmentAttempts },
        { projects: [] },
        { assessments: [bag] },
        assessments,
      ).has(addonId);
    }
    expect(included({ ...revision, sha: "b".repeat(40) })).toBe(false);
    const branch = { kind: "default-branch", ref: "main", sha };
    expect(included(branch, null)).toBe(false);
    expect(included(branch, null, "2026-11-28T00:00:00Z")).toBe(true);
    const restored = (check: AssessmentAttempt) =>
      included(branch, null, "2026-12-04T00:00:00Z", [check]);
    const rechecked = attempt(addonId, "unchanged");
    expect(restored(rechecked)).toBe(true);
    const delayed = structuredClone(rechecked);
    delayed.source.observedAt = "2026-12-03T00:00:00Z";
    expect(restored(delayed)).toBe(false);
    expect(restored(attempt(addonId, "collected", "v9.9"))).toBe(false);
    const wrongRepo = attempt(craft, "collected", release.tag);
    expect(restored({ ...wrongRepo, addonId })).toBe(false);
    expect(() => included(branch, null, "unknown")).toThrow(
      "Invalid release observation",
    );
    expect(included(revision, { ...packaged, assets: [] })).toBe(false);
    expect(
      included(revision, { ...packaged, assets: [{ name: "notes.txt" }] }),
    ).toBe(false);
    expect(
      included(revision, { ...packaged, assets: [{ name: "other.zip" }] }),
    ).toBe(false);
    expect(
      included({ ...revision, ref: "v-next" }, { ...packaged, tag: "v-next" }),
    ).toBe(false);
    expect(included()).toBe(true);
  });

  it("withholds a superseded pin until a newer assessment check", () => {
    const discovery = {
      ...pilot,
      projects: pilot.projects.map((project) =>
        project.id === craft
          ? {
              ...project,
              latestRelease: {
                status: "observed" as const,
                id: 123,
                tag: "v2",
                publishedAt: "2026-12-02T00:00:00Z",
                permalink:
                  "https://github.com/saintmodx/craft-ladder/releases/tag/v2",
                source: {
                  url: "https://api.github.com/repositories/1416961253/releases/latest",
                  observedAt: "2026-12-03T00:00:00Z",
                },
              },
            }
          : project,
      ),
    };
    expect(
      loadDiscoveryCatalog(discovery, groundedPilot).entries.some(
        (entry) => entry.id === craft,
      ),
    ).toBe(false);
    const broken = structuredClone(groundedPilot);
    broken.entries.find(
      (entry) => entry.addonId === craft,
    )!.release.source.observedAt = "invalid";
    expect(() => loadDiscoveryCatalog(discovery, broken)).toThrow(
      "Invalid release observation",
    );
    const brokenDiscovery = structuredClone(discovery);
    const observed = brokenDiscovery.projects.find(
      (project) => "latestRelease" in project,
    );
    if (observed && "latestRelease" in observed)
      observed.latestRelease.source.observedAt = "invalid";
    expect(() => loadDiscoveryCatalog(brokenDiscovery, groundedPilot)).toThrow(
      "Invalid release observation",
    );
    const rechecked: GroundedSnapshot = structuredClone(groundedPilot);
    const pin = rechecked.entries.find((entry) => entry.addonId === craft)!;
    pin.release.tag = "release/v1 + test";
    rechecked.assessmentAttempts = [
      attempt(craft, "unchanged", pin.release.tag),
    ];
    expect(
      loadDiscoveryCatalog(discovery, rechecked).entries.some(
        (entry) => entry.id === craft,
      ),
    ).toBe(true);
  });

  it("counts tests of listed versions, including failed checks, separately from scores", () => {
    const behavior = {
      bag: { status: "partial" },
      trade: { status: "passed" },
      map: { status: "failed" },
      bars: { status: "conflicting" },
      mail: { status: "unsupported" },
      queue: { status: "stale" },
      hidden: { status: "passed" },
    };
    const inventory = new Map([
      ["bag", { compatibility: { status: "verified" } }],
      ["mail", { compatibility: { status: "incompatible" } }],
      ["queue", { compatibility: { status: "declared" } }],
      ["hidden", { compatibility: { status: "verified" } }],
    ]);
    const entries = [
      "bag",
      "trade",
      "map",
      "bars",
      "mail",
      "queue",
      "other",
    ].map((id) => ({ id, inventoryComparison: id === "bag" }));
    expect(catalogCoverage(entries, behavior, inventory)).toEqual({
      documented: 6,
      manual: 1,
      simulated: 4,
      inGame: 2,
    });
    expect(catalogCoverage([], behavior, inventory)).toEqual({
      documented: 0,
      manual: 0,
      simulated: 0,
      inGame: 0,
    });
  });
});
