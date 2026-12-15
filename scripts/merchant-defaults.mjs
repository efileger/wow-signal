// Static evidence only. Never load an add-on, evaluate a Lua expression or
// infer that a declared default is what a particular client actually did.
import lua from "luaparse";
import { evidencePaths } from "./grounded-assessment.mjs";

const keys = /^(?:autoSellJunk|sellJunk|autoRepair|repair)$/;
const line = (node) => node.loc.start.line;
const literal = (node) =>
  node?.type === "StringLiteral" ? node.raw.slice(1, -1) : null;
function name(node) {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "MemberExpression")
    return name(node.base) + node.indexer + node.identifier.name;
  if (node?.type === "IndexExpression" && literal(node.index))
    return name(node.base) + "." + literal(node.index);
  return "";
}

function* nodes(root, descendFunctions = true) {
  if (
    !root ||
    typeof root !== "object" ||
    (!descendFunctions && root.type === "FunctionDeclaration")
  )
    return;
  if (root.type) yield root;
  for (const child of Object.values(root))
    yield* nodes(child, descendFunctions);
}

function fieldKey(field) {
  return field.type === "TableKeyString" ? name(field.key) : literal(field.key);
}

// Limit startup to direct statements before a possible early exit. Allow
// only a client event's add-on-name check and the already-initialized guard.
function direct(body) {
  const statements = [];
  for (const n of body) {
    const cond = n.clauses?.[0]?.condition;
    if (
      [...nodes(n, false)].some((t) => t.type === "ReturnStatement") &&
      !(
        cond?.operator === "~=" &&
        name(cond.left) === "name" &&
        /addon/i.test(name(cond.right))
      ) &&
      name(cond) !== "self.db"
    )
      break;
    statements.push(n);
  }
  return statements;
}

function startup(body) {
  const statements = direct(body);
  for (const s of direct(body)) {
    if (
      s.type === "FunctionDeclaration" &&
      /:On(?:Enable|Initialize)$/.test(name(s.identifier))
    )
      statements.push(...direct(s.body));
    if (
      s.type === "AssignmentStatement" &&
      /\.(PLAYER_LOGIN|ADDON_LOADED)$/.test(name(s.variables[0])) &&
      s.init[0]?.type === "FunctionDeclaration"
    )
      statements.push(...direct(s.init[0].body));
  }
  return statements;
}

function aceProfile(target, body) {
  for (const f of body) {
    if (
      f.type !== "FunctionDeclaration" ||
      !/:Init(?:Config|DB|ialize)?$/i.test(name(f.identifier))
    )
      continue;
    const statements = direct(f.body).flatMap((n) =>
      name(n.clauses?.[0]?.condition) === "AceDB"
        ? direct(n.clauses[0].body)
        : [n],
    );
    for (const [i, n] of statements.entries()) {
      const assign = statements[i + 1];
      if (
        n.type === "AssignmentStatement" &&
        name(n.init[0]?.base) === "AceDB:New" &&
        name(n.init[0].arguments?.[1]) === target &&
        assign?.type === "AssignmentStatement" &&
        name(assign.variables[0]) === "self.db" &&
        name(assign.init[0]) === name(n.variables[0]) + ".profile"
      )
        return { db: name(f.identifier.base) + ".db", init: line(n) };
    }
  }
  return {};
}

// Keep the initialization site, not just a table called defaults.
function initialize(target, profile, all, body) {
  if (profile) return aceProfile(target, body);
  // A prefilled database defeats the nil-only copy on a fresh profile.
  if (
    all.some((n) =>
      n.variables?.some(
        (v, i) =>
          name(v) === "db" &&
          [...nodes(n.init?.[i], false)].some((t) => t.fields?.length),
      ),
    )
  )
    return {};
  for (const n of startup(body)) {
    if (
      n.type !== "ForGenericStatement" ||
      n.variables.length !== 2 ||
      name(n.iterators[0]?.base) !== "pairs" ||
      name(n.iterators[0]?.arguments?.[0]) !== target
    )
      continue;
    const [k, v] = n.variables.map(name);
    const slot = (e) =>
      e?.type === "IndexExpression" &&
      name(e.base) === "db" &&
      name(e.index) === k;
    const clause = n.body[0]?.clauses?.[0];
    const condition = clause?.condition;
    const set = clause?.body[0];
    if (
      condition?.operator === "==" &&
      slot(condition.left) &&
      condition.right.type === "NilLiteral" &&
      slot(set?.variables?.[0]) &&
      name(set.init[0]) === v
    )
      return { db: "db", init: line(n) };
  }
  return {};
}

// Only direct defaults or the AceDB profile. Deliberately ignore unrelated
// nested options, guild funding preferences and junk icons.
function settings(body, all) {
  const facts = [];
  for (const statement of body) {
    const target = name(statement.variables?.[0]);
    if (
      !/(?:^|\.)(?:db_?)?defaults$/i.test(target) ||
      statement.variables.length !== 1 ||
      !statement.init
    )
      continue;
    const fields = statement.init[0]?.fields ?? [];
    for (const group of fields) {
      const profile = fieldKey(group) === "profile";
      for (const f of profile ? (group.value.fields ?? []) : [group]) {
        const key = fieldKey(f);
        if (!keys.test(key)) continue;
        const value = f.value.type === "BooleanLiteral" ? f.value.value : null;
        facts.push({
          key,
          value,
          line: line(f),
          ...initialize(target, profile, all, body),
        });
      }
    }
  }
  // Never let a later explicit write silently override the sampled literal.
  for (const n of all) {
    if (n.type !== "AssignmentStatement") continue;
    for (const variable of n.variables) {
      const key = name(variable).split(".").at(-1);
      if (keys.test(key))
        facts.push({ key, value: null, line: line(variable) });
    }
  }
  return facts;
}

function positiveKey(node) {
  if (node.type === "LogicalExpression" && node.operator === "and") {
    const a = positiveKey(node.left);
    const b = positiveKey(node.right);
    return a !== null && b !== null && !(a && b) ? a || b : null;
  }
  if (
    ["self.db", "db", "CanMerchantRepair"].includes(name(node)) ||
    (node.type === "CallExpression" && name(node.base) === "CanMerchantRepair")
  )
    return "";
  const key = name(node).match(/^(?:self\.)?db\.(\w+)$/)?.[1];
  return keys.test(key) ? { key, db: name(node.base) } : null;
}

function poorQuality(condition) {
  if (condition.operator === "and")
    return poorQuality(condition.left) || poorQuality(condition.right);
  return (
    condition.operator === "==" &&
    name(condition.left).endsWith(".quality") &&
    condition.right.value === 0
  );
}

function transaction(body, key, functions) {
  // A direct helper invocation can wrap a merchant API. Never follow a
  // reference used as a button callback or a nested function definition.
  const blocks = [body];
  for (const s of body) {
    if (s.type !== "CallStatement") continue;
    const helper = functions.find(
      (f) => f.isLocal && name(f.identifier) === name(s.expression.base),
    );
    if (helper) blocks.push(helper.body);
  }
  // Withhold when an early exit depends on something other than merchant
  // availability, funds, repair cost or an empty junk list.
  for (const block of blocks) {
    for (const n of block) {
      if (![...nodes(n, false)].some((t) => t.type === "ReturnStatement"))
        continue;
      const condition = n.clauses?.[0]?.condition;
      if (
        !condition ||
        [...nodes(condition)].some(
          (t) =>
            t.type === "BooleanLiteral" ||
            (t.type === "Identifier" &&
              !/^(CanMerchantRepair|canRepair|cost|repairCost|GetMoney|junk)$/i.test(
                t.name,
              )),
        )
      )
        return;
    }
  }
  function find(statements, junk = false, aliases = []) {
    const merchantAliases = new Set(["C_MerchantFrame", ...aliases]);
    for (const n of statements) {
      if (n.type === "ReturnStatement") return null;
      if (
        n.type === "LocalStatement" &&
        name(n.init[0]) === "C_MerchantFrame" &&
        !n.init[0].isLocal
      )
        merchantAliases.add(name(n.variables[0]));
      if (n.type === "CallStatement") {
        const base = n.expression.base;
        const api = name(base);
        if (/repair/i.test(key)) {
          if (api === "RepairAllItems" && !base.isLocal) return n;
        } else if (
          (base.identifier?.name === "SellAllJunkItems" &&
            merchantAliases.has(name(base.base))) ||
          (junk &&
            /^(?:C_Container\.)?UseContainerItem$/.test(api) &&
            !base.isLocal &&
            !base.base?.isLocal)
        )
          return n;
      }
      if (n.type === "ForNumericStatement") {
        const result = find(n.body, junk);
        if (result) return result;
      }
      if (n.type !== "IfStatement") continue;
      // Do not search else branches, callbacks or additional user gates.
      const { condition, body } = n.clauses[0];
      const terms = [...nodes(condition)];
      if (
        terms.some(
          (t) =>
            t.type === "BooleanLiteral" ||
            t.type === "NilLiteral" ||
            (t.type === "Identifier" &&
              /(?:^db$|settings|options|profile|config|enabled$|optIn|confirm|KeyDown$)/i.test(
                t.name,
              ) &&
              t.name !== "IsSellAllJunkEnabled"),
        )
      )
        continue;
      if (
        terms.some(
          (t) =>
            t.type === "Identifier" &&
            !/money|repair|cost|merchant|item|container|quality|junk|price|locked|info|hyperlink/i.test(
              t.name,
            ),
        )
      )
        continue;
      const quality = poorQuality(condition);
      const result = find(body, junk || quality, merchantAliases);
      if (result) return result;
    }
    return null;
  }
  for (const block of blocks) {
    const result = find(block);
    if (result) return result;
  }
}

function guards(body) {
  const facts = [];
  const functions = body.filter((f) => f.type === "FunctionDeclaration");
  for (const n of startup(body)) {
    if (n.type !== "CallStatement") continue;
    const call = n.expression;
    if (literal(call.arguments?.[0]) !== "MERCHANT_SHOW") continue;
    const callback = call.arguments[1];
    const handler =
      name(call.base) === "self:RegisterEvent" && literal(callback)
        ? functions.find(
            (f) =>
              f.identifier?.indexer === ":" &&
              f.identifier.identifier.name === literal(callback) &&
              functions.some(
                (owner) =>
                  owner.body.includes(n) &&
                  name(owner.identifier.base) === name(f.identifier.base),
              ),
          )
        : /^(Watch|RegisterEvent)$/.test(name(call.base)) &&
            callback?.type === "FunctionDeclaration"
          ? callback
          : null;
    for (const statement of handler?.body ?? []) {
      if (statement.type === "ReturnStatement") break;
      if (statement.type !== "IfStatement") continue;
      const clause = statement.clauses[0];
      // A required modifier or separate opt-in may return before the
      // transaction. A positive modifier bypass leaves the normal path open.
      if (
        [...nodes(statement, false)].some(
          (t) => t.type === "ReturnStatement",
        ) &&
        !(
          clause.condition.operator === "and" &&
          /^Is(?:Shift|Alt|Control)KeyDown$/.test(
            name(clause.condition.left),
          ) &&
          name(clause.condition.right.base) === name(clause.condition.left)
        )
      )
        break;
      const positive = positiveKey(clause.condition);
      if (!positive) continue;
      const { key, db } = positive;
      const action = transaction(clause.body, key, functions);
      if (action)
        facts.push({
          key,
          db: db === "self.db" ? name(handler.identifier?.base) + ".db" : db,
          event: line(call),
          guard: line(clause),
          action: line(action),
        });
    }
  }
  return facts;
}

export function inspectLua(text) {
  const tree = lua.parse(text.replace(/^\uFEFF/, ""), {
    locations: true,
    scope: true,
    comments: false,
  });
  const all = [...nodes(tree)];
  return { settings: settings(tree.body, all), guards: guards(tree.body) };
}

const validLine = (value) => Number.isSafeInteger(value) && value > 0;
function valid(source, url, blob) {
  return (
    source?.url === "https://api.github.com" + url &&
    Number.isFinite(Date.parse(source.observedAt)) &&
    /^[0-9a-f]{40}$/.test(blob)
  );
}

export function merchantDefaults(pin, sample) {
  const unknown = { rating: null, reason: "No matching source sample." };
  if (
    !sample ||
    sample.status ||
    !Array.isArray(sample.files) ||
    sample.files.length > 8 ||
    sample.revision !== pin.revision ||
    pin.manifest?.revision !== pin.revision ||
    pin.manifest.status ||
    (pin.manifest.blob && sample.manifest !== pin.manifest.blob) ||
    !valid(sample.source, evidencePaths(pin).manifest, sample.manifest)
  )
    return unknown;
  const fields = [],
    actions = [];
  for (const file of sample.files) {
    const { path, source, blob, settings, guards } = file;
    const url =
      "/repositories/" +
      pin.addonId.slice(7) +
      "/contents/" +
      path.split("/").map(encodeURIComponent).join("/") +
      "?ref=" +
      pin.revision;
    if (
      file.status ||
      !valid(source, url, blob) ||
      !/^(?:[\w.-]+\/)*[\w.-]+\.lua$/i.test(path) ||
      path.split("/").some((p) => p === "." || p === "..")
    )
      return unknown;
    for (const f of settings) {
      if (
        !keys.test(f.key) ||
        !validLine(f.line) ||
        ![true, false, null].includes(f.value)
      )
        return unknown;
      fields.push({ ...f, path });
    }
    for (const g of guards) {
      if (
        ![g.event, g.guard, g.action].every(validLine) ||
        !/^(?:[a-zA-Z_]\w*\.)?db$/.test(g.db)
      )
        return unknown;
      actions.push({ ...g, path });
    }
  }
  const facts = {};
  for (const [feature, kind] of [
    ["junkSale", /sell/i],
    ["repair", /repair/i],
  ]) {
    const matches = fields.filter((f) => kind.test(f.key));
    if (!matches.length) continue;
    if (matches.length !== 1 || matches[0].value === null) {
      facts[feature] = { status: "ambiguous" };
      continue;
    }
    const [setting] = matches;
    const guard = actions.find(
      (a) =>
        a.key === setting.key &&
        a.db === setting.db &&
        validLine(setting.init) &&
        (a.db !== "db" || a.path === setting.path),
    );
    facts[feature] = {
      status: guard ? "merchant-guard" : "declaration",
      activation: guard
        ? setting.value
          ? "default-on"
          : "setting-required"
        : "unknown",
      setting,
      guard,
    };
  }
  const limited = Object.values(facts).some(
    (f) => f.guard && f.setting.value === true,
  );
  return {
    tier: "source",
    rating: limited ? 1 : null,
    facts,
    reason: limited
      ? "Source links an enabled default to a guarded merchant transaction. Client behavior unverified."
      : "No unambiguous default-on merchant path established. Disabled settings alone do not establish usability.",
  };
}
