// Offline v0.2 calibration only. Keep repository evidence separate from
// reader judgments and make no claim about actual in-game behavior.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { githubRequests } from "./collect-evidence.mjs";
import { compareBags, evaluateBags } from "./bag-assessment.mjs";
import { scoreRatings } from "./assess-evidence.mjs";
import sample from "../evidence/fixtures/bag-assessment-v1.json" with { type: "json" };
import saved from "../evidence/fixtures/reader-evidence.json" with { type: "json" };

const method = "bag-reader-bounds-v1";
const sha = (value) => /^[a-f0-9]{40}$/.test(value);
const baseOf = (pin) => "/repositories/" + pin.addonId.slice(7);
const treePath = (base, tree) => base + "/git/trees/" + tree + "?recursive=1";
const inputSha256 = (p, facts) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        method,
        p.addonId,
        p.repository,
        p.revision,
        p.release?.tag,
        p.manifestPath,
        p.manifest?.blob,
        p.documentation?.source?.url,
        p.documentation?.value,
        { ...facts, inputSha256: undefined },
      ]),
    )
    .digest("hex");
const developer =
  /\b(?:contribut\w*|maintainers?|python\d*|validate|verify\.\w+|developers?|development|dev\s+setup|build|building|prerequisites?|tests?|testing|validation|lint|luacheck|busted|(?<!\.)lua\d*|pull requests?|clone|dependencies for|npm|pytest|yarn|github actions|toolchain|command.line|checkout|set up|run tests)\b/i;
const uncertain =
  /\b(?:not|cannot|never|only if|might|unless|fails?|no|without|(?:does|did|ca|wo|do)n['’]t)\b/i;
const blocked =
  /<!--|<\/?[a-z]|^[ \t]*(?:~~~|>|-?[ \t]*\[[ xX]\])|\b(?:incompatible|retired|deprecated|inaccessible|unimplemented|disabled|sample|example|planned|prototype|unsupported|obsolete|placeholder|broken|removed|todo|unavailable|roadmap|no longer|not implemented|(?:does not|doesn['’]t|won['’]t|cannot|can['’]t) (?:work|run|support|function|install|open|load|reset|launch)|do not|retail.only)\b/im;

// Accept only a single documented entry point. Extra guides, links and
// instructions aimed at contributors require review outside this rule.
function commandPath(text, pin) {
  const lines = text.split(/\r?\n/);
  if (
    developer.test(text) ||
    blocked.test(text) ||
    lines.some(
      (line) =>
        /^\s*\[[^\]]+\]:|\]\[/.test(line) ||
        (/\b(?:command|shortcut|setup|installation|guide|reset|config|settings|options)s?\b|(?:^|\s)\/\w+/i.test(
          line,
        ) &&
          uncertain.test(line)),
    )
  )
    return null;
  for (const [, url] of text.matchAll(/\]\(([^)]*)\)/g)) {
    if (
      !url.startsWith("#") &&
      !/^https:\/\/img\.shields\.io\/badge\//.test(url) &&
      url !== "LICENSE.md" &&
      ![
        `https://github.com/${pin.repository}/releases`,
        `https://github.com/${pin.repository}`,
        `https://github.com/${pin.repository.split("/")[0]}`,
      ].includes(url)
    )
      return null;
  }
  // Permit a fenced install directory, never a fenced set of instructions.
  let fence = false;
  for (const s of lines) {
    if (/^\s*```/.test(s)) fence = !fence;
    else if (
      fence &&
      !/^\s*[\w \\/-]+[\\/]Interface[\\/]AddOns[\\/]?\s*$/i.test(s)
    )
      return null;
  }
  if (fence) return null;
  const section = (pattern) => lines.findIndex((s) => pattern.test(s));
  const intro = section(/^## /);
  const purpose = section(
    /^(?![#[\s])(?=.*\b(?:bags?|inventory)\b)(?=.*\bForever\b)(?=.*\b(?:window|windows|management|search|replacement|view)\b)/i,
  );
  const search = section(/^Type\b[^.?!]*\bsearch box\b/i);
  const commands = section(/^## [^\w]*(?:Slash )?Commands\s*$/i);
  const install = section(/^## [^\w]*Install(?:ation)?(?: Guide)?\s*$/i);
  if (
    purpose < 0 ||
    purpose >= intro ||
    uncertain.test(lines[purpose]) ||
    lines[purpose].includes("?") ||
    search < 0 ||
    uncertain.test(lines[search].split(/search box/i)[0]) ||
    lines[search].includes("?") ||
    commands < 0 ||
    install < 0
  )
    return null;

  const folder = pin.manifestPath
    .split("/")
    .at(-1)
    .replace(/\.toc$/i, "");
  const steps = lines
    .slice(install + 1)
    .join("\n")
    .split(/^#/m)[0];
  const action = steps.match(
    /^(?:\d+\. )?(?:Copy|Extract|Move) (?:the )?(?:`([\w.-]+)`(?: folder)?|archive) into (.+)$/im,
  );
  const target =
    action?.[1] ?? steps.match(/\bfolder (?:is )?named `([\w.-]+)`/i)?.[1];
  if (
    !action ||
    target !== folder ||
    /\b(?:do not|cannot|never|instead|wrong)\b/i.test(steps)
  )
    return null;
  // The destination must be part of the instruction, not an unrelated
  // example, link or warning later in the installation section.
  const path = /^(?:your |the )?World of Warcraft directory:$/i.test(action[2])
    ? steps
        .slice(action.index + action[0].length)
        .match(/^\n *```\n *([^\n]+)\n *```/)?.[1]
    : action[2].match(/^`([^`]+)`\.?$/)?.[1];
  if (
    !path ||
    !/^(?:World of Warcraft[\\/](?:_[\w]+_[\\/])?)?Interface[\\/]AddOns[\\/]?$/i.test(
      path,
    )
  )
    return null;
  const facts = {
    purpose: purpose + 1,
    install: install + 1,
    search: search + 1,
  };
  const roots = new Set();
  const seen = new Set();
  for (
    let i = commands + 1;
    i < lines.length && !lines[i].startsWith("#");
    i++
  ) {
    const row = lines[i].match(
      /^\|\s*`(\/\w+)(?: (\w+))?`(?: or `\/\w+`)?\s*\|\s*([^|]+)\|\s*$/,
    );
    if (!row) continue;
    const [, root, action, meaning] = row;
    const command = [root, action].join(" ").toLowerCase();
    if (seen.has(command)) return null;
    seen.add(command);
    let role;
    if (
      !action &&
      /^(?:Open|Toggle|Show)\b.*\bbags?\b/i.test(meaning) &&
      !/\b(?:config|settings|options|menu)\b/i.test(meaning)
    )
      role = "open";
    if (
      /^(options|settings|config)$/.test(action) &&
      /^(?:Open|Show)\b.*\b(?:options|settings|configuration)\b/i.test(meaning)
    )
      role = "settings";
    if (
      action === "reset" &&
      /^(?:Put|Restore|Reset)\b.*\b(?:windows?|positions?|defaults?)\b/i.test(
        meaning,
      )
    )
      role = "recovery";
    if (role) {
      if (facts[role] || uncertain.test(meaning) || meaning.includes("?"))
        return null;
      roots.add(root);
      facts[role] = i + 1;
    }
  }
  return roots.size === 1 && facts.open && facts.settings && facts.recovery
    ? facts
    : null;
}

function bytesOf(file, expected) {
  if (
    file?.encoding !== "base64" ||
    typeof file.content !== "string" ||
    file.content.length > 200_000 ||
    file.sha !== expected
  )
    return null;
  const bytes = Buffer.from(file.content, "base64");
  if (
    bytes.length > 128 * 1024 ||
    createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex") !== expected
  )
    return null;
  return bytes.toString("utf8");
}

const nonGuide =
  /(?:^|\/)(?:license(?:\.md|\.txt)?|OFL\.txt|\.gitignore|\.gitattributes|\.travis\.yml|\.luacheckrc|\.pkgmeta)$|\.(?:lua|toc|xml|tga|blp|png|svg|ttf|ps1)$|^\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)Libs\/(?:README\.md|changelogs?\.txt|changes\.txt)$/i;

async function inspect(pin, get) {
  const base = baseOf(pin);
  const { value: repo } = await get(base, true);
  if (
    repo?.private !== false ||
    repo.visibility !== "public" ||
    "github:" + repo.id !== pin.addonId ||
    repo.full_name !== pin.repository
  )
    return null;
  const commit = await get(base + "/git/commits/" + pin.revision, true);
  const tree = commit.value?.tree?.sha;
  if (!sha(tree) || commit.value.sha !== pin.revision) return null;
  const { value, source } = await get(treePath(base, tree), true);
  if (
    value?.sha !== tree ||
    value.truncated !== false ||
    !Array.isArray(value.tree) ||
    value.tree.length > 10_000
  )
    return null;
  const proof = {
    revision: pin.revision,
    commit: commit.source,
    tree,
    source,
    entries: value.tree.length,
  };
  const paths = new Set();
  const changes = new Set();
  let blob, manifest;
  let extra = false;
  for (const item of value.tree) {
    const path = item.path;
    if (
      typeof path !== "string" ||
      path.split("/").some((v) => !v || v === ".." || v === ".") ||
      paths.has(path) ||
      !sha(item.sha)
    )
      return null;
    paths.add(path);
    if (item.type === "tree" && item.mode === "040000") continue;
    if (item.type !== "blob" || !["100644", "100755"].includes(item.mode))
      return {
        ...proof,
        reason: "Non-regular source path requires inspection.",
      };
    if (
      /(?:^|[/ ._-])(?:docs?|guides?|install(?:ation)?|usage|onboarding|help|instructions?|tutorial|setup|getting.started)(?:[._ /-]|$)/i.test(
        path,
      )
    )
      extra = true;
    if (path === pin.manifestPath) manifest = item.sha;
    if (path === "README.md") blob = item.sha;
    else if (/(?:^|\/)changelog\.md$/i.test(path)) changes.add(item.sha);
    else if (!nonGuide.test(path)) extra = true;
  }
  if (!manifest || (pin.manifest?.blob && pin.manifest.blob !== manifest))
    return null;
  if (!blob) return { ...proof, reason: "No root README.md." };
  const page = await get(base + "/readme?ref=" + pin.revision, true);
  const text = bytesOf(page.value, blob);
  if (
    !text ||
    page.value.path !== "README.md" ||
    page.value.type !== "file" ||
    pin.documentation?.value == null ||
    (pin.documentation.blob && pin.documentation.blob !== blob) ||
    pin.documentation.value.some(
      ({ line, quote }) => text.split(/\r?\n/)[line - 1]?.trim() !== quote,
    )
  )
    return { ...proof, reason: "Unreconciled README." };
  Object.assign(proof, { blob, readme: page.source });
  if (extra || changes.size > 2)
    return { ...proof, reason: "Additional paths require inspection." };
  const badge = text
    .trim()
    .match(
      /^!\[(?:CI|build|test)(?:[- ]\w+)?\]\((https:\/\/github\.com\/[^/]+\/[^/]+)\/(?:actions\/)?workflows\/[^/\s]+\/badge\.svg\)$/i,
    );
  if (
    badge &&
    !changes.size &&
    ![...paths].some((path) => /(?:^|\/)Libs\//i.test(path)) &&
    badge[1] === "https://github.com/" + pin.repository
  )
    return { ...proof, badge: true };
  const lines = commandPath(text, pin);
  if (!lines)
    return { ...proof, reason: "No unambiguous command and setup path." };
  const history = [];
  for (const hash of changes) {
    const release = await get(base + "/git/blobs/" + hash, true);
    const content = bytesOf(release.value, hash);
    if (content === null || developer.test(content))
      return { ...proof, reason: "Unresolved contributor guidance." };
    history.push({ blob: hash, source: release.source });
  }
  return { ...proof, lines, history };
}

export async function collectReaderEvidence(snapshot, get) {
  const ids = new Set(evaluateBags(snapshot).map((t) => t.addonId));
  assert.ok(ids.size <= 50, "Exceeded 50-release reader trial limit");
  const evidence = {};
  for (const pin of snapshot.entries) {
    if (!ids.has(pin.addonId)) continue;
    const facts = await inspect(pin, get);
    evidence[pin.addonId] = facts && {
      ...facts,
      inputSha256: inputSha256(pin, facts),
    };
  }
  return evidence;
}

export function readerRating(pin, evidence = saved) {
  const p = evidence[pin.addonId];
  const base = baseOf(pin);
  const valid = (source, path) =>
    source?.url === "https://api.github.com" + base + path &&
    Number.isFinite(Date.parse(source.observedAt));
  const unknown = {
    rating: null,
    reason: "No matching complete guide evidence.",
  };
  if (
    !p ||
    p.revision !== pin.revision ||
    p.inputSha256 !== inputSha256(pin, p) ||
    p.status ||
    !sha(p.tree) ||
    (pin.manifestTree && p.tree !== pin.manifestTree.sha) ||
    !valid(p.commit, "/git/commits/" + pin.revision) ||
    !valid(p.source, "/git/trees/" + p.tree + "?recursive=1") ||
    !Number.isSafeInteger(p.entries) ||
    p.entries <= 0 ||
    p.entries > 10_000
  )
    return unknown;
  if (p.reason) return { rating: null, reason: p.reason };
  const docs = pin.documentation;
  if (
    !sha(p.blob) ||
    !valid(p.readme, "/readme?ref=" + pin.revision) ||
    docs?.revision !== pin.revision ||
    docs.status ||
    pin.manifest?.status ||
    pin.manifest?.revision !== pin.revision ||
    !docs.value ||
    (docs.blob && p.blob !== docs.blob)
  )
    return unknown;
  if (p.badge === true && !p.lines && !p.history)
    return {
      rating: 0,
      reason: "Only a CI badge in the inspected README, no other player guide.",
    };
  if (
    p.badge ||
    !Array.isArray(p.history) ||
    p.history.length > 2 ||
    p.history.some(
      (c) => !sha(c.blob) || !valid(c.source, "/git/blobs/" + c.blob),
    ) ||
    !["purpose", "install", "open", "settings", "search", "recovery"].every(
      (k) => Number.isSafeInteger(p.lines?.[k]) && p.lines[k] > 0,
    )
  )
    return unknown;
  return {
    rating: 2,
    lines: p.lines,
    reason:
      "Explicit player path (2–3), no documented contributor setup and validation route (0–1).",
  };
}

if (import.meta.main) {
  const [input, output] = process.argv.slice(2);
  if (input) {
    assert.ok(output, "Expected input and new output paths");
    let requests = 0;
    const start = Date.now();
    const get = githubRequests({
      fetcher: fetch,
      clock: () => new Date(),
      token: process.env.GITHUB_TOKEN,
    });
    const facts = await collectReaderEvidence(
      JSON.parse(await readFile(input, "utf8")),
      (...args) => {
        requests++;
        return get(...args);
      },
    );
    await writeFile(output, JSON.stringify(facts, null, 2) + "\n", {
      flag: "wx",
    });
    console.log({ requests, durationMs: Date.now() - start });
  } else {
    const rows = compareBags().rows.map(
      ({ addonId, trial, review, revision, exclusion }) => {
        if (!trial) return { addonId, revision, exclusion };
        const check = readerRating(
          sample.entries.find((p) => p.addonId === addonId),
        );
        const { score, coverage } = scoreRatings({
          ...trial.ratings,
          documentation: check.rating,
        });
        return {
          addonId,
          revision,
          check,
          review: review.ratings.documentation,
          score,
          coverage,
          delta: score === null ? null : score - review.score,
        };
      },
    );
    console.log(JSON.stringify({ method, rows }, null, 2));
  }
}
