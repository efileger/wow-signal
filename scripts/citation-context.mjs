// Offline calibration only. A short block can still discuss a different
// feature, a limitation or another add-on. Never infer support from length.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assessGroundedEvidence,
  canReuseDocumentation,
  extractDocumentation,
} from "./grounded-assessment.mjs";
import { readGroundedInput } from "./grounded-input.mjs";

const limit = 128 * 1024;

function verifySample(pin, file) {
  const { repository, revision, categories, documentation } = pin;
  assert.ok(
    file.type === "file" &&
      /^(?:(?:docs|\.github)\/)?readme(?:\.md|\.markdown|\.txt)?$/i.test(
        file.path,
      ) &&
      file.url ===
        `https://api.github.com/repos/${repository}/contents/${file.path}?ref=${revision}` &&
      file.html_url ===
        `https://github.com/${repository}/blob/${revision}/${file.path}` &&
      file.encoding === "base64" &&
      typeof file.content === "string" &&
      file.content.length <= 2 * 1024 * 1024,
    "Expected a pinned GitHub README response",
  );
  const bytes = Buffer.from(file.content, "base64");
  const hash = createHash(revision.length === 40 ? "sha1" : "sha256")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  assert.ok(
    bytes.length === file.size && file.sha === hash,
    "Invalid README blob",
  );
  const text = bytes.toString("utf8");
  // Match collectGroundedEvidence exactly, including the boundary newline.
  const sample =
    text.length > limit
      ? text.slice(0, text.lastIndexOf("\n", limit) + 1)
      : text;
  assert.deepEqual(
    extractDocumentation(sample, categories),
    documentation.value,
    "Pinned excerpts differ",
  );
  return { lines: sample.split("\n"), truncated: sample.length < text.length };
}

function surroundingBlock({ lines, truncated }, line) {
  let start = line - 1,
    end = start;
  while (start > 0 && lines[start - 1].trim()) start--;
  while (end + 1 < lines.length && lines[end + 1].trim()) end++;
  // A trailing newline on the last sampled line does not prove a blank separator.
  if (truncated && end + 2 >= lines.length) return null;
  const quote = lines
    .slice(start, end + 1)
    .join("\n")
    .replace(/\r$/, "");
  return quote.length <= 320
    ? { line, from: start + 1, to: end + 1, quote }
    : null;
}

const replay = (entry) =>
  assessGroundedEvidence({
    schemaVersion: 1,
    clientInterface: 16001,
    entries: [entry],
  }).assessments[0];

export function compareCitationContext(pin, file) {
  const baseline = replay(pin);
  const { addonId, repository, revision, documentation } = pin;
  const { status, source } = baseline.engineering.documentation;
  const report = {
    method: "readme-context-v1",
    addonId,
    repository,
    revision,
    extraction: documentation?.methodVersion,
    source,
    status,
    matches: [],
  };
  if (status !== "current") return report;
  if (!file) return { ...report, status: "unavailable" };
  if (!canReuseDocumentation(pin)) return { ...report, status: "unsupported" };
  const sample = verifySample(pin, file);
  const blocks = new Map(
    documentation.value.map(({ line }) => [
      line,
      surroundingBlock(sample, line),
    ]),
  );
  // Filter the original matches before replay. Context must never supply
  // extra keywords, alter the task rules or admit an 81st match.
  const value = documentation.value.filter(({ line }) => blocks.get(line));
  const trial = replay({ ...pin, documentation: { ...documentation, value } });
  const matches = baseline.tasks.flatMap(({ category, criteria }, t) =>
    criteria.flatMap(({ id, evidence }, i) => {
      if (!evidence) return [];
      const candidate = trial.tasks[t].criteria[i].evidence;
      return [
        {
          category,
          id,
          baseline: { line: evidence.line, quote: evidence.quote },
          context: candidate ? blocks.get(candidate.line) : null,
        },
      ];
    }),
  );
  return { ...report, blob: file.sha, url: file.html_url, matches };
}

if (import.meta.main) {
  const [id, path] = process.argv.slice(2);
  const pin = readGroundedInput().entries.find((p) => p.addonId === id);
  assert.ok(
    pin && path,
    "Expected an active github:id and a saved README response path",
  );
  const file = JSON.parse(readFileSync(path, "utf8"));
  console.log(JSON.stringify(compareCitationContext(pin, file), null, 2));
}
