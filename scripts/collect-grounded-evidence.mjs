import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  evidencePaths,
  extractDocumentation,
  methodVersion,
  validateGroundedEntry,
} from "./grounded-assessment.mjs";

function textFile(file) {
  if (file === null) return null;
  assert.ok(
    file.encoding === "base64" && typeof file.content === "string",
    "Expected GitHub base64 file content",
  );
  return Buffer.from(file.content, "base64").toString("utf8");
}

function manifestHeaders(text) {
  const headers = [
    ...text.matchAll(/^\uFEFF?##[ \t]*([^:\r\n]+):[ \t]*([^\r\n]*)/gm),
  ];
  const fields = (names) =>
    headers
      .filter(([, name]) => names.includes(name.trim().toLowerCase()))
      .flatMap(([, , value]) =>
        value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      );
  const interfaces = fields(["interface", "interface-forever"]);
  return {
    interfaces:
      interfaces.length && interfaces.every((value) => /^\d+$/.test(value))
        ? [...new Set(interfaces.map(Number))]
        : null,
    requiredDependencies: fields(["dependencies", "requireddeps", "deps"]),
    optionalDependencies: fields(["optionaldeps"]),
  };
}

// Check runs can finish after the immutable files have been assessed.
export async function collectGroundedChecks(entry, get) {
  const { value, source } = await get(evidencePaths(entry).checks, true);
  const checks = { revision: entry.revision, source, value: null };
  if (value === null) return checks;
  assert.ok(
    Number.isSafeInteger(value.total_count) && Array.isArray(value.check_runs),
    "Expected GitHub check run sample",
  );
  checks.value = {
    totalCount: value.total_count,
    runs: value.check_runs.map((run) => ({
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      headSha: run.head_sha,
      url: run.html_url,
    })),
  };
  return checks;
}

// get(path, optional) is the existing bounded GitHub request adapter. The
// caller supplies already resolved release identities and the selected TOC;
// no repository search, arbitrary URL fetch or execution of add-on code here.
export async function collectGroundedEvidence(entries, get) {
  const collected = [];
  for (const entry of entries) {
    const { revision, categories } = entry;
    const paths = evidencePaths(entry);
    const read = async (path, transform) => {
      const { value, source } = await get(path, true);
      return {
        revision,
        source,
        value: value === null ? null : transform(value),
      };
    };
    const manifest = await read(paths.manifest, (file) =>
      manifestHeaders(textFile(file)),
    );
    const documentation = await read(paths.documentation, (file) => {
      const text = textFile(file);
      // Bound local processing and retained third-party text. Unknown is not
      // absence for README contents outside this sample.
      const limit = 128 * 1024;
      const sample =
        text.length > limit
          ? text.slice(0, text.lastIndexOf("\n", limit) + 1)
          : text;
      return extractDocumentation(sample, categories);
    });
    documentation.methodVersion = methodVersion;
    const checks = await collectGroundedChecks(entry, get);
    const evidence = { ...entry, manifest, documentation, checks };
    validateGroundedEntry(evidence);
    collected.push(evidence);
  }
  return { schemaVersion: 1, clientInterface: 16001, entries: collected };
}
