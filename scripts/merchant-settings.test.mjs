import { expect, it } from "vitest";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  collectSettings,
  inspectSettings,
  inspectMerchantFile,
} from "./merchant-settings.mjs";
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };

it("reports literal setting declarations independent of execution paths", () => {
  for (const text of [
    "local defaults = { autoSellJunk = false, autoRepair = true }",
    "Addon.DEFAULTS = { vendors = { sellJunk=false, autoRepair=true, guildRepair=false } }",
    'ns.SETTINGS = {{ key="sellJunk", default=false }, { key="repairGear",default=true }}',
    'ns.Feature({key="sellJunk",default=false}) ns.Feature({key="repair",default=true})',
    'local a = ns:NewModule("AutoSellJunk", {defaultEnabled=false}) local b=ns.NewModule("AutoRepair",L.DESC,{enabled=true})',
  ]) {
    expect(
      inspectSettings(text).map(({ action, value }) => [action, value]),
    ).toEqual([
      ["junkSale", false],
      ["repair", true],
    ]);
  }
});

it("ignores funding, unrelated groups, code samples and unsupported expressions", () => {
  expect(
    inspectSettings(`
    -- defaults = {repair=true}
    local help = [[ns.Feature({key="sellJunk", default=true})]]
    local defaults = { guildRepair=true, repairCost=true, previews={autoRepair=true} }
    local t = {key="sellJunk",default=true}
    local function demo() ns.Feature({key="sellJunk",default=true}) end
    local a = ns:NewModule("AutoRepairGuild", {defaultEnabled=true})
  `),
  ).toEqual([]);
  for (const code of [
    'ns.SETTINGS={{key="repairGear", default=true},[1]={key="repairGear", default=false}}',
    'ns.SETTINGS={{key="repairGear", default=true},[k]={key="repairGear", default=false}}',
    'ns.SETTINGS={{key="repairGear", default=true},[2]={key="repairGear", default=false}}',
    'local defaults={autoRepair=true,["autoRepa\\105r"]=false}',
    "local defaults={autoRepair=true,[ [[autoRepair]] ]=false}",
    "local defaults = {autoRepair=maybe or true}",
    "local defaults = {autoRepair=true, [key]=false}",
    "local defaults = {vendors={autoRepair=true}, vendors={}}",
    'ns.Feature({key="sellJunk", default=true, [field]=false})',
    'local a = ns:NewModule("AutoRepair", {enabled=true, [flag]=false})',
    'ns.Feature({key="sellJunk",default=1})',
    'ns.Feature({key="sellJunk",default=false, default=true})',
    'ns.Feature({key="sellJunk",key="other",default=true})',
    'local a = ns:NewModule("AutoRepair", {defaultEnabled=true, enabled=false})',
  ])
    expect(inspectSettings(code).every((d) => d.value === null)).toBe(true);
});

it("uses only eligible manifests, checks blobs and keeps incomplete or conflicting samples unknown", async () => {
  const pin = globalThis.structuredClone(sample.entries[0]);
  pin.categories = ["utility"];
  const dir = pin.manifestPath.slice(0, pin.manifestPath.lastIndexOf("/") + 1);
  const toc =
    "Config.lua\nModules/AutoRepair.lua\nMocks/Vendor.lua\nLocales/enGB/Core.lua\nTools/Vendor.lua\n../Vendor.lua";
  const blob = (code) =>
    createHash("sha1")
      .update("blob " + code.length + "\0" + code)
      .digest("hex");
  pin.manifest.blob = blob(toc);
  const root = "/repositories/" + pin.addonId.slice(7);
  const collect = (a, b, wrong = false) =>
    collectSettings({ ...sample, entries: [pin] }, async (path) => {
      const source = {
        url: "https://api.github.com" + path,
        observedAt: "2026-12-15T18:20:00Z",
      };
      if (path === root)
        return {
          source,
          value: {
            id: Number(pin.addonId.slice(7)),
            private: false,
            visibility: "public",
            full_name: pin.repository,
          },
        };
      const file = path.split("/contents/")[1].split("?")[0];
      const code = {
        [pin.manifestPath]: toc,
        [dir + "Config.lua"]: a,
        [dir + "Modules/AutoRepair.lua"]: b,
      }[file];
      expect(code).not.toBeUndefined();
      if (code === null) return { source, value: null };
      if (wrong === "stale" && file.endsWith("AutoRepair.lua"))
        source.url = source.url.replace(pin.revision, "e".repeat(40));
      return {
        source,
        value: {
          type: "file",
          path: file,
          encoding: "base64",
          size: code.length,
          content: Buffer.from(code).toString("base64"),
          sha:
            wrong === true ||
            (wrong === "lua" && file.endsWith("AutoRepair.lua"))
              ? "0".repeat(40)
              : blob(code),
        },
      };
    });
  const a = "local defaults = { autoRepair = true }";
  const b = 'local m=ns:NewModule("AutoRepair", {defaultEnabled=false})';
  const calls = await collect(a, repair);
  expect(calls.requests).toBe(4);
  expect(calls.rows[0]).toMatchObject({
    revision: pin.revision,
    repair: { value: true },
    branches: [
      {
        tier: "source-structure",
        method: "merchant-branches-v1",
        callee: "RepairAllItems",
        path: dir + "Modules/AutoRepair.lua",
        blob: blob(repair),
        source: { url: expect.stringContaining(pin.revision) },
      },
    ],
  });
  expect((await collect(repair, null)).rows[0].branches).toEqual([]);
  const first = await collect(a, "-- nothing else");
  expect(first.rows[0]).toMatchObject({
    revision: pin.revision,
    repair: { path: dir + "Config.lua", blob: blob(a), value: true, line: 1 },
    junkSale: null,
  });
  expect((await collect(a, b)).rows[0].repair).toBeNull();
  expect((await collect(a, null)).rows[0].repair).toBeNull();
  await expect(collect(a, b, true)).rejects.toThrow(/blob/);
  await expect(collect(a, repair, "lua")).rejects.toThrow(/blob/);
  await expect(collect(a, repair, "stale")).rejects.toThrow(/source/);
  await expect(
    collectSettings({ ...sample, entries: [pin] }, async () => {
      throw new Error("503");
    }),
  ).rejects.toThrow("503");
  await expect(
    collectSettings({ ...sample, entries: [pin] }, async () => ({
      source: {
        url: "https://api.github.com/repositories/1",
        observedAt: "2026-12-15T18:20:00Z",
      },
    })),
  ).rejects.toThrow(/source/);
  pin.revision = "f".repeat(40);
  for (const field of ["manifest", "documentation", "checks"]) {
    const obs = pin[field];
    obs.source.url = obs.source.url.replace(obs.revision, pin.revision);
    obs.revision = pin.revision;
  }
  pin.release.tag = "next";
  const next = (await collect("-- empty", b)).rows[0];
  expect(next.branches).toEqual([]);
  expect(next.repair.value).toBe(false);
  expect(next.repair.source.url).toContain(pin.revision);
  expect(first.rows[0].repair.value).toBe(true);
});

const seller = `local Shop = {}
function Shop:Sell(flag) end
frame:RegisterEvent("MERCHANT_SHOW")
Later(function()
  if db and db.all then
    Shop:Sell()
  elseif (db and db.grey ~= false) or Shop:HasMarks() then
    Shop:Sell(true)
  end
end)`;
const repair = `ns.On("MERCHANT_SHOW", function() end)
local function run()
  if CanCharge(account) then
    RepairAllItems(true)
  elseif GetMoney() >= cost then
    RepairAllItems()
  else
    return false
  end
end`;

it("reports sibling call syntax without inferring activation or assigning scores", () => {
  for (const [source, callee, branch, args] of [
    [seller, "Shop:Sell", 5, ["none", "true"]],
    [repair, "RepairAllItems", 3, ["true", "none"]],
  ]) {
    expect(inspectMerchantFile(source)).toEqual({
      declarations: [],
      branches: [
        {
          callee,
          arms: [
            { branch: "if", line: branch, call: branch + 1, argument: args[0] },
            {
              branch: "elseif",
              line: branch + 2,
              call: branch + 3,
              argument: args[1],
            },
          ],
        },
      ],
    });
  }
});

it("ignores unrelated actions, labels, substitutions and unsupported branches", () => {
  const [init, method, ...calls] = seller.split("\n");
  for (const input of [
    "-- frame:RegisterEvent('MERCHANT_SHOW')\nlocal help=[[" + seller + "]]",
    seller.replace("RegisterEvent", "SetLabel"),
    seller.replace("Shop:Sell(true)", "Other:Sell(true)"),
    seller.replace("Shop:Sell(true)", "later(function() Shop:Sell(true) end)"),
    seller.replace("Shop:Sell(true)", "Shop:Sell()"),
    seller.replace("Shop:Sell(true)", "Shop:Sell(setting)"),
    seller.replace("Shop:Sell(true)", "Shop:Repair(true)"),
    seller.replaceAll(":Sell(", ":Preview("),
    seller.replaceAll(":Sell(", ".Sell("),
    seller.replace("local Shop = {}", "local Shop = Other"),
    [...calls, init, method].join("\n"),
    [method, init, ...calls].join("\n"),
    seller.replace("frame:", "Shop.Sell = Other.Sell frame:"),
    seller.replace("frame:", 'Shop["Se\\108l"] = Other.Sell frame:'),
    seller.replace("Shop:Sell(true)", "local alias=Shop alias:Sell(true)"),
    repair.replace("return false", "RepairAllItems()"),
    repair.replace("CanCharge(account)", "false"),
    repair.replace("CanCharge(account)", "true"),
    repair.replace("GetMoney() >= cost", "CanCharge( account )"),
    repair.replace("GetMoney() >= cost", "false and affordable"),
    repair.replace("CanCharge(account)", "1 == 1"),
    repair
      .replace("if CanCharge", "if false then if CanCharge")
      .replace("end\nend", "end end\nend"),
    repair.replace(
      "RepairAllItems(true)",
      "if funded then RepairAllItems(true) end",
    ),
    repair.replace(
      "RepairAllItems(true)",
      "RepairAllItems(true) RepairAllItems(true)",
    ),
    repair.replaceAll("RepairAllItems", "Other.RepairAllItems"),
    "local RepairAllItems = proxy\n" + repair,
    "RepairAllItems = proxy\n" + repair,
  ])
    expect(inspectMerchantFile(input).branches, input).toEqual([]);
});
