import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const price = (value) => value === null || integer(value);
const known = (value) => value === null || typeof value === "boolean";
const professions = ["Tailoring", "Enchanting", "Cooking"];

function validateScenario(scenario) {
  const {
    startSkill,
    targetSkill,
    rankCap,
    characterLevel,
    items,
    recipes,
    training,
  } = scenario;
  assert.ok(
    professions.includes(scenario.profession) &&
      [startSkill, targetSkill, rankCap, characterLevel].every(integer) &&
      startSkill <= rankCap &&
      targetSkill > startSkill &&
      typeof scenario.faction === "string",
    "Invalid scenario prerequisites",
  );
  for (const [id, item] of Object.entries(items)) {
    assert.ok(
      /^\d+$/.test(id) &&
        integer(item.owned) &&
        price(item.available) &&
        price(item.price) &&
        [
          item.vendor,
          item.conditionalAuction,
          item.conditionalDisenchant,
        ].every((value) => value === undefined || integer(value)),
      `Invalid item: ${id}`,
    );
  }
  const ids = new Set();
  for (const recipe of recipes) {
    assert.ok(
      integer(recipe.id) &&
        !ids.has(recipe.id) &&
        typeof recipe.name === "string" &&
        known(recipe.known) &&
        integer(recipe.minSkill) &&
        recipe.chance >= 0 &&
        recipe.chance <= 1 &&
        typeof recipe.chance === "number",
      "Invalid recipe",
    );
    ids.add(recipe.id);
    for (const amounts of [recipe.reagents, recipe.output])
      for (const [id, quantity] of Object.entries(amounts))
        assert.ok(
          Object.hasOwn(items, id) && integer(quantity) && quantity > 0,
          "Invalid reagent or output",
        );
    assert.ok(
      Object.keys(recipe.reagents).every(
        (id) => !Object.hasOwn(recipe.output, id),
      ),
      "Self-consuming recipe outside scenario model",
    );
  }
  if (training)
    assert.ok(
      [
        training.minSkill,
        training.minCharacterLevel,
        training.newCap,
        training.fee,
      ].every(integer) &&
        training.newCap > rankCap &&
        training.minSkill <= rankCap &&
        known(training.available),
      "Invalid rank training",
    );
}

const add = (record, id, quantity) => {
  if (quantity) record[id] = (record[id] ?? 0) + quantity;
};
const take = (record, id, quantity) => {
  const used = Math.min(record[id] ?? 0, quantity);
  if (used === record[id]) delete record[id];
  else if (used) record[id] -= used;
  return used;
};
const valueOf = (record, items, key) =>
  Object.entries(record).reduce(
    (sum, [id, quantity]) =>
      sum === null || items[id][key] == null
        ? null
        : sum + quantity * items[id][key],
    0,
  );

function advanceSkill(distribution, chance, cap) {
  const next = new Map();
  const addChance = (skill, probability) => {
    if (probability) next.set(skill, (next.get(skill) ?? 0) + probability);
  };
  for (const [skill, probability] of distribution) {
    addChance(skill, probability * (1 - chance));
    addChance(Math.min(cap, skill + 1), probability * chance);
  }
  return next;
}

// The ordered route, item prices in copper, and fixed per-craft probabilities
// are scenario assumptions. This models neither a real character nor a market.
export function evaluateRoute(scenario, steps) {
  validateScenario(scenario);
  assert.ok(
    Array.isArray(steps) && steps.length > 0,
    "Expected a nonempty route",
  );
  const { items, recipes, training, startSkill, targetSkill } = scenario;
  const owned = Object.fromEntries(
    Object.entries(items)
      .filter(([, item]) => item.owned)
      .map(([id, item]) => [id, item.owned]),
  );
  const shopping = {},
    ownedUsed = {},
    consumed = {},
    craftedRemaining = {};
  let skill = new Map([[startSkill, 1]]);
  let minimumSkill = startSkill,
    maximumSkill = startSkill;
  let cap = scenario.rankCap,
    crafts = 0,
    feesCopper = 0;
  const stop = (status, reason) => ({ status, reason });
  const prerequisite = (minSkill) => {
    return minimumSkill >= minSkill
      ? "met"
      : maximumSkill < minSkill
        ? "unmet"
        : "uncertain";
  };
  for (const step of steps) {
    if (step.train === true) {
      assert.deepEqual(
        Object.keys(step),
        ["train"],
        "Expected a single training action",
      );
      if (
        !training ||
        cap !== scenario.rankCap ||
        training.available === false ||
        scenario.characterLevel < training.minCharacterLevel ||
        prerequisite(training.minSkill) === "unmet"
      )
        return stop("infeasible", "training prerequisite not met");
      if (
        training.available === null ||
        prerequisite(training.minSkill) === "uncertain"
      )
        return stop("unknown", "training prerequisite uncertain");
      cap = training.newCap;
      feesCopper += training.fee;
      continue;
    }
    assert.ok(
      Object.keys(step).length === 2 &&
        integer(step.craft) &&
        integer(step.count) &&
        step.count > 0 &&
        crafts + step.count <= 1000,
      "Expected bounded positive craft count",
    );
    const recipe = recipes.find(({ id }) => id === step.craft);
    if (
      !recipe ||
      recipe.known === false ||
      prerequisite(recipe.minSkill) === "unmet"
    )
      return stop("infeasible", `recipe unavailable: ${step.craft}`);
    if (recipe.known === null || prerequisite(recipe.minSkill) === "uncertain")
      return stop("unknown", `recipe availability unknown: ${step.craft}`);

    for (const [id, perCraft] of Object.entries(recipe.reagents)) {
      const needed = perCraft * step.count;
      add(consumed, id, needed);
      const afterCrafted = needed - take(craftedRemaining, id, needed);
      const fromStock = take(owned, id, afterCrafted);
      add(ownedUsed, id, fromStock);
      add(shopping, id, afterCrafted - fromStock);
      if (shopping[id] && items[id].available === null)
        return stop("unknown", `supply unknown: ${id}`);
      if ((shopping[id] ?? 0) > items[id].available)
        return stop("infeasible", `insufficient supply: ${id}`);
    }
    for (const [id, quantity] of Object.entries(recipe.output))
      add(craftedRemaining, id, quantity * step.count);
    crafts += step.count;
    if (recipe.chance === 1)
      minimumSkill = Math.min(cap, minimumSkill + step.count);
    if (recipe.chance > 0)
      maximumSkill = Math.min(cap, maximumSkill + step.count);
    for (let i = 0; i < step.count; i++)
      skill = advanceSkill(skill, recipe.chance, cap);
  }

  const minimumGain = minimumSkill - startSkill;
  const maximumGain = maximumSkill - startSkill;
  const expectedGain = [...skill].reduce(
    (sum, [value, probability]) => sum + (value - startSkill) * probability,
    0,
  );
  const missingPrices = [
    ...new Set([...Object.keys(shopping), ...Object.keys(ownedUsed)]),
  ]
    .filter((id) => items[id].price === null)
    .sort();
  const purchasesCopper = valueOf(shopping, items, "price");
  const grossCopper =
    purchasesCopper === null ? null : purchasesCopper + feesCopper;
  const ownedCopper = valueOf(ownedUsed, items, "price");
  // Sell only remaining crafted units (never owned inputs or consumed intermediates).
  // Auction and disenchant values are alternative hypotheses, not added to vendor receipts.
  const proceeds = (key) =>
    Object.entries(craftedRemaining).reduce(
      (sum, [id, quantity]) => sum + quantity * (items[id][key] ?? 0),
      0,
    );
  const vendorCopper = proceeds("vendor");
  const netCopper = grossCopper === null ? null : grossCopper - vendorCopper;
  const economicCopper =
    netCopper === null || ownedCopper === null ? null : netCopper + ownedCopper;
  const progress = prerequisite(targetSkill);
  return {
    ...(progress === "unmet"
      ? stop("infeasible", "target skill not reached")
      : progress === "uncertain"
        ? stop("unknown", "target skill not guaranteed")
        : missingPrices.length
          ? stop("unknown", "missing prices")
          : { status: "feasible" }),
    targetOutcome:
      progress === "met"
        ? "guaranteed"
        : progress === "unmet"
          ? "unreachable"
          : "possible",
    crafts,
    expectedGain,
    minimumGain,
    maximumGain,
    consumed,
    shopping,
    ownedUsed,
    remainingOwned: owned,
    craftedRemaining,
    missingPrices,
    feesCopper,
    grossCopper,
    ownedCopper,
    vendorCopper,
    netCopper,
    economicCopper,
    conditionalAuctionCopper: proceeds("conditionalAuction"),
    conditionalDisenchantCopper: proceeds("conditionalDisenchant"),
  };
}

export function replayProfessionScenarios(fixture) {
  assert.ok(
    fixture.schemaVersion === 1 &&
      fixture.methodVersion === "profession-leveling-task-v1" &&
      fixture.cohort === "evidence/professions/cohort-v1.json" &&
      fixture.provenance.kind === "synthetic-control" &&
      fixture.provenance.clientInterface === 16001 &&
      /^[a-f0-9]{64}$/.test(fixture.provenance.recipeSourceSha256) &&
      /\/[a-f0-9]{40}\//.test(fixture.provenance.recipeSource),
    "Unsupported scenario version or provenance",
  );
  assert.deepEqual(
    fixture.scenarios.map(({ profession }) => profession),
    professions,
  );
  return fixture.scenarios.map((scenario) => {
    assert.ok(
      scenario.routes.some(({ id }) => id === scenario.baseline) &&
        new Set(scenario.routes.map(({ id }) => id)).size ===
          scenario.routes.length &&
        typeof scenario.referenceScope === "string",
      "Expected unique matched routes and fixed baseline",
    );
    const routes = scenario.routes.map(({ id, steps, expected }) => {
      const actual = evaluateRoute(scenario, steps);
      assert.ok(
        ["feasible", "unknown", "infeasible"].includes(expected.status) &&
          [
            "crafts",
            "expectedGain",
            "minimumGain",
            "maximumGain",
            "shopping",
            "consumed",
            "ownedUsed",
            "grossCopper",
            "netCopper",
            "ownedCopper",
            "economicCopper",
            "vendorCopper",
            "conditionalAuctionCopper",
            "conditionalDisenchantCopper",
          ].every((key) => Object.hasOwn(expected, key)),
        "Missing outcome contract",
      );
      for (const [key, value] of Object.entries(expected))
        assert.deepEqual(actual[key], value, `${scenario.id}/${id}: ${key}`);
      return { id, ...actual };
    });
    return {
      id: scenario.id,
      profession: scenario.profession,
      baseline: scenario.baseline,
      referenceScope: scenario.referenceScope,
      routes,
    };
  });
}

if (process.argv[1]?.endsWith("/profession-scenarios.mjs")) {
  const fixture = JSON.parse(
    await readFile("evidence/professions/scenarios-v1.json", "utf8"),
  );
  console.log(
    JSON.stringify(
      {
        provenance: fixture.provenance,
        scenarios: replayProfessionScenarios(fixture),
      },
      null,
      2,
    ),
  );
}
