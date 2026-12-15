import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { evaluateBags } from "./bag-assessment.mjs";
import { collectGroundedEvidence } from "./collect-grounded-evidence.mjs";
import { collectBagInputs } from "./collect-bag-inputs.mjs";

const revision = "a".repeat(40);
const repository = "example/bags";
const base = "/repositories/678";
const jobUrl = `https://github.com/${repository}/actions/runs/25/job/88`;
const observedAt = "2026-12-01T12:00:00Z";
const source = (path) => ({ url: "https://api.github.com" + path, observedAt });

async function fixture(
  text = "Unified bags.\n\nItem search.\nSells your junk.",
) {
  const file = (text) => ({
    type: "file",
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
    sha: createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex"),
    html_url: `https://github.com/${repository}/blob/${revision}/README.md`,
  });
  const readme = file(text);
  const job = {
    id: 88,
    run_id: 25,
    html_url: jobUrl,
    head_sha: revision,
    status: "completed",
    conclusion: "success",
    steps: [
      { name: "Run luacheck", status: "completed", conclusion: "skipped" },
      { name: "Package Forever", status: "completed", conclusion: "success" },
    ],
  };
  const responses = {
    [base]: {
      id: 678,
      full_name: repository,
      private: false,
      visibility: "public",
    },
    [`${base}/contents/Bags.toc?ref=${revision}`]: file("## Interface: 16001"),
    [`${base}/commits/${revision}/check-runs?per_page=100`]: {
      total_count: 1,
      check_runs: [{ name: "Package", ...job }],
    },
    [`${base}/readme?ref=${revision}`]: readme,
    [`${base}/actions/jobs/88`]: job,
  };
  const get = async (path) => {
    expect(Object.hasOwn(responses, path)).toBe(true);
    return { value: responses[path], source: source(path) };
  };
  const input = await collectGroundedEvidence(
    [
      {
        addonId: "github:678",
        name: "Bags",
        repository,
        repositoryVisibility: "public",
        repositorySource: source(base),
        stableRepositoryPaths: true,
        revision,
        categories: ["inventory"],
        manifestPath: "Bags.toc",
        release: { tag: "v1", assetNames: ["bags.zip"] },
      },
    ],
    get,
  );
  return { input, get, responses, job, readme, pin: input.entries[0] };
}

it("supplements a new release from its own SHA and successful job without changing public topics", async () => {
  const { input, get } = await fixture();
  const [baseline] = evaluateBags(input);
  expect(baseline.score).toBeNull();
  const { snapshot, requests } = await collectBagInputs(input, get);
  expect(requests).toBe(3);
  expect(snapshot.entries[0].documentation.additionalLines).toEqual([
    { line: 3, quote: "Item search." },
    { line: 4, quote: "Sells your junk." },
  ]);
  expect(snapshot.jobs[jobUrl]).toMatchObject({
    headSha: revision,
    successfulSteps: ["Package Forever"],
  });
  expect(evaluateBags(snapshot)[0]).toMatchObject({
    topics: baseline.topics,
    ratings: { scope: 2, releaseVerification: 1, defaultPath: null },
  });
});

it("discards previous supplements and skips stale or conflicting evidence", async () => {
  const { input, get } = await fixture();
  const { snapshot } = await collectBagInputs(input, get);
  const pin = snapshot.entries[0];
  pin.checks.status = "conflicting";
  pin.documentation.revision = "b".repeat(40);
  pin.documentation.source.url = pin.documentation.source.url.replace(
    revision,
    pin.documentation.revision,
  );
  const next = await collectBagInputs(snapshot, get);
  expect(next.snapshot.jobs).toEqual({});
  expect(
    next.snapshot.entries[0].documentation.additionalLines,
  ).toBeUndefined();
  expect(evaluateBags(next.snapshot)[0].score).toBeNull();
});

it("withholds missing and unrelated jobs without losing a previous snapshot on failure", async () => {
  const { input, get, job, pin } = await fixture();
  const { snapshot } = await collectBagInputs(input, get);
  const unchanged = globalThis.structuredClone(snapshot);
  await expect(
    collectBagInputs(snapshot, async (path) => {
      if (path.endsWith("/88")) throw Error("provider outage");
      return get(path);
    }),
  ).rejects.toThrow(/outage/);
  expect(snapshot).toEqual(unchanged);
  expect(await collectBagInputs(snapshot, get)).toEqual({
    snapshot,
    requests: 3,
    documentedOptIns: [],
  });
  const missing = await collectBagInputs(snapshot, async (path) =>
    path === base ? get(path) : { value: null, source: source(path) },
  );
  expect(evaluateBags(missing.snapshot)[0].score).toBeNull();
  job.head_sha = "b".repeat(40);
  await expect(collectBagInputs(input, get)).rejects.toThrow(/job/i);
  pin.checks.value.runs[0].url = jobUrl.replace(repository, "another/project");
  expect((await collectBagInputs(input, get)).requests).toBe(2);
});

it("rejects private repositories, changed README text and unrelated revision sources", async () => {
  const { input, get, responses, readme } = await fixture();
  responses[base].private = true;
  await expect(collectBagInputs(input, get)).rejects.toThrow(/public/i);
  responses[base].private = false;
  readme.html_url = readme.html_url.replace(revision, "b".repeat(40));
  await expect(collectBagInputs(input, get)).rejects.toThrow(/README/);
  readme.html_url = readme.html_url.replace("b".repeat(40), revision);
  const original = readme.content;
  readme.content = Buffer.from("Completely different").toString("base64");
  await expect(collectBagInputs(input, get)).rejects.toThrow(/blob/);
  readme.content = original;
  input.entries[0].documentation.value[0].quote = "Altered excerpt";
  await expect(collectBagInputs(input, get)).rejects.toThrow(/README/);
});

it("retains contradictory lines for the veto and drops over-budget samples as a whole", async () => {
  const intro = "Unified bags.\nSells your junk.\nItem search.\n";
  const { input, get } = await fixture(intro + "Item search is broken.");
  const { snapshot } = await collectBagInputs(input, get);
  expect(snapshot.entries[0].documentation.additionalLines).toHaveLength(3);
  expect(evaluateBags(snapshot)[0].ratings.scope).toBeNull();
  const long = await fixture(
    intro + "Repairs.\n".repeat(24) + "Item search is broken.",
  );
  const next = await collectBagInputs(long.input, long.get);
  expect(
    next.snapshot.entries[0].documentation.additionalLines,
  ).toBeUndefined();
  expect(evaluateBags(next.snapshot)[0].ratings.scope).toBeNull();
});

it("does not collect a checklist or fenced example as a feature", async () => {
  const { input, get } = await fixture(
    "Unified bags.\nSells your junk.\n- [ ] Item search.\n~~~\nItem search.\n~~~",
  );
  const { snapshot } = await collectBagInputs(input, get);
  expect(snapshot.entries[0].documentation.additionalLines).toEqual([
    { line: 2, quote: "Sells your junk." },
  ]);
  expect(evaluateBags(snapshot)[0].ratings.scope).toBeNull();
});

it("stops before exceeding the request budget even when jobs are unavailable", async () => {
  const { input, get, pin } = await fixture();
  const checks = pin.checks.value;
  checks.totalCount = 100;
  checks.runs = Array.from({ length: 100 }, (_, i) => ({
    ...checks.runs[0],
    url: jobUrl.replace("/88", `/${i + 1}`),
  }));
  let requests = 0;
  await expect(
    collectBagInputs(input, async (path) => {
      requests++;
      return path.includes("/actions/jobs/")
        ? { value: null, source: source(path) }
        : get(path);
    }),
  ).rejects.toThrow(/budget/);
  expect(requests).toBe(100);
});

it.each([
  "Item search.\nItem search is broken [bug](#42).",
  "Item search.\nItem search is broken [bug](https://example.org/42).",
  "> - [ ] Item search.",
  "1. [ ] Item search.",
  "[Item search][example]",
  "![Item search](image.png)",
])("does not infer scope from ambiguous Markdown: %s", async (search) => {
  const { input, get } = await fixture(
    `Unified bags.\nSells your junk.\n${search}`,
  );
  const { snapshot } = await collectBagInputs(input, get);
  expect(evaluateBags(snapshot)[0].ratings.scope).toBeNull();
});

it("collects dated opt-in quotes apart from the scoring inputs without more reads", async () => {
  for (const [quote, topic] of [
    ["Auto-repair is disabled by default.", "repair"],
    ["The addon can sell junk, but it is disabled by default.", "junk-sale"],
    [
      "- Repairing gear, sorting bags, and marking icons, all off by default.",
      "repair",
    ],
    ["It can repair gear too, but that’s off until you turn it on.", "repair"],
    [
      "Sells junk at merchants. It can repair your gear, but that's off until you turn it on.",
      "repair",
    ],
    ["- Auto-sell junk must be enabled in settings.", "junk-sale"],
    [
      "- **Options:** selling junk, sorting items,\n  and optional highlights, all off until you turn them on.",
      "junk-sale",
    ],
  ]) {
    const { input, get, readme } = await fixture("Unified bags.\n\n" + quote);
    const { snapshot, requests, documentedOptIns } = await collectBagInputs(
      input,
      get,
    );
    expect(requests).toBe(3);
    expect(documentedOptIns).toEqual([
      {
        method: "merchant-opt-in-v1",
        tier: "documented",
        topic,
        addonId: "github:678",
        repository,
        revision,
        tag: "v1",
        source: source(base + "/readme?ref=" + revision),
        blob: readme.sha,
        url: readme.html_url + "#L3" + (quote.includes("\n") ? "-L4" : ""),
        quote,
      },
    ]);
    expect(evaluateBags(snapshot)[0].ratings.defaultPath).toBeNull();
    expect(JSON.stringify(snapshot)).not.toContain("merchant-opt-in-v1");
    snapshot.entries[0].documentation.status = "conflicting";
    expect((await collectBagInputs(snapshot, get)).documentedOptIns).toEqual(
      [],
    );
  }
});

it("does not turn a capability, ambiguous opt-in, example, or contradiction into a default", async () => {
  const sale = "Junk selling is off by default.";
  for (const text of [
    "Automatically repairs gear.",
    "Optional auto-repair.",
    "Auto-repair is not off by default.",
    "It can repair gear and show alerts, but that's off until you turn it on.",
    "An icon for selling junk is off by default.",
    "- Selling junk is enabled, repairs are off by default.",
    "- Selling junk and optional labels are off by default.",
    "- Selling junk,\n- labels and icons, all off until you turn them on.",
    "- [ ] " + sale,
    "> " + sale,
    "~~~\n" + sale + "\n~~~",
    "<!--\n" + sale + "\n-->",
    "    " + sale,
    "## Roadmap\n\n" + sale,
    "## Examples\n\n" + sale,
    "## Planned\n### Details\n\n" + sale,
    "Old versions:\n\n" + sale,
    sale + "\n\nIt is enabled by default for all new installs.",
    sale + "\n\nThis is false.",
    sale + "\n\nSelling all junk is enabled by default.",
    "- " + sale + "\n- Except for new installs.",
    "Changelog\n=========\n\n" + sale,
    sale + "\n\nSelling **junk** is enabled by default.",
    sale + "\n\nSelling your\n junk is on by default.",
    sale + "\n\n_Selling_ _junk_ is on by default.",
    "A different addon sells junk. It can repair gear too, but that’s off until you turn it on.",
    "Another tool:\n\n" + sale,
    "Unsupported features\n-----\n\n" + sale,
    "At a vendor another plugin sells junk. It can repair gear, but it's off by default.",
    "Old versions:\n" + sale,
    "Examples:\n- " + sale,
    "## Unsupported\n\n- " + sale,
    "It sells junk and repairs your gear. It can sell junk, but it is off by default.",
    sale + "\n\nJunk selling is enabled.",
    sale + "\n\nAutoSellJunk starts on.",
    sale + "\nexcept for new installs.",
    sale + "\n\nThis is no longer true.",
    "- Icons for selling junk, labels and highlights, all off by default.",
  ]) {
    const { input, get } = await fixture("Unified bags.\n\n" + text);
    expect((await collectBagInputs(input, get)).documentedOptIns, text).toEqual(
      [],
    );
  }
});

it("only accepts the release title as a top-level heading", async () => {
  for (const [title, count] of [
    ["Changelog", 0],
    ["Old features", 0],
    ["Bags", 1],
  ]) {
    const { input, get } = await fixture(
      "# " + title + "\n\nJunk selling is off by default.",
    );
    expect((await collectBagInputs(input, get)).documentedOptIns).toHaveLength(
      count,
    );
  }
});

it("withholds unbound or outdated opt-in evidence", async () => {
  const { get, input, pin } = await fixture(
    "Unified bags.\n\nJunk selling is off by default.",
  );
  pin.release.publishedAt = "2026-11-30T00:00:00Z";
  const good = await collectBagInputs(input, get);
  expect(good.documentedOptIns).toHaveLength(1);
  for (const patch of [
    { observedAt: "invalid" },
    { observedAt: "2019-12-01T00:00:00Z" },
    { url: "https://api.github.com/repositories/123/readme?ref=" + revision },
  ]) {
    const next = await collectBagInputs(good.snapshot, async (path) => {
      const result = await get(path);
      if (path.includes("/readme?ref=")) Object.assign(result.source, patch);
      return result;
    });
    expect(next.documentedOptIns).toEqual([]);
  }
  const missing = await collectBagInputs(good.snapshot, async (path) =>
    path.includes("/readme?ref=") ? { value: null } : get(path),
  );
  expect(missing.documentedOptIns).toEqual([]);
});
