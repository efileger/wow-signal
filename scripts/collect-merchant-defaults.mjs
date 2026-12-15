import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { githubRequests } from "./collect-evidence.mjs";
import { evaluateBags } from "./bag-assessment.mjs";
import { evidencePaths } from "./grounded-assessment.mjs";
import { extractor, inspectLua } from "./merchant-defaults.mjs";

function decode(file, path) {
  if (
    !file ||
    file.size > 256 * 1024 ||
    typeof file.content !== "string" ||
    file.content.length > 400 * 1024 ||
    file.type !== "file" ||
    file.path !== path ||
    file.encoding !== "base64" ||
    file.submodule_git_url
  )
    return null;
  const bytes = Buffer.from(file.content, "base64");
  if (bytes.length !== file.size) return null;
  const sha = createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  assert.equal(file.sha, sha, "Git blob mismatch");
  return bytes.toString("utf8");
}

// Resolve only explicit Lua entries relative to the selected manifest.
// No guessing across flavors, XML includes, symlinks or library folders.
function filePaths(manifestPath, text, extra) {
  const folder = manifestPath.slice(0, manifestPath.lastIndexOf("/") + 1);
  const main = manifestPath.slice(folder.length).replace(/\.toc$/i, ".lua");
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((s) => s.trim().replaceAll("\\", "/"))
        .filter(
          (s) =>
            /^(?:[\w-]+\/)*[\w.-]+\.lua$/i.test(s) &&
            !/(?:^|\/)(?:libs?|libraries|tests?|spec|examples?|mocks?)\//i.test(
              s,
            ) &&
            !(
              extra &&
              /(?:^|\/)(?:locales?|localization|translations?|simulators?|tools)\//i.test(
                s,
              )
            ) &&
            (s === main ||
              extra?.test(s) ||
              /(?:^|\/)(?:core|config|settings|defaults|database|init|merchant|vendor)\.lua$/i.test(
                s,
              )),
        )
        .map((s) => folder + s),
    ),
  ];
}

export async function collectMerchantDefaults(snapshot, get) {
  const eligible = new Set(evaluateBags(snapshot).map((t) => t.addonId));
  assert.ok(
    eligible.size <= 50 && snapshot.entries.length <= 500,
    "Oversize trial",
  );
  const entries = {};
  for (const pin of snapshot.entries) {
    if (!eligible.has(pin.addonId)) continue;
    const sample = await inspectManifest(pin, get, inspectLua);
    if (sample) entries[pin.addonId] = { extractor, ...sample };
  }
  return entries;
}

export async function inspectManifest(pin, get, inspect, extra) {
  const { addonId, revision, manifestPath } = pin;
  const base = "/repositories/" + addonId.slice(7);
  const repo = (await get(base, true)).value;
  if (
    !repo ||
    repo.private !== false ||
    repo.visibility !== "public" ||
    repo.full_name !== pin.repository ||
    repo.id !== Number(addonId.slice(7))
  )
    return null;
  const { value, source } = await get(evidencePaths(pin).manifest, true);
  const text = decode(value, manifestPath);
  if (!text || (pin.manifest.blob && pin.manifest.blob !== value.sha))
    return null;
  const paths = filePaths(manifestPath, text, extra);
  if (paths.length > 8) return null;
  const files = [];
  for (const path of paths) {
    const url =
      base +
      "/contents/" +
      path.split("/").map(encodeURIComponent).join("/") +
      "?ref=" +
      revision;
    const response = await get(url, true);
    const code = decode(response.value, path);
    if (!code) break;
    try {
      files.push({
        path,
        blob: response.value.sha,
        source: response.source,
        ...inspect(code),
      });
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof RangeError))
        throw error;
      break;
    }
  }
  return files.length === paths.length
    ? { revision, manifest: value.sha, source, files }
    : null;
}

if (import.meta.main) {
  const [path, output] = process.argv.slice(2);
  assert.ok(
    path && output,
    "Usage: node scripts/collect-merchant-defaults.mjs <grounded.json> <new-output.json>",
  );
  const input = JSON.parse(await readFile(path, "utf8"));
  let requests = 0;
  const get = githubRequests({
    fetcher: (...args) => {
      requests++;
      return fetch(...args);
    },
    clock: () => new Date(),
    token: process.env.GITHUB_TOKEN,
  });
  const result = await collectMerchantDefaults(input, get);
  await writeFile(output, JSON.stringify(result, null, 2) + "\n", {
    flag: "wx",
  });
  console.error(`${requests} GitHub requests`);
}
