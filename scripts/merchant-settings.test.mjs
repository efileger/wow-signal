import { expect, it } from "vitest";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { collectSettings, inspectSettings } from "./merchant-settings.mjs";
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
      return {
        source,
        value: {
          type: "file",
          path: file,
          encoding: "base64",
          size: code.length,
          content: Buffer.from(code).toString("base64"),
          sha: wrong ? "0".repeat(40) : blob(code),
        },
      };
    });
  const a = "local defaults = { autoRepair = true }";
  const b = 'local m=ns:NewModule("AutoRepair", {defaultEnabled=false})';
  const first = await collect(a, "-- nothing else");
  expect(first.rows[0]).toMatchObject({
    revision: pin.revision,
    repair: { path: dir + "Config.lua", blob: blob(a), value: true, line: 1 },
    junkSale: null,
  });
  expect((await collect(a, b)).rows[0].repair).toBeNull();
  expect((await collect(a, null)).rows[0].repair).toBeNull();
  await expect(collect(a, b, true)).rejects.toThrow(/blob/);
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
  expect(next.repair.value).toBe(false);
  expect(next.repair.source.url).toContain(pin.revision);
  expect(first.rows[0].repair.value).toBe(true);
});
