import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { collectMerchantDefaults } from "./collect-merchant-defaults.mjs";
import { expect, it } from "vitest";
import {
  inspectLua as inspect,
  merchantDefaults,
  extractor,
} from "./merchant-defaults.mjs";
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

it("requires one intact binding from initialization to the merchant API", () => {
  const sell = "C_MerchantFrame.SellAllJunkItems()";
  const sale = example
    .replaceAll("autoRepair", "autoSellJunk")
    .replace("RepairAllItems()", sell);
  const helper =
    "local function act() RepairAllItems() end\n" +
    example.replace("RepairAllItems()", "act()");
  const linked = (text) => {
    const { settings, guards } = inspect(text);
    return settings.some(
      (s) => s.init && guards.some((g) => g.key === s.key && g.db === s.db),
    );
  };
  expect(linked(sale)).toBe(true);
  expect(linked(helper)).toBe(true);
  expect(
    linked(
      sale.replace(
        sell,
        "local merchant=C_MerchantFrame if merchant then merchant.SellAllJunkItems() end",
      ),
    ),
  ).toBe(true);
  for (const text of [
    "local C_MerchantFrame = {}\n" + sale,
    "local Watch=function() end\n" + sale,
    "local db\n" + sale,
    "local key='autoSellJunk'\n" +
      sale.replace("= true }", "= true, [key]=false }"),
    sale.replace("db[k] = v", "db[k],db[key] = v,false"),
    sale.replace("db[k] = v", "for subkey in pairs(other) do end"),
    sale
      .replace("for k,v", "handlers.ADDON_LOADED=function() for k,v")
      .replace("Watch(", "end handlers.ADDON_LOADED=function() end Watch("),
    "local other={autoSellJunk=false} local db=other\n" + sale,
    sale.replace("for k,v", "defaults[key]=false for k,v"),
    sale.replace("Watch(", "db[key]=false Watch("),
    sale.replace("if db.auto", "db[key]=false if db.auto"),
    example.replace(
      "if db.auto",
      "if IsShiftKeyDown and IsShiftKeyDown() then return elseif not consent then return end if db.auto",
    ),
    example.replace(
      "RepairAllItems()",
      "local info=GetItemInfo(db.optIn) if info then RepairAllItems() end",
    ),
    sale.replace(
      "if db.auto",
      "do if not db.optIn then return end end if db.auto",
    ),
    sale.replace("for k,v", "db=profile.other for k,v"),
    sale
      .replace("local defaults = { autoSellJunk = true }", "")
      .replace("Watch(", "local defaults={autoSellJunk=true} Watch("),
    sale.replace(sell, "for i=1,consent do " + sell + " end"),
    sale.replace(sell, "for i=1,0 do " + sell + " end"),
    example.replace(
      "RepairAllItems()",
      "local x=GetMoney(db.optIn) if x then RepairAllItems() end",
    ),
    sale.replace(sell, "if merchantConsent then " + sell + " end"),
    sale.replace("if db.auto", "local db = {} if db.auto"),
    sale.replace("for k,v", "defaults = {} for k,v"),
    sale.replace("for k,v", "local defaults = {} for k,v"),
    sale.replace(
      sell,
      "local api=C_MerchantFrame api={} api.SellAllJunkItems()",
    ),
    sale.replace(
      sell,
      "local api=C_MerchantFrame local api={} api.SellAllJunkItems()",
    ),
    sale.replace("function()", "function(db)"),
    sale.replace("Watch(", "db={} Watch("),
    example.replace(
      "RepairAllItems()",
      "if allowRepair then RepairAllItems() end",
    ),
    example.replace(
      "RepairAllItems()",
      "if canRepair and repairConsent then RepairAllItems() end",
    ),
    example.replace(
      "RepairAllItems()",
      "local canRepair = db.optIn if canRepair then RepairAllItems() end",
    ),
    example.replace(
      "RepairAllItems()",
      "if info['allowRepair'] then RepairAllItems() end",
    ),
    helper.replace(
      "act() RepairAllItems()",
      "act() local canRepair = db.optIn if not canRepair then return end RepairAllItems()",
    ),
    example.replace("RepairAllItems()", "if 0 > 0 then RepairAllItems() end"),
    helper.replace("if db.auto", "local act=function() end if db.auto"),
    helper.replace("Watch(", "act=function() end Watch("),
  ])
    expect.soft(linked(text), text).toBe(false);
});

const profile = `
local defaults={profile={autoRepair=true}}
function A:InitDB() self.saved=AceDB:New("A",defaults) self.db=self.saved.profile end`;
const enable = `
function A:OnEnable() self:RegisterEvent("MERCHANT_SHOW", "Trade") end
function A:Trade() if self.db.autoRepair then RepairAllItems() end end`;
const namespace = "local addonName, A=...\n";
const startup = "function A:OnInitialize() self:InitDB() end\n";
const ace = profile + "\n" + startup + enable;

it("rejects a replaced event handler or profile", () => {
  expect(inspect(ace).guards).toHaveLength(1);
  expect.soft(inspect(ace + "\nfunction A:OnEnable() end").guards).toEqual([]);
  expect.soft(inspect(ace + "\nA.OnEnable=function() end").guards).toEqual([]);
  expect
    .soft(inspect(ace + "\nfunction A:InitDB() end").settings[0].init)
    .toBeUndefined();
  expect(inspect(ace).settings[0].init).toBeDefined();
  expect
    .soft(
      inspect(ace + '\ndefaults.profile["autoRepa\\105r"]=false').settings.some(
        (s) => s.init,
      ),
    )
    .toBe(false);
  for (const code of [
    ace.replace(
      "self.saved=",
      'defaults.profile["autoRepa\\105r"]=false self.saved=',
    ),
    ace.replace(
      "self.saved=",
      'defaults.profile["auto".."Repair"]=false self.saved=',
    ),
    ace + '\ndefaults["profi\\108e"]["autoRepa\\105r"]=false',
  ])
    expect.soft(inspect(code).settings.some((s) => s.init)).toBe(false);
  expect(inspect("local AceDB={}\n" + ace).settings[0].init).toBeUndefined();
  expect
    .soft(inspect(ace.replace("if self.db", "self.db={} if self.db")).guards)
    .toEqual([]);
  expect.soft(inspect(ace + "\nfunction A:Trade() end").guards).toEqual([]);
  expect
    .soft(
      inspect(
        ace.replace("self:RegisterEvent", "self.db={} self:RegisterEvent"),
      ).guards,
    )
    .toEqual([]);
  expect
    .soft(
      inspect(
        ace.replace(
          "self.saved.profile end",
          "self.saved.profile self.db={} end",
        ),
      ).settings[0].init,
    )
    .toBeUndefined();
});

const changes = [
  ace.replace("self:RegisterEvent", "A.db={} self:RegisterEvent"),
  ace.replace("if self.db", "A.db={} if self.db"),
  ace.replace("self.saved=", "A.db={} self.saved="),
  ace.replace("self.saved=", "local self={} self.saved="),
  ace.replace("self:RegisterEvent", "local self=B self:RegisterEvent"),
  ace.replace("A:OnEnable()", "A:OnEnable(self)"),
  ace.replace(
    "self:RegisterEvent",
    "if self.db then return end self:RegisterEvent",
  ),
  ace.replace(
    "self:RegisterEvent",
    "if self.db then return self.db end self:RegisterEvent",
  ),
  ace.replace(
    "self:RegisterEvent",
    "if name ~= ADDON then return end self:RegisterEvent",
  ),
  ace.replace(
    "self.saved=",
    "if self.db then return self.db elseif stop then return end self.saved=",
  ),
  ace.replace("A:Trade()", "A:Trade(self)"),
  ace.replace("function A:OnEnable", "local A={} function A:OnEnable"),
  ace.replace("function A:Trade", "local A={} function A:Trade"),
  ace.replace("local defaults={profile={autoRepair=true}}", "") +
    "\nlocal defaults={profile={autoRepair=true}}",
  ace.replace("self:RegisterEvent", "A[key]={} self:RegisterEvent"),
  ace.replace(
    "self:RegisterEvent",
    "self.RegisterEvent=proxy self:RegisterEvent",
  ),
  ace.replace('"Trade")', '"Trade", extra)'),
  ace.replace(
    "self:RegisterEvent",
    "self.Trade=function() end self:RegisterEvent",
  ),
  ace.replace('"Trade")', '"Trade") self:UnregisterEvent("MERCHANT_SHOW")'),
  ace.replace('"Trade")', '"Trade") self:UnregisterAllEvents()'),
  ace.replace(
    '"Trade")',
    '"Trade") if stop then return end self:UnregisterAllEvents()',
  ),
  ace.replace(
    '"Trade")',
    '"Trade") self:RegisterEvent("MERCHANT_SHOW","Other")',
  ),
  "local A={RegisterEvent=function() end}\n" + ace,
  ace.replace("self:InitDB()", "if not enabled then return end self:InitDB()"),
  ace.replace(
    "self:InitDB()",
    "self:InitDB() if disabled then return end self.db={}",
  ),
  ace.replace(startup, ""),
  ace.replace("self:InitDB()", "self:InitOther()"),
  ace + "\nA.db={}",
  ace + "\nA={}",
  ace + "\nA.RegisterEvent=proxy",
  "function A:RegisterEvent(...) end\n" + ace,
];

it("keeps declarations unlinked after owner changes or exits before registration", () => {
  const pin = sample.entries.find((p) => p.addonId === "github:1411053455");
  const original = saved[pin.addonId];
  const activation = (...sources) =>
    merchantDefaults(pin, {
      ...original,
      extractor,
      files: sources.map((text, i) => ({
        ...original.files[i],
        ...inspect(text),
      })),
    }).facts.repair.activation;
  for (const value of ["true", "false"]) {
    const set = (text) =>
      text.replace("autoRepair=true", "autoRepair=" + value);
    const expected = value === "true" ? "default-on" : "setting-required";
    expect(activation(set(ace))).toBe(expected);
    expect(
      activation(
        set(
          ace.replace(
            "self.saved=",
            "if self.db then return self.db end self.saved=",
          ),
        ),
      ),
    ).toBe(expected);
    for (const text of changes)
      expect.soft(activation(set(text)), text).toBe("unknown");
    const config = namespace + set(profile);
    const core = namespace + startup + enable;
    expect(activation(config, core)).toBe(expected);
    for (const method of ["RegisterEvent", "OnInitialize", "OnEnable", "Trade"])
      expect
        .soft(
          activation(config + "\nfunction A:" + method + "() end", core),
          method,
        )
        .toBe("unknown");
    for (const broken of [
      core.replace(namespace, "local A={}\n"),
      core.replace(namespace, "local addonName, A=(...)\n"),
      core.replace(namespace, "local A,name=...\n"),
      core.replace(startup, ""),
      core.replace("self:InitDB()", "self.InitDB=function() end self:InitDB()"),
      core + "\nfunction A:InitDB() end",
      core.replace(
        "self:InitDB()",
        "if not allowed then return end self:InitDB()",
      ),
      core.replace("self:InitDB()", "self:InitOther()"),
      core.replace("self:InitDB()", "self:InitDB() A.db={}"),
    ])
      expect.soft(activation(config, broken), broken).toBe("unknown");
    expect(
      activation(
        "local A={}\n" + set(profile),
        "local A={}\n" + startup + enable,
      ),
    ).toBe("unknown");
  }
});

it("replays both transaction paths and withholds a clean bill of health for disabled flags", () => {
  const report = compareBags(sample, saved);
  expect(report.summary).toMatchObject({
    reviewed: 12,
    packaged: 9,
    paired: 3,
    match: 8,
    lower: 4,
    higher: 0,
  });
  expect(report.rows.map((r) => r.trial?.score)).toEqual(
    compareBags().rows.map((r) => r.trial?.score),
  );
  const get = (id) =>
    report.rows.find((r) => r.addonId === "github:" + id).trial.rationale
      .defaultPath;
  // The loop populating this release's junk list has its own predicate.
  expect(get(1411699833)).toMatchObject({
    rating: null,
    facts: {
      junkSale: {
        status: "declaration",
        activation: "unknown",
        setting: { value: true },
      },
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
      junkSale: { activation: "default-on", setting: { value: true } },
      repair: { activation: "default-on", setting: { value: true } },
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
  const id = "github:1411053455";
  const assess = (source) =>
    evaluateBags(sample, { [id]: source }).find((r) => r.addonId === id);
  const original = saved[id];
  expect(assess(original).ratings.defaultPath).toBe(1);
  const [file, handler] = original.files;
  const conflicting = {
    ...file,
    settings: [
      ...file.settings,
      ...file.settings.map((s) => ({ ...s, value: false })),
    ],
  };
  for (const input of [
    null,
    { ...original, extractor: undefined },
    { ...original, extractor: "merchant-paths-v3" },
    { ...original, revision: "0".repeat(40) },
    { ...original, files: [conflicting, handler] },
    {
      ...original,
      files: [
        {
          ...file,
          source: {
            ...file.source,
            url: file.source.url.replace("1411053455", "1234"),
          },
        },
        handler,
      ],
    },
    { ...original, files: [file, { ...handler, guards: [] }] },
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
  const action = "RepairAllItems()";
  const repair = (test) =>
    example.replace(
      action,
      "local cost, possible = GetRepairAllCost() local funds=GetMoney() if " +
        test +
        " then " +
        action +
        " end",
    );
  const exit = (test) =>
    "local function act() local cost, possible=GetRepairAllCost() if " +
    test +
    " then return end " +
    action +
    " end\n" +
    example.replace(action, "act()");
  const sale = (test) =>
    example
      .replaceAll("autoRepair", "sellJunk")
      .replace(
        action,
        "local m=C_MerchantFrame if " + test + " then m.SellAllJunkItems() end",
      );
  const list = (append) =>
    "local function scan() local rows={} " +
    append +
    " return rows end\n" +
    "local function act() local junk=scan() if #junk==0 then return end C_MerchantFrame.SellAllJunkItems() end\n" +
    example.replaceAll("autoRepair", "sellJunk").replace(action, "act()");
  const items = (test) =>
    example
      .replaceAll("autoRepair", "sellJunk")
      .replace(
        action,
        "local info=Inventory.GetItemInfo(bag,slot) if " +
          test +
          " then UseContainerItem(bag,slot) end",
      );
  for (const code of [
    repair("possible and cost > 0 and funds >= cost"),
    repair("CanMerchantRepair() and GetMoney() >= cost"),
    exit("not possible or not cost or cost <= 0"),
    exit("GetMoney() < cost"),
    sale("m and (m.GetNumJunkItems() or 0) > 0"),
    sale("not m.IsSellAllJunkEnabled or m.IsSellAllJunkEnabled()"),
    items("info.quality == 0 and not info.isLocked"),
    list("rows[#rows+1]={bag,slot}"),
  ])
    expect.soft((await collect(code)).rating, code).toBe(1);
  for (const code of [
    list(""),
    list("rows[#rows+1]=nil"),
    list("rows[#rows+1]={bag,slot} rows={}"),
    list("if GetMoney()<0 then rows[#rows+1]={bag,slot} end"),
    list("if db.optIn then rows[#rows+1]={bag,slot} end"),
    list("if false then rows[#rows+1]={bag,slot} end"),
    list("rows[#rows+1]={bag,slot} rows[1]=nil"),
    ...[
      "junk[1]=nil",
      "local alias=junk alias[1]=nil",
      "table.remove(junk)",
    ].map((mutation) =>
      list("rows[#rows+1]={bag,slot}").replace(
        "junk=scan()",
        "junk=scan() " + mutation,
      ),
    ),
    items("info.quality == 0").replace(
      "if info.quality",
      "info.quality=4 if info.quality",
    ),
    repair("possible").replace("GetRepairAllCost()", "(GetRepairAllCost())"),
    example.replace(
      "for k,v",
      'local alias=defaults alias["autoRepa\\105r"]=false for k,v',
    ),
    repair("GetMoney() < 0"),
    repair("cost > 0 and cost <= 0"),
    repair("funds < cost"),
    repair("funds + 0 >= cost"),
    repair("possible > 0"),
    repair("cost < cost"),
    repair("not CanMerchantRepair()"),
    repair("CanMerchantRepair() and not CanMerchantRepair()"),
    exit("GetMoney() >= cost"),
    exit("cost > 0"),
    exit("not possible or cost - cost == 0"),
    sale("m.GetNumJunkItems() < 0"),
    items("info.quality == 0 and info.quality > 0"),
    "local Inventory={GetItemInfo=function() return {quality=5} end}\n" +
      items("info.quality == 0"),
    items("info.quality == 0 and info.isLocked and not info.isLocked"),
    "C_MerchantFrame.GetNumJunkItems=function() return 0 end\n" +
      sale("m.GetNumJunkItems() > 0"),
    sale("m.GetNumJunkItems() > 0").replace(
      "if m.GetNumJunkItems",
      "m.GetNumJunkItems=function() return 0 end if m.GetNumJunkItems",
    ),
    example.replace("for k,v", 'defaults["autoRepa\\105r"]=false for k,v'),
    sale("not m.IsSellAllJunkEnabled()"),
    sale("m.GetNumJunkItems() > 0 and m.GetNumJunkItems() == 0"),
    example.replace("= true }", '= true, ["autoRepa\\105r"]=false }'),
    example.replace("= true }", '= true, ["autoRepair"]=false }'),
    example.replace("= true }", "= true, [ [[autoRepair]] ]=false }"),
  ])
    expect.soft((await collect(code)).rating, code).toBeNull();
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
