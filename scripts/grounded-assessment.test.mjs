import { readFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  assessGroundedEvidence,
  extractDocumentation,
  isGitObjectId,
  methodVersion,
} from "./grounded-assessment.mjs";
import { collectGroundedEvidence } from "./collect-grounded-evidence.mjs";
import { assessEvidence } from "./assess-evidence.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const pilot = read("../evidence/grounded/pilot-2026-11-29.json");
const legacySnapshot = read("../evidence/snapshots/inventory-launch.json");
const legacyJudgments = read(
  "../evidence/observations/inventory-launch-v0.2.json",
);

describe("grounded Git object IDs", () => {
  it.each(["a".repeat(40), "a".repeat(64)])(
    "accepts complete Git object ID %s",
    (value) => {
      expect(isGitObjectId(value)).toBe(true);
    },
  );
  it.each([
    "a".repeat(39),
    "a".repeat(41),
    "a".repeat(63),
    "a".repeat(65),
    "a".repeat(39) + "\n",
    "G".repeat(64),
    "A".repeat(40),
    null,
    123,
  ])("rejects malformed Git object ID %s", (value) => {
    expect(isGitObjectId(value)).toBe(false);
  });
});

describe("grounded fact assessments", () => {
  it.each([
    // Bleakfiber/BleakfibersActionBars-Forever@044365e1b5da6eb952dd60312179500b9986398c README L41
    [
      "action-bars",
      "* **10 Independent Bars**: Bar 1 (Main Action Bar), Bars 2–5, Pet Bar, Stance/Shapeshift Bar, Totem Bar, Micro Menu Bar, and Dedicated Bags Bar.",
    ],
    // Bleakfiber/BleakfibersUnitToggles-Forever@51c97a7ba34d80fa2d85f648e92f3f722b800dc1 README L40
    [
      "unit-frames",
      "* **20 Granular CVar Controls**: Complete control over player names, NPC names, guild titles, honor titles, pets, minions, totems, and nameplates.",
    ],
    // Phiir42/VeinKeeper@d68e5dad3562226c3ffa381191dd4f834637566a README L24
    [
      "navigation",
      "- World map pins also appear on neighbouring zones and continent maps. Hover for ores seen, time since mined, fastest respawn seen, visits and distance. Click for a waypoint (TomTom if installed); shift + right-click forgets the spot.",
    ],
    // Bencepo/VendorFloor@704bdf380f5fd1d77cf9addfba38ff623e22923b README L13
    [
      "economy",
      "- **Market Flips.** Auctions far below their usual price (median of up to 14 days of price history, 3 days minimum), with the net profit after the 5% auction house cut. Can be switched off in the settings.",
    ],
    // Jordinarily/murgle@91d4c3ae48a25aab9778458431d11cb256429394 README L119
    [
      "utility",
      "- **Auto repair & Guild repair:** Automatically repairs gear at capable merchants with optional guild bank funding.",
    ],
    // HappyWinMore/SyndicatorGearViewer@67b52ad01460c71a28beaa0387a90533785f271b README L11
    [
      "inventory",
      "- Character-sheet-style equipment viewer with item quality borders, empty-slot icons, tooltips and shift-click item links.",
    ],
    // keebleton/pog-guild-tools@841217d94d79ec6faaccc87a4da37498f6ef3f7f README L5
    [
      "professions",
      "Everything your guild needs in one window: a message board and group finder, profiles, raid rosters, attendance, a loot log, a crafting directory, raid plans, and a few games to play while you wait for the summon.",
    ],
    // ca33u/chainlog@a29a74d10942dc822196d86400cc5a26430d0f9c README L10
    [
      "quests",
      "- **Whole chains**: a dungeon quest together with all its prerequisites (earlier steps, optional lead-ins) and follow-ups, in the order you do them.",
    ],
  ])("retains exact release README evidence for %s", (category, quote) => {
    const excerpts = extractDocumentation("# Overview\n" + quote, [category]);
    expect(excerpts).toEqual([{ line: 2, quote }]);
  });

  it("keeps other tasks out of quest navigation and inventory search", () => {
    const trainer = "Visit your trainer by following a map pin.";
    const search = "A complete item search also records its book.";
    expect(extractDocumentation(trainer, ["quests"])).toEqual([]);
    expect(extractDocumentation(search, ["inventory"])).toEqual([]);
    expect(
      extractDocumentation("A map pin guides you to the next quest.", [
        "quests",
      ]),
    ).toHaveLength(1);
    expect(
      extractDocumentation("Search your bags by item name.", ["inventory"]),
    ).toHaveLength(1);
  });

  it("counts Rummage's coordinated bag search once on v3 without rewriting v2", () => {
    const input = read(
      "../evidence/grounded/refresh-2026-12-13T18-37-42-185Z.json",
    );
    const pin = input.entries.find((e) => e.addonId === "github:1432516620");
    const quote =
      "Search and sort your bags and bank in a single list in WoW: Forever.";
    expect(pin.documentation.value[0]).toEqual({ line: 3, quote });
    const prior = assessGroundedEvidence(input);
    const mentions = (result) =>
      result.assessments
        .find((a) => a.addonId === pin.addonId)
        .tasks[0].criteria.filter((c) => c.status === "mentioned");
    expect(prior.methodVersion).toBe("grounded-facts-v2");
    expect(mentions(prior).map((c) => c.id)).toEqual(["unified", "categories"]);

    pin.documentation.methodVersion = "grounded-facts-v3";
    const updated = assessGroundedEvidence(input, prior);
    expect(updated).toMatchObject({
      methodVersion: "grounded-facts-v3",
      assessed: 1,
      reused: input.entries.length - 1,
    });
    expect(mentions(updated).map((c) => c.id)).toEqual([
      "unified",
      "search",
      "categories",
    ]);
    expect(mentions(updated)[1].evidence).toEqual({
      line: 3,
      quote,
      source: pin.documentation.source,
    });
    expect(assessGroundedEvidence(input, updated).assessed).toBe(0);

    pin.documentation.value.push({ line: 60, quote });
    expect(mentions(assessGroundedEvidence(input))).toEqual(mentions(updated));
    pin.documentation.value = extractDocumentation(
      "A complete item search also records its book.\nAdds a search box to the macro icon picker.\nSearch the auction house and sort your bags.",
      ["inventory"],
    );
    expect(mentions(assessGroundedEvidence(input)).map((c) => c.id)).toEqual([
      "unified",
    ]);
  });

  it("keeps historical plan entries out of current Short Royalty citations", () => {
    const pin = read(
      "../evidence/grounded/refresh-2026-12-13T18-37-42-185Z.json",
    ).entries.find((e) => e.addonId === "github:1441619021");
    const citations = () => {
      const [item] = assessGroundedEvidence({
        ...pilot,
        entries: [pin],
      }).assessments;
      return Object.fromEntries(
        item.tasks[0].criteria
          .filter((c) => c.evidence)
          .map((c) => [c.id, c.evidence.line]),
      );
    };
    const current = { recipes: 305, prices: 753, crafting: 49 };
    expect(citations()).toEqual({ ...current, route: 645, materials: 642 });
    expect(pin.documentation.value.find((q) => q.line === 647).quote).toContain(
      "removed for now",
    );
    pin.documentation.methodVersion = "grounded-facts-v3";
    expect(citations()).toEqual(current);
  });

  it("skips version-prefixed task history but keeps checklists and independent prose", () => {
    const markdown = [
      "- [x] **v0.4.5**: **Shopping list**",
      "* [X] __V0.4.8__: cheapest levelling route",
      "+ [x] `Version 1.2`: shopping list",
      "1. [X] [1.0.3](changes): shopping list",
      "2. [ ] v1.0.4: shopping list",
      "- [x] **Version: 1.2**: Shopping list",
      "> - [x] **v1.2.3**: Shopping list",
      "> > 3) [X] **Version:** v1.3: shopping list",
      "- [x] 1.5 gold per item on the shopping list.",
      "- [x] Add a recipe to your shopping list in v0.7.",
      "Hold Shift to see where to learn a recipe (v0.6.0).",
    ];
    expect(extractDocumentation(markdown.join("\n"), ["professions"])).toEqual([
      { line: 9, quote: markdown[8] },
      { line: 10, quote: markdown[9] },
      { line: 11, quote: markdown[10] },
    ]);
  });

  it("does not treat generic labels, badges, placeholders or unrelated search as task evidence", () => {
    const categories = [
      "action-bars",
      "unit-frames",
      "utility",
      "economy",
      "navigation",
      "quests",
      "professions",
      "inventory",
    ];
    const markdown = [
      "WoW Forever: action bars, unit frames, utility, auction house and minimap",
      "Popular add-on with 100,000 downloads.",
      "# Shopping list",
      "**Tags**: auto repair",
      "- **Topics**: map pins",
      "- [ ] Auto repair",
      "![Map pins][badge]",
      "| Category | Auction house prices |",
      "If numeric input is out of range, retry.",
      "- **TODO**: add quest chains",
      "[Price history](https://example.com/release)",
      "![Map pins](https://example.com/badge)",
      "Adds a search box to the macro icon picker.",
      "Requires Auctionator.",
      "- **Topics:** shopping list, map pins, auto loot",
    ].join("\n");
    expect(extractDocumentation(markdown, categories)).toEqual([]);
  });

  it("replays real pinned samples without inventing ratings or compatibility", () => {
    const result = assessGroundedEvidence(pilot);
    const { assessments, assessed, reused } = result;
    expect(result.methodVersion).toBe("grounded-facts-v1");
    expect([assessed, reused]).toEqual([4, 0]);
    expect(assessGroundedEvidence(pilot).assessments).toEqual(assessments);
    for (const entry of assessments) {
      expect(entry.tier).toBe("assessed");
      expect(entry.score).toBeNull();
      for (const task of entry.tasks) {
        expect(task).not.toHaveProperty("watchFor");
        expect(task.unknownTopics).toEqual(
          task.criteria
            .filter((criterion) => !criterion.evidence)
            .map((criterion) => criterion.label),
        );
      }
      expect(entry.eligibility).toBe("provisional");
      expect(entry.compatibility.status).toBe("declared");
      expect(
        entry.tasks.every(({ criteria }) =>
          criteria.every(
            ({ status, evidence }) =>
              status !== "mentioned" ||
              evidence.source.url.includes(entry.revision),
          ),
        ),
      ).toBe(true);
    }
    const skillUp = assessments.find(({ name }) => name === "SkillUp Forever");
    expect(skillUp.engineering.verification.status).toBe("mixed");
    expect(skillUp.exceptions).toContain("non-passing check runs");
    expect(skillUp.tasks[0].criteria.map(({ status }) => status)).toEqual(
      Array(5).fill("mentioned"),
    );
    const ladder = assessments.find(({ name }) => name === "Craft Ladder");
    expect(ladder.requirements.optional).toEqual(["AuctionDB", "Auctionator"]);
    expect(
      ladder.engineering.verification.observedRuns.map(({ name }) => name),
    ).toEqual(["release"]);
    const bags = assessments.find(({ name }) => name === "BetterBags");
    const legacy = assessEvidence(
      legacySnapshot,
      legacyJudgments,
    ).assessments.find(({ name }) => name === "BetterBags");
    expect(bags.revision).toBe(legacy.revision.value.sha);
    expect(bags.compatibility.status).toBe(legacy.compatibility.status);
    expect(legacy.score).toBe(60);
    expect(
      legacy.dimensions.find(({ id }) => id === "releaseVerification").rating,
    ).toBe(3);
    expect(bags.engineering.verification.status).toBe("passed");
    expect(bags.engineering.verification.scope).toMatch(/not proof/);
  });

  it("keeps negated and optional README mentions out of release cautions", () => {
    const input = clone(pilot);
    const pin = input.entries[1];
    pin.categories = ["utility"];
    pin.documentation.methodVersion = methodVersion;
    const quote = "No automatic junk selling. Auto-repair is optional.";
    pin.documentation.value = extractDocumentation(quote, pin.categories);
    const result = assessGroundedEvidence(input).assessments[1];
    expect(result.tasks[0].criteria[0].evidence.quote).toBe(quote);
    expect(result.tasks[0].unknownTopics).toContain("Combat alerts");
    expect(result.requirements.required).toEqual([]);
    expect(result.tasks[0]).not.toHaveProperty("watchFor");
  });

  it("reports incomplete rather than passed when successful checks accompany cancellation or pending runs", () => {
    const input = clone(pilot);
    input.entries = [input.entries[0]];
    const sample = input.entries[0].checks.value;
    const test = sample.runs.find(({ name }) => name === "test");
    test.conclusion = "cancelled";
    const cancelled = assessGroundedEvidence(input).assessments[0];
    expect(cancelled.engineering.verification.status).toBe("incomplete");
    expect(cancelled.exceptions).toContain("non-passing check runs");
    test.status = "in_progress";
    test.conclusion = null;
    expect(
      assessGroundedEvidence(input).assessments[0].engineering.verification
        .status,
    ).toBe("incomplete");
    test.status = "completed";
    test.conclusion = "success";
    sample.totalCount++;
    expect(
      assessGroundedEvidence(input).assessments[0].engineering.verification
        .status,
    ).toBe("incomplete");
  });

  it("uses positive and negative mentions only as topic evidence", () => {
    const input = clone(pilot);
    input.entries = input.entries.filter(({ name }) => name === "Craft Ladder");
    const documentation = input.entries[0].documentation;
    documentation.value = extractDocumentation(
      "An addon.\nDoes not have a shopping list.",
      ["professions"],
    );
    const entry = assessGroundedEvidence(input).assessments[0];
    expect(
      entry.tasks[0].criteria.find(({ id }) => id === "materials"),
    ).toMatchObject({
      status: "mentioned",
      evidence: { quote: "Does not have a shopping list.", line: 2 },
    });
    expect(entry.tasks[0].criteria.find(({ id }) => id === "cost").status).toBe(
      "unknown",
    );
    expect(entry.score).toBeNull();
  });

  it("does not silently promote stale, conflicting or missing evidence", () => {
    const input = clone(pilot);
    input.entries[0].revision = "b".repeat(40);
    input.entries[1].documentation.status = "conflicting";
    input.entries[2].manifest.value = null;
    input.entries[2].checks = null;
    input.entries[3].categories = ["constructor", "unknown"];
    const [stale, conflicting, missing, unmapped] =
      assessGroundedEvidence(input).assessments;
    expect(stale.tier).toBe("discovered");
    expect(stale.eligibility).toBe("unknown");
    expect(
      stale.tasks[0].criteria.every(({ status }) => status === "stale"),
    ).toBe(true);
    expect(stale.exceptions).toContain("stale evidence");
    expect(
      conflicting.tasks[0].criteria.every(
        ({ status }) => status === "conflicting",
      ),
    ).toBe(true);
    expect(conflicting.exceptions).toContain("conflicting evidence");
    expect(missing.compatibility.status).toBe("unknown");
    expect(missing.requirements).toBeNull();
    expect(missing.engineering.verification.status).toBe("unknown");
    expect(unmapped.tier).toBe("discovered");
    expect(unmapped.tasks).toEqual([]);
  });

  it("replays only affected assessments when evidence, category, revision or method changes", () => {
    const prior = assessGroundedEvidence(pilot);
    const refreshed = clone(pilot);
    refreshed.entries[0].manifest.source.observedAt = "2026-12-01T12:00:00Z";
    expect(assessGroundedEvidence(refreshed, prior)).toMatchObject({
      assessed: 0,
      reused: 4,
      assessments: prior.assessments,
    });
    refreshed.entries[1].documentation.value = [];
    expect(assessGroundedEvidence(refreshed, prior)).toMatchObject({
      assessed: 1,
      reused: 3,
    });
    refreshed.entries[2].categories = ["quests"];
    expect(assessGroundedEvidence(refreshed, prior)).toMatchObject({
      assessed: 2,
      reused: 2,
    });
    refreshed.entries[3].revision = "c".repeat(40);
    expect(assessGroundedEvidence(refreshed, prior)).toMatchObject({
      assessed: 3,
      reused: 1,
    });
    expect(
      assessGroundedEvidence(pilot, { ...prior, methodVersion: "old" }),
    ).toMatchObject({ assessed: 4, reused: 0 });
  });

  it("recomputes corrupt cached results instead of preserving their claims", () => {
    const prior = assessGroundedEvidence(pilot);
    prior.assessments[0].score = 100;
    const result = assessGroundedEvidence(pilot, prior);
    expect(result).toMatchObject({ assessed: 1, reused: 3 });
    expect(result.assessments[0].score).toBeNull();
  });

  it("rejects unpinned sources and malformed facts instead of rating them", () => {
    const input = clone(pilot);
    const manifestSource = input.entries[0].manifest.source.url;
    for (const incorrect of [
      manifestSource.replace("https://api.github.com", "https://example.com"),
      manifestSource.replace("Cidan/BetterBags", "unrelated/repo"),
      manifestSource.replace("contents/BetterBags_Camelot.toc", "readme"),
      manifestSource.replace(
        "contents/BetterBags_Camelot.toc",
        "contents/README.md",
      ),
      "https://api.github.com/repos/Cidan/BetterBags/contents/README.md",
    ]) {
      input.entries[0].manifest.source.url = incorrect;
      expect(() => assessGroundedEvidence(input)).toThrow(/revision-pinned/);
    }
    input.entries[0].manifest = clone(pilot.entries[0].manifest);
    input.entries[0].documentation.methodVersion = "unknown";
    expect(() => assessGroundedEvidence(input)).toThrow(/extraction method/);
    delete input.entries[0].documentation.methodVersion;
    input.entries[0].manifest.value.interfaces = "16001";
    expect(() => assessGroundedEvidence(input)).toThrow(/Invalid manifest/);
  });
});

describe("pin-aware evidence collection", () => {
  it("collects a bounded three-source sample using a caller's request adapter", async () => {
    const entry = {
      addonId: "github:123",
      name: "Sample",
      repository: "example/sample",
      repositoryVisibility: "public",
      repositorySource: {
        url: "https://api.github.com/repos/example/sample",
        observedAt: "2026-11-29T12:00:00Z",
      },
      categories: ["professions", "navigation"],
      manifestPath: "Sample/Sample.toc",
      revision: "a".repeat(40),
    };
    const encode = (content) => ({
      encoding: "base64",
      content: Buffer.from(content).toString("base64"),
    });
    const responses = [
      encode(
        "## Interface: 11509\n## Interface-Forever: 16001\n## Dependencies: Foo, Bar\n## OptionalDeps: Auctionator\n",
      ),
      encode("# Example\nA shopping list.\nSet a waypoint."),
      {
        total_count: 2,
        check_runs: [
          {
            name: "test",
            status: "completed",
            conclusion: "success",
            head_sha: entry.revision,
            html_url: "https://github.com/example/sample/actions/runs/1",
          },
          {
            name: "test",
            status: "completed",
            conclusion: "failure",
            head_sha: entry.revision,
            html_url: "https://github.com/example/sample/actions/runs/2",
          },
        ],
      },
    ];
    const paths = [];
    const collected = await collectGroundedEvidence(
      [entry],
      async (path, optional) => {
        expect(optional).toBe(true);
        return {
          value: responses[paths.push(path) - 1],
          source: {
            url: `https://api.github.com${path}`,
            observedAt: "2026-11-29T12:00:00Z",
          },
        };
      },
    );
    expect(paths).toEqual([
      `/repos/example/sample/contents/Sample/Sample.toc?ref=${entry.revision}`,
      `/repos/example/sample/readme?ref=${entry.revision}`,
      `/repos/example/sample/commits/${entry.revision}/check-runs?per_page=100`,
    ]);
    expect(collected.entries[0].manifest.value).toEqual({
      interfaces: [11509, 16001],
      requiredDependencies: ["Foo", "Bar"],
      optionalDependencies: ["Auctionator"],
    });
    const {
      assessments: [result],
    } = assessGroundedEvidence(collected);
    expect(collected.entries[0].documentation.methodVersion).toBe(
      methodVersion,
    );
    expect(result.tasks[1].criteria).toContainEqual(
      expect.objectContaining({
        id: "route",
        status: "mentioned",
        evidence: {
          line: 3,
          quote: "Set a waypoint.",
          source: collected.entries[0].documentation.source,
        },
      }),
    );
    expect(result.engineering.verification.status).toBe("conflicting");
    expect(result.exceptions).toContain("conflicting evidence");
    expect(
      result.tasks[0].criteria.find(({ id }) => id === "materials").status,
    ).toBe("mentioned");
  });

  it("refuses unconfirmed public identities before retrieving source text", async () => {
    const entry = { ...pilot.entries[0], repositoryVisibility: "private" };
    let requests = 0;
    await expect(
      collectGroundedEvidence([entry], async () => {
        requests++;
      }),
    ).rejects.toThrow(/confirmed public/);
    expect(requests).toBe(0);
    const input = {
      schemaVersion: 1,
      clientInterface: 16001,
      entries: [entry],
    };
    expect(() => assessGroundedEvidence(input)).toThrow(/confirmed public/);
  });

  it("drops incomplete README lines at the sampling boundary", async () => {
    const entry = pilot.entries.find(({ name }) => name === "Craft Ladder");
    const header = "A shopping list.\n";
    const padding = "x".repeat(128 * 1024 - header.length - 30) + "\n";
    const readme = header + padding + "Cost per skill-up " + "x".repeat(200);
    const input = await collectGroundedEvidence([entry], async (path) => ({
      value: path.includes("/readme?")
        ? {
            encoding: "base64",
            content: Buffer.from(readme).toString("base64"),
          }
        : null,
      source: {
        url: `https://api.github.com${path}`,
        observedAt: "2026-11-29T12:00:00Z",
      },
    }));
    expect(input.entries[0].documentation.value).toEqual([
      { line: 1, quote: "A shopping list." },
    ]);
  });

  it("retains unavailable sources and fails rather than return a partial sample on request errors", async () => {
    const entry = pilot.entries[0];
    const unavailable = await collectGroundedEvidence(
      [entry],
      async (path) => ({
        value: null,
        source: {
          url: `https://api.github.com${path}`,
          observedAt: "2026-11-29T12:00:00Z",
        },
      }),
    );
    const result = assessGroundedEvidence(unavailable).assessments[0];
    expect(result.tier).toBe("discovered");
    expect(result.eligibility).toBe("unknown");
    await expect(
      collectGroundedEvidence([entry], async () => {
        throw Error("quota");
      }),
    ).rejects.toThrow("quota");
  });
});
