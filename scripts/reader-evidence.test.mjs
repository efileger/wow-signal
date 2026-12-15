import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };
import { collectReaderEvidence, readerRating } from "./reader-evidence.mjs";

const badge =
  "![CI](https://github.com/example/satchel/workflows/CI/badge.svg)";
const guide = [
  "# Satchel",
  "One bag window for WoW Forever.",
  "Type in the search box to find items.",
  "## Commands",
  "| Command | What it does |",
  "| --- | --- |",
  "| `/bag` | Toggle the bags |",
  "| `/bag config` | Open settings |",
  "| `/bag reset` | Restore window positions |",
  "## Installation",
  "1. Copy the `Satchel` folder into `Interface\\AddOns\\`",
].join("\n");

function fixture(text = guide) {
  const repository = "example/satchel";
  const revision = "a".repeat(40);
  const observedAt = "2026-12-15T00:00:00Z";
  const tree = "b".repeat(40);
  const base = "/repositories/1234";
  const source = (path) => ({
    url: "https://api.github.com" + path,
    observedAt,
  });
  const sha = createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");
  const blob = { type: "blob", mode: "100644", path: "README.md", sha };
  const listing = {
    sha: tree,
    truncated: false,
    tree: [blob, { ...blob, path: "Satchel.toc" }],
  };
  const file = {
    sha,
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
    type: "file",
    path: "README.md",
  };
  const paths = {
    [base]: {
      private: false,
      id: 1234,
      visibility: "public",
      full_name: repository,
    },
    [base + "/git/commits/" + revision]: { sha: revision, tree: { sha: tree } },
    [base + "/git/trees/" + tree + "?recursive=1"]: listing,
    [base + "/readme?ref=" + revision]: file,
  };
  const pin = {
    addonId: "github:1234",
    name: "Satchel",
    repository,
    repositoryVisibility: "public",
    categories: ["inventory"],
    stableRepositoryPaths: true,
    repositorySource: source(base),
    manifestPath: "Satchel.toc",
    revision,
    release: { tag: "v1", assetNames: ["Satchel.zip"] },
    manifest: {
      revision,
      source: source(base + "/contents/Satchel.toc?ref=" + revision),
      value: {
        interfaces: [16001],
        requiredDependencies: [],
        optionalDependencies: [],
      },
    },
    documentation: {
      revision,
      source: source(base + "/readme?ref=" + revision),
      value: [],
      blob: sha,
    },
  };
  async function collect() {
    return collectReaderEvidence(
      { ...sample, entries: [pin] },
      async (path) => {
        expect(Object.hasOwn(paths, path)).toBe(true);
        return { value: paths[path], source: source(path) };
      },
    );
  }
  const assess = async () => readerRating(pin, await collect()).rating;
  return { pin, collect, assess, listing, paths, file };
}

it("only bounds the rating when both documented paths force it", async () => {
  const { pin, collect } = fixture();
  const evidence = await collect();
  expect(readerRating(pin, evidence).rating).toBe(2);
  expect(
    readerRating({ ...pin, revision: "f".repeat(40) }, evidence).rating,
  ).toBeNull();
  expect(
    readerRating(
      {
        ...pin,
        documentation: { ...pin.documentation, status: "conflicting" },
      },
      evidence,
    ).rating,
  ).toBeNull();
  expect(
    readerRating(
      { ...pin, documentation: { ...pin.documentation, blob: "e".repeat(40) } },
      evidence,
    ).rating,
  ).toBeNull();
  for (const text of [
    guide.replace("Copy the `Satchel` folder", "Copy the `Other` folder") +
      "\nLaunch `Satchel`.",
    guide.replace("Toggle", "Open inaccessible test bags"),
    guide.replace("Open settings", "Open disabled settings"),
    guide.replace("## Commands", "## Retired commands\n## Commands"),
    guide + "\n/bag no longer opens the inventory.",
    guide + "\nThe commands are disabled.",
    guide.replace("Toggle", "Do not toggle"),
    guide.replace("Toggle the bags", "Toggle the bags?"),
    guide + "\nThe /bag action does not open bags.",
    guide + "\nSearch is disabled.",
    guide + "\n/bag reset is unimplemented.",
    guide +
      "\nAn optional installation route is described in <https://example.com/path>.",
    guide + "\n[Docs][a]\n[a]: https://example.com/",
    guide.replace("reset", "unused"),
    guide.replace("bag config", "unrelated config"),
    guide.replace("Copy", "Do not copy"),
    guide.replace("Satchel` folder", "Other` folder"),
    guide.replace("## Commands", "## Example Commands"),
    guide + "\n## Contributing\nRun tests with Lua.",
    guide + "\n[Guide](https://example.org/guide)",
    guide + "\nThe commands no longer work.",
    "```\n" + guide + "\n```",
  ]) {
    expect(await fixture(text).assess(), text).toBeNull();
  }
});

it("distinguishes inspected badge-only content from absence or alternate guidance", async () => {
  expect(await fixture(badge).assess()).toBe(0);
  for (const text of [
    "",
    badge + "\nUsage",
    badge.replace("CI]", "Install me]"),
    badge.replace("example/", "other/"),
  ])
    expect(await fixture(text).assess()).toBeNull();
  for (const text of [guide, badge]) {
    const f = fixture(text);
    f.listing.truncated = true;
    expect(await f.assess()).toBeNull();
    f.listing.truncated = false;
    f.listing.tree.push({ ...f.listing.tree[0], path: "docs/guide.md" });
    expect(await f.assess()).toBeNull();
    f.listing.tree = [];
    expect(await f.assess()).toBeNull();
  }
});

it("withholds rather than grading inaccessible or mismatched evidence", async () => {
  const { pin, listing, file, paths, assess, collect } = fixture(badge);
  const row = await collect();
  const proof = row[pin.addonId];
  for (const bad of [
    { ...proof, source: proof.commit },
    { ...proof, tree: "invalid" },
    { ...proof, inputSha256: "stale" },
    { ...proof, readme: { ...proof.readme, observedAt: "not a date" } },
    { ...proof, lines: { open: 1 } },
  ])
    expect(readerRating(pin, { [pin.addonId]: bad }).rating).toBeNull();
  listing.tree.push({ ...listing.tree[0], mode: "120000", path: "Other.md" });
  expect(await assess()).toBeNull();
  listing.tree.pop();
  const readme = "/repositories/1234/readme?ref=" + pin.revision;
  paths[readme] = null;
  expect(await assess()).toBeNull();
  paths[readme] = {
    ...file,
    content: Buffer.from("Install instructions").toString("base64"),
  };
  expect(await assess()).toBeNull();
  paths[readme] = file;
  paths["/repositories/1234"].private = true;
  expect(await assess()).toBeNull();
});

it("replays only supported documentation anchors before comparing to reviews", () => {
  const positive = sample.entries.flatMap((pin) => {
    const { rating } = readerRating(pin);
    return rating === null ? [] : [[pin.addonId, rating]];
  });
  expect(Object.fromEntries(positive)).toEqual({
    "github:220860568": 0,
    "github:1411053455": 2,
    "github:1411699833": 2,
  });
});

it("rejects contradictory instructions and ambiguous contributor coverage", async () => {
  for (const text of [
    guide + "\nSearch does not work.",
    guide + "\nThis add-on is incompatible with Forever.",
    guide.replace(
      "## Installation",
      "| `/bag` | Delete your bags |\n## Installation",
    ),
    guide.replace("folder into", "folder into the trash. Avoid"),
    guide +
      "\n## For maintainers\nInstall Python 3.11. Run `python verify.py` to validate changes.",
  ])
    expect(await fixture(text).assess(), text).toBeNull();
});

it("never treats a possible alternate guide as an empty guide", async () => {
  for (const path of [
    "Libs/README.md",
    "docs/INSTALL.png",
    "Getting-Started.svg",
    "Tutorial.jpg",
  ]) {
    const f = fixture(badge);
    f.listing.tree.push({ ...f.listing.tree[0], path });
    expect(await f.assess(), path).toBeNull();
  }
});

it("binds the saved judgment and citations to their evidence", async () => {
  const { collect, pin } = fixture(guide + "\n## Contributing");
  const saved = await collect();
  const proof = saved[pin.addonId];
  delete proof.reason;
  proof.badge = true;
  expect(readerRating(pin, saved).rating).toBeNull();
});
