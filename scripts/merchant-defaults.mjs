// Static evidence only. Never load an add-on, evaluate a Lua expression or
// infer that a declared default is what a particular client actually did.
import lua from "luaparse";
import { evidencePaths } from "./grounded-assessment.mjs";

export const extractor = "merchant-paths-v4";

const keys = /^(?:autoSellJunk|sellJunk|autoRepair|repair)$/;
const line = (node) => node.loc.start.line;
const literal = (node) =>
  node?.type === "StringLiteral" &&
  /^["'][a-zA-Z_][a-zA-Z_0-9.-]*["']$/.test(node.raw)
    ? node.raw.slice(1, -1)
    : null;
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

// Refuse ambiguous names across a file. luaparse's isLocal alone cannot
// distinguish two nested locals with the same spelling or a reassignment.
function bindings(all) {
  const writes = new Map();
  for (const n of all) {
    const targets =
      n.type === "FunctionDeclaration"
        ? [n.identifier, ...n.parameters]
        : (n.variables ?? [n.variable]);
    for (const target of targets) {
      const key = name(target);
      if (!key) continue;
      if (!writes.has(key)) writes.set(key, []);
      writes.get(key).push(n);
    }
  }
  return writes;
}

export { bindings as luaBindings, name as luaName };

function fieldKey(field) {
  return field.type === "TableKeyString" ? name(field.key) : literal(field.key);
}

// Allow the already-initialized and add-on-name exits only at the start
// of their respective setup routines, never before event registration.
function setupExit(statement, context) {
  if (statement.clauses?.length !== 1) return false;
  const { condition, body } = statement.clauses[0];
  if (body.length !== 1 || body[0].type !== "ReturnStatement") return false;
  const args = body[0].arguments;
  if (context === "profile")
    return (
      name(condition) === "self.db" &&
      args.length === 1 &&
      name(args[0]) === "self.db"
    );
  return (
    context === "ADDON_LOADED" &&
    !args.length &&
    condition.operator === "~=" &&
    name(condition.left) === "name" &&
    /^(?:addon|addonName)$/i.test(name(condition.right))
  );
}

function direct(body, context) {
  const statements = [];
  for (const n of body) {
    if (
      [...nodes(n, false)].some((t) => t.type === "ReturnStatement") &&
      (statements.length || !setupExit(n, context))
    )
      break;
    statements.push(n);
  }
  return statements;
}

function defines(writes, target, key) {
  return writes.has(target + "." + key) || writes.has(target + ":" + key);
}

// A method can use an unassigned global, a single local table, or the
// add-on namespace supplied in the second vararg slot. Only the latter
// can link a profile and its consumer across Lua files.
function ownerOf(f, body, writes) {
  const base = f.identifier?.base;
  const id = name(base);
  const bindingsForId = writes.get(id);
  const init = bindingsForId?.[0];
  if (
    base?.type !== "Identifier" ||
    writes.has(id + ".db") ||
    defines(writes, id, "RegisterEvent") ||
    defines(writes, "self", "RegisterEvent") ||
    bindings(nodes(f)).has("self") ||
    overwritten(f.body, id, id + ".db", "self") ||
    overwritten(
      body.filter((n) => n !== init),
      id,
      id + ".db",
    )
  )
    return;
  if (!bindingsForId) return { id };
  if (
    bindingsForId.length !== 1 ||
    !base.isLocal ||
    !body.includes(init) ||
    init.type !== "LocalStatement" ||
    init.init.length !== 1
  )
    return;
  // Parentheses around ... discard every result after the first.
  const expr = init.init[0];
  if (
    expr.type === "VarargLiteral" &&
    name(init.variables[1]) === id &&
    expr.loc.end.line === init.loc.end.line &&
    expr.loc.end.column === init.loc.end.column
  )
    return { id, shared: true };
  if (expr.fields?.length === 0 && init.variables.length === 1) return { id };
}

function uniqueMethod(writes, id) {
  const key = name(id);
  return writes.get(key)?.length === 1 && !writes.has(key.replace(":", "."));
}

function startup(body, writes) {
  const statements = direct(body);
  for (const s of [...statements]) {
    if (
      s.type === "FunctionDeclaration" &&
      /:On(?:Enable|Initialize)$/.test(name(s.identifier)) &&
      uniqueMethod(writes, s.identifier)
    )
      statements.push(...direct(s.body));
    if (
      s.type === "AssignmentStatement" &&
      /\.(PLAYER_LOGIN|ADDON_LOADED)$/.test(name(s.variables[0])) &&
      writes.get(name(s.variables[0]))?.length === 1 &&
      s.init[0]?.type === "FunctionDeclaration"
    )
      statements.push(
        ...direct(s.init[0].body, s.variables[0].identifier?.name),
      );
  }
  return statements;
}

// Exclude assignments to the table and indexed writes to unknown keys.
function overwritten(statements, ...targets) {
  for (const n of nodes(statements, false)) {
    if (
      n.variables?.some(
        (v) =>
          targets.includes(name(v)) ||
          (v.type === "IndexExpression" && targets.includes(name(v.base))),
      )
    )
      return true;
  }
  return false;
}

function aceProfile(target, body, writes) {
  const bindings = writes.get("AceDB");
  if (bindings) {
    const expr = bindings[0].init?.[0];
    const api =
      expr?.operator === "and" && name(expr.left) === "LibStub"
        ? expr.right
        : expr;
    if (
      bindings.length !== 1 ||
      writes.has("LibStub") ||
      name(api?.base) !== "LibStub" ||
      literal(api.arguments?.[0]) !== "AceDB-3.0"
    )
      return {};
  }
  for (const f of body) {
    if (
      f.type !== "FunctionDeclaration" ||
      !uniqueMethod(writes, f.identifier) ||
      !/:Init(?:Config|DB|ialize)?$/i.test(name(f.identifier))
    )
      continue;
    const owner = ownerOf(f, body, writes);
    if (!owner || body.indexOf(writes.get(target)[0]) >= body.indexOf(f))
      continue;
    const statements = direct(f.body, "profile").flatMap((n) =>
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
        name(assign.init[0]) === name(n.variables[0]) + ".profile" &&
        !overwritten(
          statements.filter((t) => t !== assign),
          "self.db",
          target,
          target + ".profile",
        )
      )
        return {
          db: owner.id + ".db",
          init: line(n),
          initializer: f.identifier.identifier.name,
          ...(owner.shared ? { shared: true } : {}),
        };
    }
  }
  return {};
}

// Keep the initialization site, not just a table called defaults.
function initialize(target, profile, writes, body) {
  if (writes.get(target)?.length !== 1 || writes.has(target + ".profile"))
    return {};
  if (profile) {
    if (
      overwritten(
        body.filter((s) => s !== writes.get(target)[0]),
        target,
        target + ".profile",
      )
    )
      return {};
    return aceProfile(target, body, writes);
  }
  const statements = startup(body, writes);
  const db = writes.get("db") ?? [];
  const locals = db.filter((n) => n.type === "LocalStatement");
  if (locals.length > 1 || locals.some((n) => !body.includes(n))) return {};
  const assigned = db.filter(
    (n) => n.type !== "LocalStatement" || n.init.length,
  );
  const fresh = (n) => {
    const source = n.init[0];
    if (source?.fields?.length === 0) return true;
    if (source?.type !== "Identifier") return false;
    const prior = statements[statements.indexOf(n) - 1];
    const fallback = prior?.init?.[0];
    return (
      writes.get(source.name)?.length === 1 &&
      name(prior?.variables?.[0]) === source.name &&
      fallback?.operator === "or" &&
      name(fallback.left) === source.name &&
      fallback.right.fields?.length === 0
    );
  };
  if (
    (locals.length && !assigned.length) ||
    assigned.length > 1 ||
    assigned.some(
      (n) =>
        !statements.includes(n) ||
        (n.type !== "LocalStatement" && n.type !== "AssignmentStatement") ||
        n.variables.length !== 1 ||
        !fresh(n),
    )
  )
    return {};
  for (const n of statements) {
    if (
      n.type !== "ForGenericStatement" ||
      statements.indexOf(writes.get(target)[0]) >= statements.indexOf(n) ||
      n.body.length !== 1 ||
      db.some((write) => statements.indexOf(write) >= statements.indexOf(n)) ||
      writes.has("pairs") ||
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
      clause.body.length === 1 &&
      n.body[0].clauses.length === 1 &&
      slot(condition.left) &&
      condition.right.type === "NilLiteral" &&
      set?.type === "AssignmentStatement" &&
      set.variables.length === 1 &&
      set.init.length === 1 &&
      slot(set.variables[0]) &&
      name(set.init[0]) === v
    ) {
      // A separate indexed write during startup can override any setting.
      if (
        overwritten(
          statements.filter(
            (s) => s !== n && !db.includes(s) && s !== writes.get(target)[0],
          ),
          "db",
          target,
        )
      )
        return {};
      return { db: "db", init: line(n) };
    }
  }
  return {};
}

// Only direct defaults or the AceDB profile. Deliberately ignore unrelated
// nested options, guild funding preferences and junk icons.
function settings(body, all, writes) {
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
    const ambiguous = (fields) =>
      fields.some((f) => f.type === "TableKey" && !fieldKey(f));
    if (
      ambiguous(fields) ||
      fields.filter((f) => fieldKey(f) === "profile").length > 1
    )
      continue;
    for (const group of fields) {
      const profile = fieldKey(group) === "profile";
      if (profile && ambiguous(group.value.fields ?? [])) continue;
      for (const f of profile ? (group.value.fields ?? []) : [group]) {
        const key = fieldKey(f);
        if (!keys.test(key)) continue;
        const value = f.value.type === "BooleanLiteral" ? f.value.value : null;
        facts.push({
          key,
          value,
          line: line(f),
          ...initialize(target, profile, writes, body),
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
    (node.type === "CallExpression" &&
      !node.arguments.length &&
      name(node.base) === "CanMerchantRepair")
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

// For an empty-list exit only recognize a local table whose producer
// directly appends records. No loop, optional append or intervening write.
function listResult(producer) {
  if (!producer || producer.body.length < 3) return -1;
  const first = producer.body[0];
  const end = producer.body.at(-1);
  if (
    first.type !== "LocalStatement" ||
    first.variables.length !== 1 ||
    first.init[0]?.fields?.length !== 0 ||
    end.type !== "ReturnStatement"
  )
    return -1;
  const list = name(first.variables[0]);
  for (const stmt of producer.body.slice(1, -1)) {
    if (
      stmt.type !== "AssignmentStatement" ||
      stmt.variables.length !== 1 ||
      stmt.init.length !== 1 ||
      !stmt.init[0].fields
    )
      return -1;
    const { base, index } = stmt.variables[0];
    if (
      name(base) !== list ||
      index?.operator !== "+" ||
      index.left.operator !== "#" ||
      name(index.left.argument) !== list ||
      index.right.value !== 1
    )
      return -1;
  }
  return end.arguments.findIndex((n) => name(n) === list);
}

function transaction(body, key, functions, writes) {
  // A direct helper invocation can wrap a merchant API. Never follow a
  // reference used as a button callback or a nested function definition.
  const blocks = [body];
  for (const s of body) {
    if (s.type !== "CallStatement") continue;
    const helper = functions.find(
      (f) =>
        f.isLocal &&
        s.expression.base.isLocal &&
        writes.get(name(f.identifier))?.length === 1 &&
        name(f.identifier) === name(s.expression.base),
    );
    if (helper) {
      if (overwritten(helper.body, "db", "self.db")) return;
      blocks.push(helper.body);
    }
  }
  // Check the polarity of each recognized test. A return means the
  // transaction runs on the complement of this condition.
  function supported(c, exit, merchant, data) {
    const { operator, left, right, argument } = c;
    const call = (n) =>
      n?.type === "CallExpression" && n.arguments.length === 0
        ? name(n.base)
        : "";
    const kind = (n) => data.get(name(n));
    const zero = right?.type === "NumericLiteral" && right.value === 0;
    if (operator === (exit ? "or" : "and"))
      return (
        supported(left, exit, merchant, data) &&
        supported(right, exit, merchant, data)
      );
    if (exit && operator === "not")
      return supported(argument, false, merchant, data);
    if (/repair/i.test(key)) {
      if (
        kind(right) === "cost" &&
        (kind(left) === "money" ||
          (call(left) === "GetMoney" && !writes.has("GetMoney")))
      )
        return operator === (exit ? "<" : ">=");
      if (kind(left) === "cost" && zero)
        return operator === (exit ? "<=" : ">");
      return (
        !exit &&
        (["cost", "capability"].includes(kind(c)) ||
          ((name(c) === "CanMerchantRepair" ||
            call(c) === "CanMerchantRepair") &&
            !writes.has("CanMerchantRepair")))
      );
    }
    if (exit)
      return (
        operator === "==" &&
        zero &&
        left.operator === "#" &&
        kind(left.argument) === "list"
      );
    const api = (n, method) =>
      n?.type === "MemberExpression" &&
      n.indexer === "." &&
      merchant.has(name(n.base)) &&
      n.identifier.name === method &&
      !writes.has(name(n)) &&
      !writes.has("C_MerchantFrame." + method);
    if (operator === ">" && zero) {
      if (kind(left) === "price") return true;
      const count =
        left.operator === "or" && left.right.value === 0 ? left.left : left;
      return call(count) && api(count.base, "GetNumJunkItems");
    }
    if (operator === "==" && zero)
      return kind(left.base) === "item" && name(left.identifier) === "quality";
    if (operator === "not")
      return (
        kind(argument.base) === "item" &&
        name(argument.identifier) === "isLocked"
      );
    // Optional capability check, followed by a call when the API exists.
    const enabled = (n) => api(n, "IsSellAllJunkEnabled");
    if (operator === "or")
      return (
        left.operator === "not" &&
        enabled(left.argument) &&
        call(right) === name(left.argument)
      );
    return (
      merchant.has(name(c)) ||
      api(c, "SellAllJunkItems") ||
      (call(c) && enabled(c.base)) ||
      ["item", "price"].includes(kind(c)) ||
      (kind(c.base) === "item" && name(c.identifier) === "hyperlink") ||
      ([
        "C_Container",
        "C_Container.UseContainerItem",
        "UseContainerItem",
      ].includes(name(c)) &&
        !writes.has(name(c)) &&
        !writes.has(name(c.base)))
    );
  }

  function find(statements, junk = false, aliases = [], values = []) {
    const data = new Map(values);
    const locals = bindings(nodes(statements, false));
    const slotCounts = new Set();
    const merchantAliases = new Set(aliases);
    if (
      !writes.has("C_MerchantFrame") &&
      !writes.has("C_MerchantFrame.SellAllJunkItems")
    )
      merchantAliases.add("C_MerchantFrame");
    for (const n of statements) {
      if (
        n.type !== "IfStatement" &&
        [...nodes(n, false)].some((t) => t.type === "ReturnStatement")
      )
        return null;
      if (n.type === "LocalStatement" && n.init.length === 1) {
        const [expr] = n.init;
        const id = name(n.variables[0]);
        if (
          name(expr) === "C_MerchantFrame" &&
          merchantAliases.has("C_MerchantFrame") &&
          writes.get(id)?.length === 1 &&
          !writes.has(id + ".SellAllJunkItems")
        )
          merchantAliases.add(id);
        if (expr.type !== "CallExpression") continue;
        const api = name(expr.base);
        const bind = (index, kind) => {
          const variable = name(n.variables[index]);
          // In Lua, parentheses around a call discard additional results.
          if (
            index > 0 &&
            (n.loc.end.column !== expr.loc.end.column ||
              n.loc.end.line !== expr.loc.end.line)
          )
            return;
          if (locals.get(variable)?.length !== 1) return;
          if (
            (kind === "item" || kind === "list") &&
            [...nodes(statements, false)].some(
              (t) =>
                t.variables?.some((v) => name(v.base) === variable) ||
                (t.type === "CallExpression" &&
                  t.arguments.some((arg) => name(arg) === variable)) ||
                (Array.isArray(t.init) &&
                  t.init.some((v) => name(v) === variable)),
            )
          )
            return;
          data.set(variable, kind);
        };
        if (
          expr.base.isLocal &&
          !expr.arguments.length &&
          writes.get(api)?.length === 1
        ) {
          const index = listResult(
            functions.find((f) => f.isLocal && name(f.identifier) === api),
          );
          if (index !== -1) bind(index, "list");
        }
        if (writes.has(api)) continue;
        // Allow the add-on namespace passed through Lua varargs, but
        // never a locally substituted item API.
        const owner = writes.get(name(expr.base.base));
        if (
          owner &&
          (owner.length !== 1 ||
            owner[0].type !== "LocalStatement" ||
            owner[0].init.length !== 1 ||
            owner[0].init[0].type !== "VarargLiteral")
        )
          continue;
        const args = expr.arguments;
        if (!args.length && api === "GetMoney") bind(0, "money");
        if (!args.length && api === "GetRepairAllCost") {
          bind(0, "cost");
          bind(1, "capability");
        }
        if (args.every((arg) => arg.type === "Identifier")) {
          if (
            /^(?:\w+\.)?GetNumSlots$/.test(api) &&
            writes.get(id)?.length === 1
          )
            slotCounts.add(id);
          if (/^\w+\.GetItemInfo$/.test(api) && args.length === 2)
            bind(0, "item");
        }
        if (
          api === "GetItemInfo" &&
          args.length === 1 &&
          data.get(name(args[0].base)) === "item" &&
          name(args[0].identifier) === "hyperlink"
        )
          bind(10, "price");
      }
      if (n.type === "CallStatement") {
        const base = n.expression.base;
        const api = name(base);
        if (/repair/i.test(key)) {
          if (api === "RepairAllItems" && !writes.has(api)) return n;
        } else if (
          (base.identifier?.name === "SellAllJunkItems" &&
            merchantAliases.has(name(base.base))) ||
          (junk &&
            /^(?:C_Container\.)?UseContainerItem$/.test(api) &&
            !writes.has(api) &&
            !writes.has(name(base.base)))
        )
          return n;
      }
      if (n.type === "ForNumericStatement") {
        // Limit loops to literal increasing ranges and counted slots.
        if (
          n.step ||
          n.start.type !== "NumericLiteral" ||
          !(
            (n.end.type === "NumericLiteral" && n.end.value >= n.start.value) ||
            slotCounts.has(name(n.end))
          )
        )
          continue;
        const result = find(n.body, junk, merchantAliases, data);
        if (result) return result;
      }
      if (n.type !== "IfStatement") continue;
      // Do not search else branches, callbacks or additional user gates.
      const { condition, body } = n.clauses[0];
      const exit = [...nodes(n, false)].some(
        (t) => t.type === "ReturnStatement",
      );
      const known = supported(condition, exit, merchantAliases, data);
      if (exit) {
        if (
          n.clauses.length !== 1 ||
          body.at(-1)?.type !== "ReturnStatement" ||
          !known
        )
          return null;
        continue;
      }
      if (!known) continue;
      const quality = poorQuality(condition);
      const result = find(body, junk || quality, merchantAliases, data);
      if (result) return result;
    }
    return null;
  }
  for (const block of blocks) {
    const result = find(block);
    if (result) return result;
  }
}

// Registration and profile initialization may live in separate files.
// Require an explicit initializer call from the same owner’s OnInitialize.
function registration(statement, body, functions, writes, starts) {
  const lifecycle = functions.find((f) => f.body.includes(statement));
  const owner = lifecycle && ownerOf(lifecycle, body, writes);
  if (!owner || overwritten(lifecycle.body, "self.db")) return;
  const { id } = owner;
  const callback = literal(statement.expression.arguments[1]);
  const method = (key) =>
    functions.find(
      (f) =>
        name(f.identifier) === id + ":" + key &&
        uniqueMethod(writes, f.identifier) &&
        ownerOf(f, body, writes),
    );
  const handler = method(callback);
  if (!handler || defines(writes, "self", callback)) return;
  const setup = method("OnInitialize");
  if (!setup || overwritten(setup.body, "self.db")) return;
  for (const call of nodes([starts, lifecycle.body, setup.body], false)) {
    if (
      call.type !== "CallExpression" ||
      call === statement.expression ||
      ![id, "self"].includes(name(call.base.base))
    )
      continue;
    const event = call.base.identifier?.name;
    if (
      event === "UnregisterAllEvents" ||
      (["RegisterEvent", "UnregisterEvent"].includes(event) &&
        literal(call.arguments[0]) === "MERCHANT_SHOW")
    )
      return;
  }
  const calls = direct(setup.body).filter(
    (s) =>
      s.type === "CallStatement" &&
      /^self:Init(?:Config|DB|ialize)?$/i.test(name(s.expression.base)) &&
      s.expression.arguments?.length === 0,
  );
  if (calls.length !== 1) return;
  const initializer = calls[0].expression.base.identifier.name;
  if (defines(writes, "self", initializer)) return;
  if (!defines(writes, id, initializer))
    return owner.shared
      ? { handler, initializer, callback, shared: true }
      : undefined;
  if (method(initializer)) return { handler, initializer };
}

function guards(body, writes) {
  const facts = [];
  const functions = body.filter((f) => f.type === "FunctionDeclaration");
  const starts = startup(body, writes);
  for (const n of starts) {
    if (n.type !== "CallStatement") continue;
    const call = n.expression;
    if (
      call.arguments?.length !== 2 ||
      literal(call.arguments[0]) !== "MERCHANT_SHOW"
    )
      continue;
    const binding = writes.get(name(call.base));
    if (
      binding &&
      (binding.length !== 1 ||
        binding[0].type !== "FunctionDeclaration" ||
        ![...nodes(binding[0].body, false)].some(
          (t) =>
            t.type === "MemberExpression" &&
            t.identifier.name === "RegisterEvent",
        ))
    )
      continue;
    const callback = call.arguments[1];
    let match;
    if (name(call.base) === "self:RegisterEvent" && literal(callback))
      match = registration(n, body, functions, writes, starts);
    else if (
      /^(Watch|RegisterEvent)$/.test(name(call.base)) &&
      callback?.type === "FunctionDeclaration"
    )
      match = { handler: callback };
    if (!match) continue;
    const { handler, ...link } = match;
    if (
      overwritten(handler.body, "db", "self.db") ||
      overwritten(starts, "self.db")
    )
      continue;
    for (const statement of handler.body) {
      if (statement.type !== "IfStatement") {
        if (
          [...nodes(statement, false)].some((t) => t.type === "ReturnStatement")
        )
          break;
        continue;
      }
      const clause = statement.clauses[0];
      // A required modifier or separate opt-in may return before the
      // transaction. A positive modifier bypass leaves the normal path open.
      if (
        [...nodes(statement, false)].some(
          (t) => t.type === "ReturnStatement",
        ) &&
        !(
          statement.clauses.length === 1 &&
          clause.body.length === 1 &&
          clause.body[0].type === "ReturnStatement" &&
          clause.condition.operator === "and" &&
          /^Is(?:Shift|Alt|Control)KeyDown$/.test(
            name(clause.condition.left),
          ) &&
          !writes.has(name(clause.condition.left)) &&
          clause.condition.right.arguments?.length === 0 &&
          name(clause.condition.right.base) === name(clause.condition.left)
        )
      )
        break;
      const positive = positiveKey(clause.condition);
      if (!positive) continue;
      const { key, db } = positive;
      if (
        writes.has("CanMerchantRepair") &&
        [...nodes(clause.condition)].some(
          (t) => name(t) === "CanMerchantRepair",
        )
      )
        continue;
      if (db === "self.db") {
        const bound = bindings(nodes(handler));
        if (bound.has("self") || bound.has(db)) continue;
      }
      const action = transaction(clause.body, key, functions, writes);
      if (action)
        facts.push({
          key,
          db: db === "self.db" ? name(handler.identifier?.base) + ".db" : db,
          ...link,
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
  // Escaped and long-string keys can replace a recognized field through
  // an alias. A single opaque write invalidates the whole sampled path.
  if (
    all.some(
      (n) =>
        n.type === "AssignmentStatement" &&
        [...nodes(n.variables)].some(
          (v) =>
            v.type === "IndexExpression" &&
            v.index.type === "StringLiteral" &&
            /\\|^\[/.test(v.index.raw),
        ),
    )
  )
    return { status: "ambiguous-index", settings: [], guards: [] };
  const writes = bindings(all);
  const fields = settings(tree.body, all, writes);
  const result = { settings: fields, guards: guards(tree.body, writes) };
  // A later file can replace a lifecycle method or the named handler.
  // Keep only direct field names on owners that supply a shared profile.
  const owners = new Set(
    fields.filter((f) => f.shared).map((f) => f.db.split(".")[0]),
  );
  if (owners.size) {
    const names = new Set();
    for (const key of writes.keys()) {
      const [base, field, nested] = key.split(/[.:]/);
      if (field && !nested && (owners.has(base) || base === "self"))
        names.add(field);
    }
    result.ownerFields = [...names];
  }
  return result;
}

function sharedProfile(file, setting, action) {
  return (
    setting.shared === true &&
    action.shared === true &&
    typeof action.callback === "string" &&
    Array.isArray(file.ownerFields) &&
    !["OnInitialize", "OnEnable", action.callback].some((key) =>
      file.ownerFields.includes(key),
    )
  );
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
    sample?.extractor !== extractor ||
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
    const file = sample.files.find((f) => f.path === setting.path);
    const guard = actions.find(
      (a) =>
        a.key === setting.key &&
        a.db === setting.db &&
        validLine(setting.init) &&
        (a.db === "db"
          ? a.path === setting.path
          : typeof a.initializer === "string" &&
            a.initializer === setting.initializer &&
            /^Init(?:Config|DB|ialize)?$/i.test(a.initializer) &&
            (a.path === setting.path || sharedProfile(file, setting, a))),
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
