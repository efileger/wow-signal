import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

// Fact and documentation signals, not a new scoring method. The v0.2
// purpose/engineering weights and independently observed behavior stay separate.
const legacyMethod = "grounded-facts-v1";
const v2Method = "grounded-facts-v2";
export const methodVersion = "grounded-facts-v3";
const methods = [methodVersion, v2Method, legacyMethod];
const coordinatedBagSearch = /\bsearch and sort your bags\b/i;
const legacyProfiles = {
  inventory: {
    task: "Find needed items in bags",
    criteria: {
      unified: [
        "Bag organization",
        /bag replacement|unified bags?|single bag|bag & bank view/i,
      ],
      search: [
        "Item search",
        /item search|search (?:box|function|bar)|find an item|comprehensive search/i,
      ],
      categories: [
        "Category organization",
        /items (?:are )?organized into categor|category-based view|custom(?:izable)? categories/i,
      ],
    },
  },
  professions: {
    task: "Level a profession efficiently",
    criteria: {
      route: [
        "Skill-up route",
        /skill-up chances?|step-by-step plan|levell?ing routes?|skill range/i,
      ],
      cost: [
        "Estimated leveling cost",
        /cost per skill-up|cost-efficient routes?|cheapest (?:way|skill-up)|least gold/i,
      ],
      prices: [
        "Auction price inputs",
        /auction (?:house )?(?:prices|scan)|price unknown|no price|auctionator/i,
      ],
      recipes: [
        "Recipe and rank acquisition",
        /where to learn|trainer visits|rank quests|unlearned recipes/i,
      ],
      materials: [
        "Shopping and owned materials",
        /shopping list|materials already in your bags|bags and bank/i,
      ],
    },
  },
  quests: {
    task: "Find and progress quests",
    criteria: {
      discovery: [
        "Quest discovery",
        /quest-start pins|unaccepted quests|available quests|levelling routes|leveling routes/i,
      ],
      progress: [
        "Objective progress",
        /objective progress|goals tick off|quests? (?:are |you are )?working on|active objective|quest tracker/i,
      ],
      navigation: [
        "Navigation assistance",
        /waypoint arrow|waypoint provider|map pins|quest[- ]start (?:pins|markers)/i,
      ],
    },
  },
};

export const taskProfiles = {
  inventory: {
    task: "Find stored items and equipment",
    criteria: {
      unified: [
        "Bag organization",
        /\b(?:bag replacement|unified bags?|single bag|bag & bank view|combined bags?|bags (?:in|with) one window|bag sorting|sort (?:your )?bags)\b/i,
      ],
      search: [
        "Item search",
        /\b(?:search (?:your |across )?(?:bags|bank|inventory)|searchable (?:bags|inventory)|(?:bag|bank|inventory) item search)\b/i,
      ],
      categories: [
        "Category organization",
        /\b(?:items (?:are )?(?:organized into categories|grouped by type)|category[- ](?:based )?view|custom(?:izable)? categories)\b/i,
      ],
      equipment: [
        "Equipment lookup",
        /\b(?:equipment viewer|equipped gear|equipped items)\b/i,
      ],
    },
  },
  professions: {
    task: "Plan crafting and gathering",
    criteria: {
      route: [
        "Skill-up route",
        /\b(?:skill-up chances?|levell?ing routes?|profession levell?ing|skill-up thresholds?)\b/i,
      ],
      cost: [
        "Estimated leveling cost",
        /\b(?:cost per skill-up|cost-efficient routes?|cheapest (?:way to level|skill-up)|least gold)\b/i,
      ],
      recipes: [
        "Recipe and rank acquisition",
        /\b(?:where to learn|trainer visits|rank quests|unlearned recipes|recipe unlocks?)\b/i,
      ],
      prices: [
        "Auction price inputs",
        /\b(?:auction (?:house )?(?:prices?|scan)|AH prices?|craft and buy prices|auctionator(?:'s)? (?:prices?|last recorded price))\b/i,
      ],
      materials: [
        "Shopping and owned materials",
        /\b(?:shopping lists?|materials already in your bags|crafting materials?|reagent costs?)\b/i,
      ],
      crafting: [
        "Profession access and crafters",
        /\b(?:crafting directory|find a (?:WoW Forever )?crafter|crafting orders?|professions from (?:one|a) radial wheel|profession skill levels|crafting cooldowns?)\b/i,
      ],
      gathering: [
        "Gathering and fishing",
        /\b(?:ore veins?|mining (?:a )?nodes?|gathering nodes?|herb nodes?|cast fishing|fishing pole)\b/i,
      ],
    },
  },
  quests: {
    task: "Find and progress quests",
    criteria: {
      discovery: [
        "Quest discovery",
        /\b(?:quest-start pins|unaccepted quests|available quests|levell?ing routes|quest chains?|quest checklist|quest [^.!?]{0,24}prerequisites|quests? you can (?:still )?pick up|quest givers?)\b/i,
      ],
      progress: [
        "Objective progress",
        /\b(?:objective progress|goals tick off|quests? (?:are |you are )?working on|active objectives?|quest tracking|track (?:a |your |every )?quests?|quests ready to turn in)\b/i,
      ],
      navigation: [
        "Navigation assistance",
        /^(?=.*\bquests?\b).*\b(?:waypoint arrow|waypoint provider|map pins?|quest[- ]start (?:pins|markers))\b/i,
      ],
      log: [
        "Quest management and rewards",
        /\b(?:abandon(?:ing)? (?:all quests|selected quests|quests)|quest automation|quest rewards?)\b/i,
      ],
    },
  },
  "action-bars": {
    task: "Arrange abilities and see when to use them",
    criteria: {
      layout: [
        "Bar layout",
        /\b(?:independent bars|pet bar|stance bar|bar layout|icon padding|action bars square|(?:customize|move|resize|hide) [^.!?]{0,30}action bars?)\b/i,
      ],
      keys: [
        "Key bindings and spell sequences",
        /\b(?:action bar keybinds?|keybinding mode|one-button spell sequences?|hover keybind(?:er|ing)|keybind numbers|cast on key down)\b/i,
      ],
      feedback: [
        "Timing and range cues",
        /\b(?:cooldown (?:pulse|text|timers?)|buff timers?|proc overlays?|(?:abilities|spells?|buttons?) (?:are |is |when )?out of range|range indicator)\b/i,
      ],
    },
  },
  "unit-frames": {
    task: "Monitor players and targets",
    criteria: {
      status: [
        "Health, resources and casts",
        /\b(?:health (?:and (?:mana|power) )?(?:bars?|text|values?|percentages?)|target cast bar|power bars?|incoming heals?)\b/i,
      ],
      group: [
        "Frame layout and healing",
        /\b(?:healing frames|frames with edit mode|target and group frames|click[- ]casting|raid frame (?:layout|size)|party frame (?:layout|size))\b/i,
      ],
      names: [
        "Names and portraits",
        /\b(?:player names, NPC names|animated 3D portraits?|portrait size|nameplate (?:visibility|distance|CVar)|show (?:friendly|enemy) nameplates)\b/i,
      ],
    },
  },
  navigation: {
    task: "Locate destinations on the map",
    criteria: {
      pins: [
        "Locations and map pins",
        /\b(?:map pins?|vendor map positions|map coordinates|map markers?|pins on (?:the |your )?(?:world map|minimap))\b/i,
      ],
      route: [
        "Waypoint guidance",
        /\b(?:waypoint arrow|(?:set|add|create|for) a waypoint|turn[- ]by[- ]turn directions)\b/i,
      ],
      display: [
        "Map layout",
        /\b(?:square minimap|map zoom|(?:scale|resize|move) (?:the |your )?(?:world map|minimap))\b/i,
      ],
    },
  },
  economy: {
    task: "Compare prices and plan sales",
    criteria: {
      prices: [
        "Price evidence",
        /\b(?:auction (?:house )?prices?|auctionator prices?|vendor prices?|price history|price charts?|market prices?|Auktionshaus [^.!?]{0,64}Preise)\b/i,
      ],
      search: [
        "Auction scans and filters",
        /\b(?:auction (?:house )?scans?|scans? (?:the )?(?:auction house|AH)|filters? auction house results|auction house[^.!?]{0,50}press scan)\b/i,
      ],
      sales: [
        "Margins and selling",
        /\b(?:net profit|merchant sale tracking|crafting profits?|disenchant value|cancel [^.!?]{0,32}undercut|post auctions?|auction house cut)\b/i,
      ],
    },
  },
  utility: {
    task: "Simplify everyday controls and alerts",
    criteria: {
      merchants: [
        "Repairs and junk selling",
        /\b(?:auto[- ]?repair|repairs? (?:your )?gear|sells? (?:your )?junk|junk selling|auto[- ]?sell)\b/i,
      ],
      chat: [
        "Chat display and filtering",
        /\b(?:chat timestamps|chat tabs|chat filters?|fold repeated messages|item icons in chat|short channel names)\b/i,
      ],
      shortcuts: [
        "Window and lookup shortcuts",
        /\b(?:move the map frame|scale the full-screen map|Warcraft Logs links|copy [^.!?]{0,28}armory)\b/i,
      ],
      loot: [
        "Loot and equipment shortcuts",
        /\b(?:auto[- ]?loot|fast loot|auto[- ]?equip)\b/i,
      ],
      alerts: [
        "Combat alerts",
        /\b(?:pull warning|threat warnings?|swing timers?|range strip)\b/i,
      ],
    },
  },
};

// Reject version-prefixed task history, including quoted Markdown lists.
// Require an explicit marker or three numbers to avoid mistaking a price
// like "1.5 gold" for a version.
function versionedChecklist(line) {
  const item = /^(?:>\s*)*(?:[-+*]|\d+[.)])?\s*\[\s*(?:x\s*)?\]\s*(.*)$/i.exec(
    line.trim(),
  );
  if (!item) return false;
  const text = item[1].replace(/[*_`]/g, "").trim();
  return /^\[?(?:(?:v|version\s*:?\s*v?)\s*\d+|\d+\.\d+\.\d+)\b/i.test(text);
}

// Match prose without treating links, badges or placeholder headings as evidence.
// The original complete line is retained for attribution.
function topicText(line, method = methodVersion) {
  if (method === methodVersion && versionedChecklist(line)) return "";
  const plain = line.replace(/[*_]/g, "").trim();
  if (
    /^[-+|\s]*(?:topics?|tags?|categor(?:y|ies)|keywords?|title|downloads?|version|release|author)\s*[:|]/i.test(
      plain,
    ) ||
    /^(?:[<#]|[-+]?\s*\[\s*\])|\b(?:TODO|TBD|placeholder|coming soon|planned features?)\b/i.test(
      plain,
    )
  )
    return "";
  return plain.replace(
    /!?\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])|https?:\/\/\S+|<[^>]+>/gi,
    " ",
  );
}

// V2 already saved "sort your bags" under organization. At the same SHA,
// only saved search or history lines can change the result. Recollect to
// let later matches fill any slots freed by removing historical excerpts.
export function canReuseDocumentation({ documentation, categories }) {
  if (documentation?.methodVersion !== v2Method)
    return documentation?.methodVersion === methodVersion;
  return !documentation.value?.some(
    ({ quote }) =>
      versionedChecklist(quote) ||
      (categories.includes("inventory") &&
        coordinatedBagSearch.test(topicText(quote))),
  );
}

// Keep only exact, bounded, attributed lines from the README. The match proves
// that a topic is documented, not that the add-on implements it or defaults to it.
export function extractDocumentation(markdown, categories) {
  const patterns = categories.flatMap((category) =>
    Object.values(
      Object.hasOwn(taskProfiles, category)
        ? taskProfiles[category].criteria
        : {},
    ).map(([, pattern]) => pattern),
  );
  return markdown
    .split(/\r?\n/)
    .flatMap((quote, index) => {
      const line = quote.trim();
      if (!line || line.length > 320) return [];
      const text = topicText(line);
      return patterns.some((pattern) => pattern.test(text))
        ? [{ line: index + 1, quote: line }]
        : [];
    })
    .slice(0, 80);
}

// GitHub public repositories can use SHA-1 or SHA-256 object IDs.
export const isGitObjectId = (value) =>
  typeof value === "string" &&
  [40, 64].includes(value.length) &&
  !/[^a-f0-9]/.test(value);
// The caller resolves and confirms public repository identities first. Each
// source must identify the expected field, repo and its own observed SHA;
// old valid pins remain stale evidence, not evidence of a new release.
export function evidencePaths(entry, revision = entry.revision) {
  const { repository, repositoryVisibility, manifestPath } = entry;
  assert.ok(
    repositoryVisibility === "public",
    "Grounded collection requires a confirmed public repository",
  );
  assert.ok(
    typeof repository === "string" &&
      /^[\w.-]+\/[\w.-]+$/.test(repository) &&
      repository.split("/").every((part) => part !== "." && part !== "..") &&
      isGitObjectId(revision) &&
      typeof manifestPath === "string" &&
      /\.toc$/i.test(manifestPath) &&
      manifestPath
        .split("/")
        .every((part) => part && part !== "." && part !== ".."),
    "Expected pinned GitHub repository and manifest identity",
  );
  const namedBase = `/repos/${repository}`;
  const stableBase = `/repositories/${entry.addonId?.slice(7)}`;
  const stableIdentity =
    /^github:[1-9]\d*$/.test(entry.addonId) &&
    Number.isSafeInteger(Number(entry.addonId.slice(7)));
  assert.ok(
    entry.stableRepositoryPaths === undefined ||
      (entry.stableRepositoryPaths === true &&
        stableIdentity &&
        entry.repositorySource?.url === `https://api.github.com${stableBase}`),
    "Expected stable public repository API paths",
  );
  const base = entry.stableRepositoryPaths ? stableBase : namedBase;
  assert.ok(
    (entry.repositorySource?.url === `https://api.github.com${namedBase}` ||
      (stableIdentity &&
        entry.repositorySource?.url ===
          `https://api.github.com${stableBase}`)) &&
      Number.isFinite(Date.parse(entry.repositorySource.observedAt)),
    "Expected public repository metadata source",
  );
  return {
    manifest: `${base}/contents/${manifestPath.split("/").map(encodeURIComponent).join("/")}?ref=${revision}`,
    documentation: `${base}/readme?ref=${revision}`,
    checks: `${base}/commits/${revision}/check-runs?per_page=100`,
  };
}

function sourceStatus(evidence, entry, field) {
  if (evidence == null) return "unknown";
  assert.ok(
    isGitObjectId(evidence.revision) &&
      evidence.source?.url ===
        `https://api.github.com${evidencePaths(entry, evidence.revision)[field]}` &&
      Number.isFinite(Date.parse(evidence.source.observedAt)),
    "Expected revision-pinned GitHub evidence source for this repository and field",
  );
  assert.ok(Object.hasOwn(evidence, "value"), "Missing evidence value");
  assert.ok(
    [undefined, "conflicting"].includes(evidence.status),
    "Invalid evidence status",
  );
  if (evidence.revision !== entry.revision) return "stale";
  return evidence.status ?? (evidence.value === null ? "unknown" : "current");
}

function signal(evidence, entry, field, evaluate) {
  const status = sourceStatus(evidence, entry, field);
  return {
    status: status === "current" ? evaluate(evidence.value) : status,
    source: evidence?.source ?? null,
    revision: evidence?.revision ?? null,
  };
}

function checkStatus(checks, totalCount) {
  const completed = checks.filter(({ status }) => status === "completed");
  const successes = completed.filter(
    ({ conclusion }) => conclusion === "success",
  );
  const failures = completed.filter(({ conclusion }) =>
    ["failure", "timed_out", "action_required", "startup_failure"].includes(
      conclusion,
    ),
  );
  if (
    successes.some(({ name }) =>
      failures.some((failure) => failure.name === name),
    )
  )
    return "conflicting";
  if (successes.length && failures.length) return "mixed";
  if (failures.length) return "failed";
  if (
    checks.length !== totalCount ||
    checks.some(
      ({ status, conclusion }) =>
        status !== "completed" ||
        conclusion === null ||
        ["cancelled", "stale"].includes(conclusion),
    )
  )
    return "incomplete";
  return successes.length ? "passed" : "unknown";
}

export function validateGroundedZipAssets(addonId, release) {
  const { assetNames, zipAssets } = release;
  const { source, value } = zipAssets ?? {};
  const observed = Date.parse(source?.observedAt);
  assert.ok(
    source?.url ===
      `https://api.github.com/repositories/${addonId.slice(7)}/releases/latest` &&
      typeof source.observedAt === "string" &&
      observed >= Date.parse(release.publishedAt) &&
      observed >= Date.parse(release.source?.observedAt) &&
      Array.isArray(assetNames) &&
      assetNames.length > 0 &&
      Array.isArray(value) &&
      value.length === assetNames.length &&
      value.every(
        (zip, i) =>
          Number.isSafeInteger(zip?.id) &&
          zip.id > 0 &&
          typeof zip.name === "string" &&
          /\.zip$/i.test(zip.name) &&
          zip.name === assetNames[i] &&
          (!i || zip.name > assetNames[i - 1]),
      ) &&
      new Set(value.map((z) => z.id)).size === value.length,
    "Invalid grounded ZIP identities",
  );
}

export function validateGroundedEntry(entry) {
  assert.ok(
    isGitObjectId(entry.revision) &&
      typeof entry.addonId === "string" &&
      /^github:\d+$/.test(entry.addonId) &&
      typeof entry.name === "string" &&
      Array.isArray(entry.categories) &&
      entry.categories.every((category) => typeof category === "string"),
    "Invalid grounded assessment entry",
  );
  evidencePaths(entry);
  // Historical name-only pins predate ZIP identity collection.
  if (entry.release?.zipAssets !== undefined)
    validateGroundedZipAssets(entry.addonId, entry.release);
  if (entry.manifestTree !== undefined) {
    const tree = entry.manifestTree;
    assert.ok(
      tree?.revision === entry.revision &&
        isGitObjectId(tree.sha) &&
        tree.sha.length === entry.revision.length &&
        tree.source?.url ===
          `https://api.github.com/repositories/${entry.addonId.slice(7)}/git/trees/${tree.sha}?recursive=1` &&
        Number.isFinite(Date.parse(tree.source.observedAt)),
      "Invalid pinned manifest tree source",
    );
  }
  for (const field of ["manifest", "documentation", "checks"])
    sourceStatus(entry[field], entry, field);
  const manifest = entry.manifest?.value;
  const docs = entry.documentation?.value;
  assert.ok(
    [undefined, ...methods].includes(entry.documentation?.methodVersion),
    "Unknown README extraction method",
  );
  const checks = entry.checks?.value;
  const strings = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  if (manifest != null)
    assert.ok(
      (manifest.interfaces === null ||
        (Array.isArray(manifest.interfaces) &&
          manifest.interfaces.every(Number.isSafeInteger))) &&
        strings(manifest.requiredDependencies) &&
        strings(manifest.optionalDependencies),
      "Invalid manifest facts",
    );
  if (docs != null)
    assert.ok(
      Array.isArray(docs) &&
        docs.every(
          ({ line, quote }) =>
            Number.isSafeInteger(line) &&
            line > 0 &&
            typeof quote === "string" &&
            quote.length <= 320,
        ),
      "Invalid documentation excerpts",
    );
  if (checks != null)
    assert.ok(
      Number.isSafeInteger(checks.totalCount) &&
        Array.isArray(checks.runs) &&
        checks.totalCount >= checks.runs.length &&
        checks.runs.every(
          (run) =>
            typeof run.name === "string" &&
            typeof run.status === "string" &&
            (run.conclusion === null || typeof run.conclusion === "string") &&
            isGitObjectId(run.headSha) &&
            run.headSha.length === entry.checks.revision.length,
        ),
      "Invalid check run observations",
    );
}

// Only a current manifest reaches this point. Keep contradictory headers
// out of both lists, even when they use different casing for the same name.
function releaseRequirements(entry) {
  const { value, source } = entry.manifest;
  const byName = (names) =>
    new Map(names.map((name) => [name.toLowerCase(), name]));
  const required = byName(value.requiredDependencies);
  const optional = byName(value.optionalDependencies);
  const conflicting = [];
  for (const [key, name] of required) {
    if (optional.delete(key)) {
      required.delete(key);
      conflicting.push(name);
    }
  }
  const path = entry.manifestPath.split("/").map(encodeURIComponent).join("/");
  return {
    required: [...required.values()],
    optional: [...optional.values()],
    conflicting,
    source,
    manifestUrl: `https://github.com/${entry.repository}/blob/${entry.revision}/${path}`,
  };
}

// In prose, every item in the subject must name a setting. The short
// merchant and loot names allow coordinated lists without changing which
// complete lines qualify as task evidence.
function namesSettings(subject, category) {
  const topics = Object.values(taskProfiles[category].criteria);
  return subject
    .split(/, (?:and )?| and /i)
    .every(
      (name) =>
        topics.some(([, pattern]) => name.match(pattern)?.[0] === name) ||
        (category === "utility" &&
          /^(?:repairs?|sell(?:ing)? junk|junk sales?|fast(?:er)? auto[- ]?loot)$/i.test(
            name,
          )),
    );
}

// Quote a complete setting declaration, never infer a state from a capability.
// With more than one possible declaration we require distinct named table rows.
// A bounded sample cannot resolve competing descriptions of the same setting.
function reportedDefaults({ value, source }, categories) {
  if (
    value.length >= 80 ||
    new Set(value.map(({ line }) => line)).size !== value.length
  )
    return [];
  const marker =
    /\b(?:defaults?|opt[- ]?in|initially|enable[ds]?|disable[ds]?|activation|activate|manual(?:ly)?|(?:turn|switch)(?:ed)? (?:it )?(?:on|off)|(?:is|are|starts?) (?:on|off)|(?:on|off)(?=[.,;!]| (?:for|out of|on first|when)))\b/gi;
  const marked = value.filter(({ quote }) => quote.match(marker));
  const uncertain =
    /[?<>[\]`…\r\n]|\.\.|https?:|\b(?:no|not|never|without|cannot|\w+n['’]t|might|may|would|could|should|will|if|unless|unlike|except|plan(?:ned|s)?|proposed|proposal|todo|future|coming|later|someday|hope|wish|intend|want|consider|removed|deprecated|retail|classic|optional|roadmap|while|but|available|possibly|maybe|soon|probably)\b/i;
  const setting =
    /^(?:- )?([a-z][\w ,-]*) (?:starts? (?:on|off)(?:; (?:everything|all|the rest) [\w ]+ starts? (?:on|off))?|(?:is|are) (?:on|off|enabled|disabled) by default|(?:(?:is|are)|requires?(?: explicit)?) opt[- ]in)\.$/i;
  const rows = new Set();
  const excerpts = [];
  for (const { line, quote } of marked) {
    const text = quote.replaceAll("**", "");
    const row =
      /^\|\s*([a-z][\w -]*?)\s*\|[^|]+(?:\. (?:on|off) by default\.|\((?:on|off) by default\))\s*\|$/i.exec(
        text,
      );
    if (marked.length > 1) {
      const name = row?.[1].toLowerCase().replace(/[ _-]+/g, "");
      if (!name || rows.has(name)) return [];
      rows.add(name);
    }
    if (quote.length >= 320 || uncertain.test(text)) continue;
    // A named row can end in "Off by default." or a short inline
    // parenthetical attached to the description. Ignore incidental mentions.
    let subject;
    if (row) {
      if (text.match(marker)?.length !== 1) continue;
      // For an inline visual setting, match the named target of an
      // overlay (e.g. an outline on keybind numbers).
      subject =
        /\| ([\w -]+) \((?:on|off) by default\) \|$/i
          .exec(text)?.[1]
          .replace(/^[\w -]+ (?:on|behind|above|below|under|over) /i, "") ??
        row[1];
    } else {
      subject = setting.exec(text)?.[1];
      if (!subject || subject.match(marker)) continue;
    }
    const matches = [...new Set(categories)].filter(
      (category) =>
        extractDocumentation(quote, [category]).length &&
        namesSettings(subject, category),
    );
    if (matches.length === 1)
      excerpts.push({ line, quote, source, category: matches[0] });
  }
  return excerpts;
}

function assessEntry(entry, clientInterface) {
  const {
    addonId,
    name,
    revision,
    categories,
    manifest,
    documentation,
    checks,
  } = entry;
  const compatibility = signal(manifest, entry, "manifest", (value) =>
    value.interfaces === null
      ? "unknown"
      : value.interfaces.includes(clientInterface)
        ? "declared"
        : "not-declared",
  );
  const verification = signal(checks, entry, "checks", (value) =>
    checkStatus(
      value.runs.filter(({ headSha }) => headSha === revision),
      value.totalCount,
    ),
  );
  const docsStatus = sourceStatus(documentation, entry, "documentation");
  // A bounded set of v1 quotes cannot establish what a v2 search would find.
  // Keep its original interpretation until we retrieve the pinned README.
  const method = documentation?.methodVersion ?? legacyMethod;
  const legacy = method === legacyMethod;
  const profiles = legacy ? legacyProfiles : taskProfiles;
  const defaults =
    docsStatus === "current" && !legacy
      ? reportedDefaults(documentation, categories)
      : [];
  const tasks = [...new Set(categories)].flatMap((category) => {
    if (!Object.hasOwn(profiles, category)) return [];
    const profile = profiles[category];
    const criteria = Object.entries(profile.criteria).map(
      ([id, [label, pattern]]) => {
        const match =
          docsStatus === "current"
            ? documentation.value.find(({ quote }) => {
                const text = legacy ? quote : topicText(quote, method);
                return (
                  pattern.test(text) ||
                  (method === methodVersion &&
                    category === "inventory" &&
                    id === "search" &&
                    coordinatedBagSearch.test(text))
                );
              })
            : null;
        return {
          id,
          label,
          status: match
            ? "mentioned"
            : docsStatus === "current"
              ? "unknown"
              : docsStatus,
          rationale: match
            ? "Topic appears in the revision README; behavior not verified."
            : "No current, unambiguous documentation signal.",
          evidence: match ? { ...match, source: documentation.source } : null,
        };
      },
    );
    const mentioned = criteria
      .filter(({ status }) => status === "mentioned")
      .map(({ label }) => label);
    const unknown = criteria
      .filter(({ status }) => status !== "mentioned")
      .map(({ label }) => label);
    return [
      {
        category,
        task: profile.task,
        criteria,
        summary: mentioned.length
          ? `Revision documentation mentions: ${mentioned.join(", ")}.`
          : "No current task-specific documentation signal.",
        unknownTopics: unknown,
        reportedDefaults: defaults.filter(
          (excerpt) => excerpt.category === category,
        ),
      },
    ];
  });
  const exceptions = [
    ...([compatibility.status, verification.status, docsStatus].includes(
      "stale",
    )
      ? ["stale evidence"]
      : []),
    ...([compatibility.status, verification.status, docsStatus].includes(
      "conflicting",
    )
      ? ["conflicting evidence"]
      : []),
    ...(["failed", "mixed", "incomplete"].includes(verification.status)
      ? ["non-passing check runs"]
      : []),
  ];
  return {
    addonId,
    name,
    revision,
    tier: tasks.some(({ criteria }) =>
      criteria.some(({ status }) => status === "mentioned"),
    )
      ? "assessed"
      : "discovered",
    eligibility:
      compatibility.status === "declared" ? "provisional" : "unknown",
    compatibility,
    engineering: {
      // Provider-reported check outcomes are not independent runtime tests or a
      // release-verification score; even a release packaging job can pass.
      verification: {
        ...verification,
        scope:
          "Provider-reported check sample; not proof of a complete CI suite or in-game behavior.",
        observedRuns:
          sourceStatus(checks, entry, "checks") === "current"
            ? checks.value.runs.filter(({ headSha }) => headSha === revision)
            : [],
        totalCount:
          sourceStatus(checks, entry, "checks") === "current"
            ? checks.value.totalCount
            : null,
      },
      documentation: {
        status: docsStatus,
        source: documentation?.source ?? null,
      },
    },
    requirements:
      sourceStatus(manifest, entry, "manifest") === "current"
        ? releaseRequirements(entry)
        : null,
    tasks,
    score: null,
    assessmentScope:
      "Pinned manifest, bounded README mentions and provider check runs; no runtime or quality judgment.",
    exceptions,
  };
}

// Stable identifiers include method and all evidence values/source identities,
// but not re-observation timestamps. Unchanged evidence retains assessment dates.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => key !== "observedAt")
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}

const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

// The latest attempt per stable ID is separate from the revision-pinned
// evidence. Older snapshots without an attempt log remain replayable.
export function validateAssessmentAttempts(input, batch = []) {
  const attempts =
    input.assessmentAttempts === undefined ? [] : input.assessmentAttempts;
  assert.ok(Array.isArray(attempts), "Invalid assessment attempts");
  const pins = new Map(input.entries.map((entry) => [entry.addonId, entry]));
  const checked = new Set(batch.map(({ addonId }) => addonId));
  const seen = new Set();
  for (const attempt of attempts) {
    const { addonId, attemptedAt, status, reason, source } = attempt;
    assert.ok(
      typeof addonId === "string" &&
        /^github:[1-9]\d*$/.test(addonId) &&
        Number.isSafeInteger(Number(addonId.slice(7))) &&
        !seen.has(addonId) &&
        typeof attemptedAt === "string" &&
        Number.isFinite(Date.parse(attemptedAt)) &&
        ["collected", "unchanged", "unavailable"].includes(status) &&
        (status === "unavailable"
          ? typeof reason === "string" &&
            !!reason.trim() &&
            reason.length <= 300
          : reason === null && pins.has(addonId)),
      "Invalid assessment attempt record",
    );
    seen.add(addonId);
    const base = `https://api.github.com/repositories/${addonId.slice(7)}`;
    const pathPattern =
      status === "unavailable"
        ? /^(?:|\/releases\/latest|\/commits\/[^/?#]+|\/git\/trees\/[a-f0-9]{40}(?:[a-f0-9]{24})?\?recursive=1|\/contents\/[^?#]+\?ref=[a-f0-9]{40}(?:[a-f0-9]{24})?)$/
        : /^\/commits\/[^/?#]+$/;
    assert.ok(
      typeof source?.url === "string" &&
        source.url.startsWith(base) &&
        new URL(source.url).href === source.url &&
        pathPattern.test(source.url.slice(base.length)) &&
        typeof source.observedAt === "string" &&
        Number.isFinite(Date.parse(source.observedAt)) &&
        Date.parse(source.observedAt) <= Date.parse(attemptedAt),
      "Invalid assessment attempt source",
    );
    // A manual refresh can advance the pin while retaining an older attempt.
    // It drops the dedicated collector's tree proof, so only use that pin
    // for a fresh check in this batch.
    const pin = pins.get(addonId);
    const hasZipIds = pin?.release?.zipAssets !== undefined;
    if (hasZipIds)
      assert.ok(
        Date.parse(pin.release.zipAssets?.source?.observedAt) <=
          Date.parse(source.observedAt),
        "Grounded ZIP observation postdates the assessment check",
      );
    if (
      status !== "unavailable" &&
      (checked.has(addonId) || pin.manifestTree || hasZipIds)
    ) {
      const tag = pin.release?.tag;
      assert.ok(
        typeof tag === "string" &&
          tag &&
          source.url === `${base}/commits/${encodeURIComponent(tag)}`,
        "Assessment attempt source does not match the checked release",
      );
    }
  }
  return attempts;
}

export function assessGroundedEvidence(input, previous = null, batch) {
  assert.ok(
    input?.schemaVersion === 1 &&
      input.clientInterface === 16001 &&
      Array.isArray(input.entries),
    "Expected grounded Forever evidence schema v1",
  );
  validateAssessmentAttempts(input, batch);
  const seen = new Set();
  const prior = new Map(
    methods.includes(previous?.methodVersion) &&
      Array.isArray(previous.assessments)
      ? previous.assessments.map((record) => [record.addonId, record])
      : [],
  );
  let reused = 0;
  const assessments = input.entries.map((entry) => {
    assert.ok(!seen.has(entry.addonId), "Duplicate grounded add-on identity");
    seen.add(entry.addonId);
    // Validate sources even when their unchanged values permit assessment reuse.
    validateGroundedEntry(entry);
    const inputKey = hash(
      canonical({
        // Recompute older release guidance from saved inputs.
        guidanceVersion: 2,
        methodVersion: entry.documentation?.methodVersion ?? legacyMethod,
        clientInterface: input.clientInterface,
        entry,
      }),
    );
    const cached = prior.get(entry.addonId);
    if (cached?.inputKey === inputKey) {
      const { resultKey, ...result } = cached;
      if (resultKey === hash(result)) {
        reused++;
        return cached;
      }
    }
    const dates = [entry.manifest, entry.documentation, entry.checks]
      .flatMap((evidence) => (evidence ? [evidence.source.observedAt] : []))
      .sort((a, b) => Date.parse(a) - Date.parse(b));
    const result = {
      ...assessEntry(entry, input.clientInterface),
      inputKey,
      assessedAt: dates.at(-1) ?? null,
    };
    return { ...result, resultKey: hash(result) };
  });
  return {
    schemaVersion: 1,
    methodVersion:
      methods.find((method) =>
        input.entries.some(
          (entry) => entry.documentation?.methodVersion === method,
        ),
      ) ?? legacyMethod,
    assessments,
    reused,
    assessed: assessments.length - reused,
  };
}

if (import.meta.main) {
  const [inputPath, previousPath] = process.argv.slice(2);
  assert.ok(
    inputPath,
    "Usage: node scripts/grounded-assessment.mjs <evidence.json> [previous-assessment.json]",
  );
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  console.log(
    JSON.stringify(
      assessGroundedEvidence(
        await read(inputPath),
        previousPath ? await read(previousPath) : null,
      ),
      null,
      2,
    ),
  );
}
