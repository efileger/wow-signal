// Offline declarations and call syntax only. Never infer initialization,
// overrides, registration or activation of a setting.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import lua from "luaparse";
import { luaBindings, luaName } from "./merchant-defaults.mjs";
import { githubRequests } from "./collect-evidence.mjs";
import { inspectManifest } from "./collect-merchant-defaults.mjs";
import { assessGroundedEvidence } from "./grounded-assessment.mjs";

const literal = (n) =>
  n?.type === "StringLiteral" && /^["'][a-zA-Z_][a-zA-Z_0-9]*["']$/.test(n.raw)
    ? n.raw.slice(1, -1)
    : null;
const key = (f) => (f.type === "TableKeyString" ? f.key.name : literal(f.key));
const property = (n) =>
  n?.type === "Identifier" ? n.name : n?.identifier?.name;
const fields = (t) => t?.fields ?? [];

// An expression key can overwrite a named literal, even in the same table.
function ambiguousTable(table) {
  const seen = new Set();
  for (const f of fields(table)) {
    if (f.type === "TableValue") continue;
    const k = key(f);
    if (!k || seen.has(k)) return true;
    seen.add(k);
  }
  return false;
}

// Inspect only simple positive guard terms. Reject literal conditions,
// repeated tests and unsupported arithmetic without trying to solve them.
function terms(n, depth = 0) {
  if (depth > 8) return [null];
  if (n.type === "Identifier" || n.type === "MemberExpression")
    return [luaName(n)];
  if (
    n.type === "CallExpression" &&
    n.arguments.every((a) => a.type === "Identifier")
  )
    return [luaName(n.base)];
  if (n.operator === "~=" && n.right.value === false)
    return terms(n.left, depth + 1);
  if (
    n.operator === ">=" &&
    n.right.type === "Identifier" &&
    n.left.type === "CallExpression" &&
    luaName(n.left.base) === "GetMoney"
  )
    return terms(n.left, depth + 1);
  if (n.type === "LogicalExpression")
    return [...terms(n.left, depth + 1), ...terms(n.right, depth + 1)];
  return [null];
}

// Report syntax inside one function, never an event path or an activation.
// A method must be defined directly on the same unambiguous local table.
function alternatives(body, all) {
  if (
    !all.some(
      (n) =>
        n.type === "CallExpression" &&
        /^(?:RegisterEvent|On)$/.test(n.base.identifier?.name) &&
        literal(n.arguments[0]) === "MERCHANT_SHOW",
    )
  )
    return [];
  const writes = luaBindings(all);
  const indexed = new Set();
  const calls = new Map();
  for (const n of all) {
    for (const v of n.variables ?? [])
      if (v.type === "IndexExpression") indexed.add(v.base.name);
    if (n.type === "CallExpression") {
      const name = luaName(n.base);
      calls.set(name, (calls.get(name) ?? 0) + 1);
    }
  }
  function site(arm, branch) {
    const call = arm.body[0]?.expression;
    if (call?.type !== "CallExpression") return;
    const { base, arguments: args } = call;
    if (args.length && (args.length !== 1 || args[0].value !== true)) return;
    const callee = luaName(base);
    if (calls.get(callee) !== 2) return;
    if (callee === "RepairAllItems") {
      if (writes.has(callee)) return;
    } else {
      const receiver = base.base?.name;
      const [init] = writes.get(receiver) ?? [];
      const [definition] = writes.get(callee) ?? [];
      if (
        !receiver ||
        !base.base.isLocal ||
        callee !== receiver + ":Sell" ||
        indexed.has(receiver) ||
        writes.get(receiver)?.length !== 1 ||
        !body.includes(init) ||
        init.type !== "LocalStatement" ||
        init.variables.length !== 1 ||
        init.init[0]?.type !== "TableConstructorExpression" ||
        writes.get(callee)?.length !== 1 ||
        !body.includes(definition) ||
        definition.type !== "FunctionDeclaration" ||
        !definition.identifier.base?.isLocal ||
        writes.has(receiver + ".Sell")
      )
        return;
    }
    return {
      callee,
      arm: {
        branch,
        line: arm.loc.start.line,
        call: call.loc.start.line,
        argument: args.length ? "true" : "none",
      },
    };
  }
  const out = [];
  for (const fn of all) {
    if (fn.type !== "FunctionDeclaration") continue;
    for (const stmt of fn.body) {
      if (stmt.type !== "IfStatement") continue;
      const [first, second, tail] = stmt.clauses;
      if (!second?.condition || tail?.condition) continue;
      const a = site(first, "if");
      const b = site(second, "elseif");
      if (!a || a.callee !== b?.callee || a.arm.argument === b.arm.argument)
        continue;
      const left = terms(first.condition);
      const right = terms(second.condition);
      // A shared table-existence check can precede distinct fields.
      if (
        first.condition.operator === "and" &&
        left[1]?.startsWith(left[0] + ".")
      )
        left.shift();
      if (
        ![...left, ...right].every(Boolean) ||
        left.some((t) => right.includes(t))
      )
        continue;
      out.push({ callee: a.callee, arms: [a.arm, b.arm] });
    }
  }
  return out;
}

export function inspectSettings(text) {
  return inspectMerchantFile(text).declarations;
}

export function inspectMerchantFile(text) {
  const all = [];
  const { body } = lua.parse(text.replace(/^\uFEFF/, ""), {
    locations: true,
    scope: true,
    comments: false,
    onCreateNode: (node) => all.push(node),
  });
  return {
    declarations: declarations(body),
    branches: alternatives(body, all),
  };
}

function declarations(body) {
  const out = [];
  function record(name, form, field, ambiguous = false) {
    const action = /^(?:auto)?selljunk$/i.test(name)
      ? "junkSale"
      : /^(?:autorepair|repairgear|repair)$/i.test(name)
        ? "repair"
        : null;
    if (!action) return;
    const value =
      !ambiguous && field.value.type === "BooleanLiteral"
        ? field.value.value
        : null;
    out.push({
      action,
      key: name,
      form,
      field: key(field),
      value,
      line: field.loc.start.line,
    });
  }
  function row(table, form, uncertain = false) {
    const keys = fields(table).filter((f) => key(f) === "key");
    const defaults = fields(table).filter((f) => key(f) === "default");
    for (const k of keys)
      record(
        literal(k.value),
        form,
        defaults[0] ?? k,
        uncertain || ambiguousTable(table) || defaults.length !== 1,
      );
  }
  for (const n of body) {
    const expr = n.type === "CallStatement" ? n.expression : n.init?.[0];
    const target = property(n.variables?.[0]);
    if (/^(?:db_?)?defaults$/i.test(target)) {
      const ambiguous = ambiguousTable(expr);
      for (const f of fields(expr)) {
        record(key(f), "defaults", f, ambiguous);
        if (/^(?:profile|merchant|vendors?|lootVendors)$/i.test(key(f))) {
          const uncertain = ambiguous || ambiguousTable(f.value);
          for (const nested of fields(f.value))
            record(key(nested), key(f), nested, uncertain);
        }
      }
    } else if (/^settings$/i.test(target)) {
      // Explicit indices may overwrite a positional row in the same array.
      const uncertain = fields(expr).some((f) => f.type !== "TableValue");
      for (const f of fields(expr)) row(f.value, "settings", uncertain);
    }
    if (expr?.type !== "CallExpression") continue;
    const args = expr.arguments;
    const fn = property(expr.base);
    if (fn === "Feature" && args.length === 1) row(args[0], "feature");
    if (fn === "NewModule" && [2, 3].includes(args.length)) {
      const matches = fields(args.at(-1)).filter((f) =>
        /^(?:defaultEnabled|enabled)$/.test(key(f)),
      );
      if (matches.length)
        record(
          literal(args[0]),
          "module",
          matches[0],
          ambiguousTable(args.at(-1)) || matches.length !== 1,
        );
    }
  }
  return out;
}

export async function collectSettings(snapshot, request) {
  const { assessments } = assessGroundedEvidence(snapshot);
  const attempts = new Map(
    snapshot.assessmentAttempts?.map((a) => [a.addonId, a]),
  );
  const pins = snapshot.entries.filter((pin, i) => {
    const a = attempts.get(pin.addonId);
    return (
      pin.categories.some((c) => c === "utility" || c === "inventory") &&
      pin.release?.tag &&
      pin.release.assetNames.some((n) => /\.zip$/i.test(n)) &&
      assessments[i].compatibility.status === "declared" &&
      !(
        a?.status === "unavailable" &&
        Date.parse(a.attemptedAt) >= Date.parse(pin.release.source.observedAt)
      )
    );
  });
  assert.ok(
    pins.length <= 50 && snapshot.entries.length <= 500,
    "Oversize settings sample",
  );
  let requests = 0;
  const get = async (path, optional) => {
    requests++;
    const res = await request(path, optional);
    assert.ok(
      res.source.url === "https://api.github.com" + path &&
        Number.isFinite(Date.parse(res.source.observedAt)),
      "Unexpected source",
    );
    return res;
  };
  const rows = [];
  for (const pin of pins) {
    const sample = await inspectManifest(
      pin,
      get,
      inspectMerchantFile,
      /(?:^|\/)(?:junk|autoselljunk|autorepair|repair|vendors)\.lua$/i,
    );
    const files = sample?.files ?? [];
    const all = files.flatMap(({ path, blob, source, declarations }) =>
      declarations.map((d) => ({ ...d, path, blob, source })),
    );
    const pick = (action) => {
      const matches = all.filter((d) => d.action === action);
      return matches.length === 1 && matches[0].value !== null
        ? matches[0]
        : null;
    };
    rows.push({
      addonId: pin.addonId,
      repository: pin.repository,
      revision: pin.revision,
      tag: pin.release.tag,
      manifest: sample?.manifest ?? null,
      files: files.map((f) => ({ path: f.path, blob: f.blob })),
      junkSale: pick("junkSale"),
      repair: pick("repair"),
      branches: files.flatMap(({ path, blob, source, branches }) =>
        branches.map((b) => ({
          method: "merchant-branches-v1",
          tier: "source-structure",
          ...b,
          path,
          blob,
          source,
        })),
      ),
    });
  }
  return {
    method: "merchant-settings-v1",
    tier: "source-declaration",
    requests,
    rows,
  };
}

if (import.meta.main) {
  const [path, out] = process.argv.slice(2);
  assert.ok(path && out, "Expected a grounded snapshot and new report path");
  const start = Date.now();
  const report = await collectSettings(
    JSON.parse(await readFile(path, "utf8")),
    githubRequests({
      fetcher: fetch,
      clock: () => new Date(),
      token: process.env.GITHUB_TOKEN,
    }),
  );
  await writeFile(out, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log({ requests: report.requests, durationMs: Date.now() - start });
}
