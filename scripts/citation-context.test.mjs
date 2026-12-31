import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import pilot from "../evidence/grounded/pilot-2026-11-29.json" with { type: "json" };
import { extractDocumentation, methodVersion } from "./grounded-assessment.mjs";
import { compareCitationContext } from "./citation-context.mjs";

function fixture(text, sample = text) {
  const seed = pilot.entries[0];
  const pin = { ...seed, documentation: { ...seed.documentation } };
  pin.documentation.methodVersion = methodVersion;
  pin.documentation.value = extractDocumentation(sample, pin.categories);
  const bytes = Buffer.from(text);
  const file = {
    encoding: "base64",
    type: "file",
    path: "README.md",
    url: `https://api.github.com/repos/${pin.repository}/contents/README.md?ref=${pin.revision}`,
    html_url: `https://github.com/${pin.repository}/blob/${pin.revision}/README.md`,
    size: bytes.length,
    content: bytes.toString("base64"),
    sha: createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex"),
  };
  return { pin, file };
}

it("keeps the surrounding qualification, exact line range and shared criteria", () => {
  const block =
    "## Equipped items\r\nThis will not\r\nsearch and sort your bags\r\nunless you turn it on.";
  const { pin, file } = fixture(
    "# Features\r\n \t\r\n" + block + "\r\n\r\nMore.",
  );
  const report = compareCitationContext(pin, file);
  expect(report).toMatchObject({
    method: "readme-context-v1",
    revision: pin.revision,
    blob: file.sha,
    matches: ["unified", "search"].map((id) => ({
      category: "inventory",
      id,
      baseline: { line: 5, quote: "search and sort your bags" },
      context: { line: 5, from: 3, to: 6, quote: block },
    })),
  });
});

it("replays each topic separately and admits no new evidence", () => {
  const first = "Search and sort your bags.";
  const second = "Search your bags.";
  const { pin, file } = fixture(
    [first, "x".repeat(320), "", second, ""].join("\n"),
  );
  expect(compareCitationContext(pin, file).matches).toMatchObject([
    { id: "unified", baseline: { line: 1 }, context: null },
    {
      id: "search",
      baseline: { line: 1 },
      context: { line: 4, quote: second },
    },
  ]);
  expect(pin.documentation.value).toHaveLength(2);
});

it("never clips a block, fills from match 81 or trusts a partial final block", () => {
  const exact = "Search your bags.".padEnd(320, "!");
  const sample = " ".repeat(131072 - 3 - exact.length) + "\n\n" + exact + "\n";
  for (const [text, excerpts] of [
    [exact + "\n\nNext.", true],
    [exact + " ", false],
    ["Search your bags.\n".repeat(80) + "\nSearch your bags.", false],
    [sample + "except when hidden.", false],
    // The collector accepts a terminating newline at offset 131072.
    ["x" + sample, true],
  ]) {
    const { pin, file } = fixture(text, text.slice(0, 131072));
    expect(Boolean(compareCitationContext(pin, file).matches[0].context)).toBe(
      excerpts,
    );
  }
});

it("withholds missing, stale and conflicting documentation", () => {
  const { pin, file } = fixture("Search your bags.");
  expect(compareCitationContext(pin, null)).toMatchObject({
    status: "unavailable",
    matches: [],
  });
  pin.documentation.status = "conflicting";
  expect(compareCitationContext(pin, file)).toMatchObject({
    status: "conflicting",
    matches: [],
  });
  delete pin.documentation.status;
  pin.revision = "b".repeat(40);
  expect(compareCitationContext(pin, file)).toMatchObject({
    status: "stale",
    matches: [],
  });
  delete pin.documentation;
  expect(compareCitationContext(pin, file)).toMatchObject({
    status: "unknown",
    matches: [],
  });
});

it("rejects another revision, damaged blobs and altered saved excerpts", () => {
  const { pin, file } = fixture("Search your bags.");
  for (const change of [
    { html_url: file.html_url.replace(pin.revision, "f".repeat(40)) },
    { sha: "a".repeat(40) },
  ])
    expect(() => compareCitationContext(pin, { ...file, ...change })).toThrow();
  file.path = "README.txt";
  file.html_url = file.html_url.replace(".md", ".txt");
  expect(() => compareCitationContext(pin, file)).toThrow();
  file.url = file.url.replace(".md", ".txt");
  expect(compareCitationContext(pin, file).matches).toHaveLength(1);
  pin.documentation.value[0].line = 2;
  expect(() => compareCitationContext(pin, file)).toThrow();
});
