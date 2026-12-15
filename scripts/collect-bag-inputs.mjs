// Offline only. Keep the public excerpts and re-collect both trial supplements.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { evaluateBags } from "./bag-assessment.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

// Quote explicit publisher instructions only. Do not infer activation from a
// capability, or apply a qualifier to a different sentence or list item.
function documentedOptIn(pin, file, source, lines) {
  const expected = `https://api.github.com/repositories/${pin.addonId.slice(7)}/readme?ref=${pin.revision}`;
  const prefix = `https://github.com/${pin.repository}/blob/${pin.revision}/`;
  if (
    source?.url !== expected ||
    typeof source.observedAt !== "string" ||
    !Number.isFinite(Date.parse(source.observedAt)) ||
    (pin.release.publishedAt !== undefined &&
      !(
        Date.parse(source.observedAt) >= Date.parse(pin.release.publishedAt)
      )) ||
    !/^(?:[\w-]+\/)*readme(?:\.md|\.markdown)?$/i.test(
      file.html_url.slice(prefix.length),
    )
  )
    return;

  // Only a single unambiguous passage across the entire document. Refuse
  // uncertain context even when the same action appears as code or a link.
  const mentions =
    /(?:repair|sell(?:s|ing)?[\s_-]*(?:(?:your|vendor)\s+)?junk|junk[\s_-]*sell|vend(?:or)?[\s_-]*gre[ay]s?)/i;
  const normalized = lines.map((line) =>
    line
      .replace(/[*_`~[\]]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const start = normalized.findIndex((line) => mentions.test(line));
  if (start < 0) return;
  if (
    start &&
    lines[start - 1].trim() &&
    !(
      /^[-*+] /.test(lines[start]) &&
      (/^([-*+] |#)/.test(lines[start - 1]) ||
        (/^ {2}[a-z]/i.test(lines[start - 1]) &&
          /^[-*+] /.test(lines[start - 2] ?? "")))
    )
  )
    return;
  let end = start;
  const bullet = /^[-*+] /.test(lines[start]);
  if (bullet && /^ {2}[a-z]/i.test(lines[end + 1] ?? "")) end++;
  if (
    mentions.test(normalized.slice(0, start).join(" ")) ||
    mentions.test(normalized.slice(end + 1).join(" ")) ||
    (lines[end + 1]?.trim() && !/^(?:[-*+] |#)/.test(lines[end + 1]))
  )
    return;
  const surrounding = [
    ...normalized.slice(0, start),
    ...normalized.slice(end + 1),
  ].join(" ");
  if (
    /\b(?:defaults?|exceptions?|except|initially|false|incorrect|untrue|inaccurate|outdated|(?:starts?|turned|switched) on|(?:it|this|that) is enabled|new (?:installs?|profiles?))\b/i.test(
      surrounding,
    )
  )
    return;
  const quote = lines.slice(start, end + 1).join("\n");
  const text = lines.join("\n");
  if (
    quote.length > 320 ||
    /^(?:\s|>)|[<>?[\]`~|]|https?:|\b(?:not|never|except|only|unless|no longer|instead|used to|previously|could|would|may|might|planned|will|todo|unsupported|broken|obsolete|removed|starts? on|enabled by default|on by default)\b/i.test(
      quote,
    ) ||
    /<!--|\b(?:no longer|roadmap|planned features|deprecated|hypothetical|now enabled|now on by default|default changed)\b/im.test(
      text,
    ) ||
    lines
      .slice(0, start)
      .some(
        (line, i) =>
          /^\s*(?:~~~|```|=+$|-+$)/.test(line) ||
          /:$/.test(normalized[i]) ||
          (/^\s*#/.test(line) &&
            !(
              i === 0 && line.toLowerCase() === "# " + pin.name?.toLowerCase()
            ) &&
            !/^## (?:key )?(?:features|overview|settings|options|highlights|usage|vendors?|merchants?)$/i.test(
              line,
            )),
      )
  )
    return;
  const prose = quote
    .replace(/^[-*+] /, "")
    .replace(/\*\*/g, "")
    .replace(/\n {2}/g, " ");
  const direct =
    /^(auto[ -]?repair|auto[ -]?sell junk|junk selling|selling junk|repairs?) (?:is (?:off|disabled) by default|must be (?:enabled|turned on)(?: in settings)?|starts off)[.!]?$/i;
  const capability =
    /^(?:it|the add-?on) can (repair (?:your )?gear|sell (?:your )?junk)(?: too)?, but (?:that['’]s|it is|it['’]s) (?:off|disabled) (?:by default|until you turn it on)[.!]?$/i;
  // Bind a singular qualifier to its own sentence. For a plural qualifier
  // keep the complete list, reporting only its explicitly named first item.
  const sentences = prose.split(/\. /);
  const list =
    /^(?:(?:features|helpers|options|tools|settings): )?(?:marking and )?(selling junk|junk selling|auto[ -]?sell junk|auto[ -]?repair|repairing gear), [^,.!?]+, (?:and )?[^,.!?]+, all off (?:by default|until you turn them on)[.!]?$/i;
  let subject = direct.exec(prose)?.[1];
  if (
    !subject &&
    sentences.length <= 2 &&
    (sentences.length === 1 ||
      /^(?:at (?:a )?(?:vendor|merchant)s?,? )?(?:(?:it|the add-?on) )?(?:sells (?:your )?junk|repairs (?:your )?gear)\b/i.test(
        sentences[0],
      ))
  ) {
    subject = capability.exec(sentences.at(-1))?.[1];
    if (
      subject &&
      sentences.length === 2 &&
      (/repair/i.test(subject) ? /repair/i : /junk/i).test(sentences[0])
    )
      return;
  }
  if (
    !subject &&
    bullet &&
    !/\b(?:on|enabled|except|but|active|always|noted|typically|usually|normally|if|when)\b/i.test(
      prose.split(/, all off/i)[0],
    )
  )
    subject = list.exec(prose)?.[1];
  if (!subject) return;
  const topic = /repair/i.test(subject) ? "repair" : "junk-sale";
  return {
    method: "merchant-opt-in-v1",
    tier: "documented",
    topic,
    addonId: pin.addonId,
    repository: pin.repository,
    revision: pin.revision,
    tag: pin.release.tag,
    source,
    blob: file.sha,
    url:
      file.html_url +
      "#L" +
      (start + 1) +
      (end === start ? "" : "-L" + (end + 1)),
    quote,
  };
}

function supplementReadme(pin, { value: file, source }) {
  if (file === null) return;
  const docs = pin.documentation;
  assert.ok(
    file.type === "file" &&
      file.html_url?.startsWith(
        `https://github.com/${pin.repository}/blob/${pin.revision}/`,
      ) &&
      /^[a-f0-9]{40}$/.test(file.sha) &&
      (docs.blob === undefined || file.sha === docs.blob) &&
      file.encoding === "base64" &&
      typeof file.content === "string",
    "Expected README at the pinned commit",
  );
  // Match Git's blob ID before combining old excerpts and new text.
  const bytes = Buffer.from(file.content, "base64");
  assert.equal(
    createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex"),
    file.sha,
    "README blob does not match contents",
  );
  const text = bytes.toString("utf8");
  if (text.length > 128 * 1024) return;
  const lines = text.split(/\r?\n/);
  const seen = new Set();
  for (const { line, quote } of docs.value) {
    assert.equal(
      lines[line - 1]?.trim(),
      quote,
      "README disagrees with pinned excerpts",
    );
    seen.add(line);
  }
  // Include negative language for the v1 veto. Do not cherry-pick the
  // first matches if a larger set could conceal contradictory evidence.
  const extra = [];
  let fenced = false;
  for (const [i, line] of lines.entries()) {
    const quote = line.trim();
    if (/^(?:```|~~~)/.test(quote)) {
      fenced = !fenced;
      continue;
    }
    if (
      fenced ||
      seen.has(i + 1) ||
      /^[#<]/.test(quote) ||
      /^(?:>\s*)*(?:[-+*]|\d+[.)])?\s*\[\s*(?:x\s*)?\]/i.test(quote)
    )
      continue;
    if (
      !/\b(?:search box|search filters|item search|keystroke search|searchable|vendor sell|junk|repairs?)\b/i.test(
        quote.replace(/[*_]/g, ""),
      )
    )
      continue;
    // A link label can look like a claim, and dropping an entire linked
    // line can hide a contradiction. Withhold the supplement in either case.
    if (
      quote.length > 320 ||
      extra.length === 24 ||
      /\[|\]|https?:/i.test(quote)
    )
      return;
    extra.push({ line: i + 1, quote });
  }
  docs.additionalLines = extra;
  docs.additionalSource = { ...source, blob: file.sha };
  return documentedOptIn(pin, file, source, lines);
}

async function supplementJob(pin, run, base, get, jobs) {
  const prefix = `https://github.com/${pin.repository}/actions/runs/`;
  if (
    run.conclusion !== "success" ||
    typeof run.url !== "string" ||
    !run.url.startsWith(prefix)
  )
    return;
  const match = /^(\d+)\/job\/(\d+)$/.exec(run.url.slice(prefix.length));
  if (!match) return;
  const { value: job, source } = await get(
    `${base}/actions/jobs/${match[2]}`,
    true,
  );
  if (job === null) return;
  assert.ok(
    String(job.id) === match[2] &&
      String(job.run_id) === match[1] &&
      job.head_sha === pin.revision &&
      job.html_url === run.url &&
      job.status === "completed" &&
      job.conclusion === "success" &&
      Array.isArray(job.steps),
    "Expected successful Actions job at the pinned commit",
  );
  const successfulSteps = job.steps
    .filter((s) => s.status === "completed" && s.conclusion === "success")
    .map((s) => s.name);
  if (
    successfulSteps.length > 64 ||
    !successfulSteps.every(
      (name) => typeof name === "string" && name.length <= 160,
    )
  )
    return;
  jobs[run.url] = { ...source, headSha: job.head_sha, successfulSteps };
}

export async function collectBagInputs(input, request) {
  const snapshot = globalThis.structuredClone(input);
  snapshot.jobs = {};
  const documentedOptIns = [];
  for (const pin of snapshot.entries) {
    delete pin.documentation?.additionalLines;
    delete pin.documentation?.additionalSource;
  }
  const eligible = new Set(evaluateBags(snapshot).map((t) => t.addonId));
  const { assessments } = assessGroundedEvidence(snapshot);
  let requests = 0;
  const get = async (...args) => {
    assert.ok(requests < 100, "Exceeded 100-request trial budget");
    requests++;
    return request(...args);
  };
  for (const [i, pin] of snapshot.entries.entries()) {
    if (!eligible.has(pin.addonId)) continue;
    const { documentation, verification } = assessments[i].engineering;
    if (documentation.status !== "current" && verification.status !== "passed")
      continue;
    const base = `/repositories/${pin.addonId.slice(7)}`;
    const { value: repo } = await get(base);
    assert.ok(
      repo.private === false &&
        repo.visibility === "public" &&
        `github:${repo.id}` === pin.addonId &&
        repo.full_name === pin.repository,
      "Expected same public repository",
    );
    if (documentation.status === "current") {
      const quote = supplementReadme(
        pin,
        await get(`${base}/readme?ref=${pin.revision}`, true),
      );
      if (quote) documentedOptIns.push(quote);
    }
    if (verification.status === "passed")
      for (const run of verification.observedRuns)
        await supplementJob(pin, run, base, get, snapshot.jobs);
  }
  return { snapshot, requests, documentedOptIns };
}

if (import.meta.main) {
  const [input, output] = process.argv.slice(2);
  assert.ok(
    input && output,
    "Usage: node scripts/collect-bag-inputs.mjs <grounded.json> <new-trial.json>",
  );
  const started = Date.now();
  const { snapshot, requests } = await collectBagInputs(
    JSON.parse(await readFile(input, "utf8")),
    githubRequests({
      fetcher: fetch,
      clock: () => new Date(),
      token: process.env.GITHUB_TOKEN,
    }),
  );
  await writeFile(output, JSON.stringify(snapshot, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ requests, durationMs: Date.now() - started }));
}
