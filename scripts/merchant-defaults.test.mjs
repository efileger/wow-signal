import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { collectMerchantDefaults } from "./collect-merchant-defaults.mjs";
import { expect, it } from "vitest";
import { inspectLua as inspect } from "./merchant-defaults.mjs";
import { compareBags, evaluateBags } from "./bag-assessment.mjs";
import saved from "../evidence/fixtures/merchant-defaults-v1.json" with { type: "json" };
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };

it("requires actual default fields and keeps distinct preferences separate", () => {
  expect(
    inspect(`
    -- local defaults = { autoRepair = true }
    local example = [[defaults = { autoSellJunk = true }]]
    local settings = { autoSellJunk = true }
    local DEFAULTS = { profile = {
      autoRepair = false, autoRepairGuild = true, enableJunkIcon = true,
      autoSellJunk = enabled or true
    }}
  `).settings,
  ).toEqual([
    { key: "autoRepair", value: false, line: 6 },
    { key: "autoSellJunk", value: null, line: 7 },
  ]);
});

const example = `
local defaults = { autoRepair = true }
for k,v in pairs(defaults) do if db[k] == nil then db[k] = v end end
Watch("MERCHANT_SHOW", function()
  if db.autoRepair then RepairAllItems() end
end)`;

it("checks the merchant event, positive guard and transaction together", () => {
  expect(inspect(example).guards).toEqual([
    { key: "autoRepair", db: "db", event: 4, guard: 5, action: 5 },
  ]);
  for (const text of [
    example.replace("MERCHANT_SHOW", "BAG_UPDATE"),
    example.replace("if db.auto", "if not db.auto"),
    example.replace("db.autoRepair then", "db.autoRepair or other then"),
    example.replace("db.autoRepair then", "db.autoRepair and db.optIn then"),
    example.replace(
      "RepairAllItems()",
      "if db.optIn then RepairAllItems() end",
    ),
    example.replace(
      "if db.autoRepair",
      "if not db.optIn then return end if db.autoRepair",
    ),
    example.replace(
      "RepairAllItems()",
      "if confirmed then RepairAllItems() end",
    ),
    "local function RepairAllItems() end\n" + example,
    example.replace("RepairAllItems()", "if false then RepairAllItems() end"),
    example.replace("RepairAllItems()", "print('RepairAllItems()')"),
    example.replace(
      "RepairAllItems()",
      "local function later() RepairAllItems() end",
    ),
  ])
    expect(inspect(text).guards).toEqual([]);
});

it("replays both transaction paths and withholds a clean bill of health for disabled flags", () => {
  const report = compareBags(sample, saved);
  expect(report.summary).toMatchObject({
    reviewed: 12,
    packaged: 9,
    paired: 3,
    match: 9,
    lower: 4,
    higher: 0,
  });
  expect(report.rows.map((r) => r.trial?.score)).toEqual(
    compareBags().rows.map((r) => r.trial?.score),
  );
  const get = (id) =>
    report.rows.find((r) => r.addonId === "github:" + id).trial.rationale
      .defaultPath;
  expect(get(1411699833)).toMatchObject({
    rating: 1,
    facts: {
      junkSale: { status: "merchant-guard", setting: { value: true } },
      repair: {
        status: "merchant-guard",
        activation: "setting-required",
        setting: { value: false },
      },
    },
  });
  expect(get(1411053455)).toMatchObject({
    rating: 1,
    facts: {
      junkSale: { setting: { value: true } },
      repair: { setting: { value: true } },
    },
  });
  expect(get(1432516620)).toMatchObject({
    rating: null,
    facts: {
      junkSale: { status: "declaration", setting: { value: false } },
      repair: { setting: { value: false } },
    },
  });
});

it("withholds ratings for contradictory, changed or unavailable source", () => {
  const id = "github:1411699833";
  const assess = (source) =>
    evaluateBags(sample, { [id]: source }).find((r) => r.addonId === id);
  const original = saved[id];
  const file = original.files[0];
  const conflicting = {
    ...file,
    settings: [...file.settings, { ...file.settings[0], value: false }],
  };
  for (const input of [
    null,
    { ...original, revision: "0".repeat(40) },
    { ...original, files: [conflicting] },
    {
      ...original,
      files: [
        {
          ...file,
          source: {
            ...file.source,
            url: file.source.url.replace("1411699833", "1234"),
          },
        },
      ],
    },
    { ...original, files: [{ ...file, guards: [] }] },
  ]) {
    const result = assess(input);
    expect(result.ratings.defaultPath).toBeNull();
    expect(result.inputKey).not.toBe(assess(original).inputKey);
  }
});

it("collects from only the pinned TOC and invalidates a changed setting without executing Lua", async () => {
  const pin = globalThis.structuredClone(sample.entries[1]);
  const input = { ...sample, entries: [pin] };
  const toc = "Core.lua\nLibs/Config.lua\n../Settings.lua\nMocks/Core.lua\n";
  const blob = (text) =>
    createHash("sha1")
      .update(`blob ${text.length}\0` + text)
      .digest("hex");
  pin.manifest.blob = blob(toc);
  const path = pin.manifestPath.replace(/[^/]+$/, "Core.lua");
  const collect = async (code) => {
    const reads = [];
    const sources = await collectMerchantDefaults(input, async (url) => {
      reads.push(url);
      const source = {
        url: "https://api.github.com" + url,
        observedAt: "2026-12-15T11:00:00Z",
      };
      if (
        url === pin.repositorySource.url.slice("https://api.github.com".length)
      )
        return {
          value: {
            private: false,
            visibility: "public",
            id: Number(pin.addonId.slice(7)),
            full_name: pin.repository,
          },
          source,
        };
      const manifest = url.includes(".toc?");
      const text = manifest ? toc : code;
      return {
        source,
        value: text
          ? {
              type: "file",
              path: manifest ? pin.manifestPath : path,
              size: text.length,
              encoding: "base64",
              sha: blob(text),
              content: Buffer.from(text).toString("base64"),
            }
          : null,
      };
    });
    expect(reads).toHaveLength(3);
    expect(reads[2]).toBe(
      `/repositories/${pin.addonId.slice(7)}/contents/${path}?ref=${pin.revision}`,
    );
    return evaluateBags(input, sources)[0].rationale.defaultPath;
  };
  expect(await collect(example)).toMatchObject({ rating: 1 });
  expect(await collect(example.replace("true", "false"))).toMatchObject({
    rating: null,
    facts: {
      repair: {
        status: "merchant-guard",
        activation: "setting-required",
        setting: { value: false },
      },
    },
  });
  for (const code of [
    null,
    "invalid Lua!",
    example + "\ndb.autoRepair = false",
    example.replace("pairs(defaults)", "pairs(other)"),
  ])
    expect((await collect(code)).rating).toBeNull();
});

it("rejects optional initialization, prefilled databases, extra gates and negated quality", () => {
  const loop = example.split("\n")[2];
  const helper =
    "local function act() if not db.optIn then return end RepairAllItems() end\n";
  const junk = example
    .replaceAll("autoRepair", "sellJunk")
    .replace(
      "RepairAllItems()",
      "if not (info.quality == 0) then UseContainerItem(bag,slot) end",
    );
  for (const text of [
    example.replace(loop, "if db.optIn then " + loop + " end"),
    example.replace(loop, "local function reset() " + loop + " end"),
    "local db={ autoRepair=false }\n" + example,
    helper + example.replace("RepairAllItems()", "act()"),
    junk,
  ]) {
    const facts = inspect(text);
    expect(
      facts.guards.length && facts.settings.some((s) => s.init && s.value),
      text,
    ).toBeFalsy();
  }
});

it("does not conflate gated configuration with unconditional startup", () => {
  const gated =
    example.replace(
      "Watch(",
      "function A:OnEnable() if not db.optIn then return end\nWatch(",
    ) + "\nend";
  expect(inspect(gated).guards).toEqual([]);
  const prefilled = "db = db or {autoRepair=false}\n" + example;
  expect(inspect(prefilled).settings[0].init).toBeUndefined();
  const optional = `
local DB_DEFAULTS={profile={autoRepair=true}}
function A:InitConfig()
  if self.optIn then
    self.dbObject=AceDB:New("Test",DB_DEFAULTS,true)
    self.db=self.dbObject.profile
  end
end`;
  expect(inspect(optional).settings[0].init).toBeUndefined();
});
