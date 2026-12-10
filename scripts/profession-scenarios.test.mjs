import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateRoute,
  replayProfessionScenarios,
} from "./profession-scenarios.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("../evidence/professions/scenarios-v1.json", import.meta.url),
    "utf8",
  ),
);
const clone = () => JSON.parse(JSON.stringify(fixture));

describe("matched profession scenarios", () => {
  it("replays all recorded manual expectations deterministically", () => {
    const result = replayProfessionScenarios(fixture);
    expect(result).toEqual(replayProfessionScenarios(fixture));
    expect(result.map(({ profession }) => profession)).toEqual([
      "Tailoring",
      "Enchanting",
      "Cooking",
    ]);
    expect(result.map(({ baseline }) => baseline)).toEqual([
      "buy-bolts",
      "certain",
      "train-then-finish",
    ]);
  });

  it("reconciles intermediates and owned stock without counting either twice", () => {
    const scenario = fixture.scenarios[0];
    const result = evaluateRoute(scenario, scenario.routes[2].steps);
    expect(result).toMatchObject({
      status: "feasible",
      crafts: 4,
      expectedGain: 2,
      consumed: { 2320: 2, 2589: 4, 2996: 2 },
      shopping: { 2320: 2, 2589: 2 },
      ownedUsed: { 2589: 2 },
      craftedRemaining: { 2570: 2 },
      grossCopper: 12,
      ownedCopper: 8,
      vendorCopper: 22,
      netCopper: -10,
      economicCopper: -2,
      conditionalAuctionCopper: 36,
      conditionalDisenchantCopper: 28,
    });
    const routes = replayProfessionScenarios(fixture)[0].routes;
    expect(
      Math.min(...routes.map(({ economicCopper }) => economicCopper)),
    ).toBe(-2);
  });

  it("does not promise skill gains or make missing prices zero", () => {
    const scenario = clone().scenarios[1];
    const steps = scenario.routes[1].steps;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      expectedGain: 2,
      minimumGain: 0,
      maximumGain: 4,
      grossCopper: 18,
      ownedCopper: 6,
      economicCopper: 24,
    });
    scenario.items["10940"].price = null;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      grossCopper: null,
      netCopper: null,
      ownedCopper: null,
      economicCopper: null,
      missingPrices: ["10940"],
      shopping: { 10940: 3 },
      ownedUsed: { 10940: 1 },
    });
    scenario.items["10940"].price = 10;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      grossCopper: 30,
      ownedCopper: 10,
      economicCopper: 40,
    });
    scenario.items["10940"].available = 2;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "infeasible",
      reason: "insufficient supply: 10940",
    });
  });

  it("separates uncertain markets from certain progress, and bounds expected skill at the cap", () => {
    const scenario = clone().scenarios[1];
    const steps = scenario.routes[0].steps;
    scenario.items["247786"].price = null;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      reason: "missing prices",
      targetOutcome: "guaranteed",
      grossCopper: null,
      ownedCopper: 0,
      vendorCopper: 0,
    });
    scenario.items["247786"].available = null;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      reason: "supply unknown: 247786",
    });
    scenario.rankCap = 11;
    expect(evaluateRoute(scenario, scenario.routes[1].steps)).toMatchObject({
      status: "infeasible",
      targetOutcome: "unreachable",
      minimumGain: 0,
      maximumGain: 1,
      expectedGain: 0.9375,
    });
  });

  it("requires rank, recipe eligibility and skill progress", () => {
    const scenario = clone().scenarios[2];
    const steps = scenario.routes[0].steps;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "feasible",
      feesCopper: 20,
      expectedGain: 2,
    });
    expect(evaluateRoute(scenario, [{ train: true }])).toMatchObject({
      status: "infeasible",
      reason: "training prerequisite not met",
    });
    expect(evaluateRoute(scenario, [{ craft: 2541, count: 1 }])).toMatchObject({
      status: "infeasible",
      reason: "target skill not reached",
    });
    scenario.training.available = null;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      reason: "training prerequisite uncertain",
    });
    scenario.training.available = true;
    scenario.recipes[0].chance = 0.5;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      reason: "training prerequisite uncertain",
    });
    scenario.recipes[0].chance = 1;
    scenario.characterLevel = 9;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "infeasible",
      reason: "training prerequisite not met",
    });
    scenario.recipes[0].known = false;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "infeasible",
      reason: "recipe unavailable: 2541",
    });
    scenario.recipes[0].known = null;
    expect(evaluateRoute(scenario, steps)).toMatchObject({
      status: "unknown",
      reason: "recipe availability unknown: 2541",
    });
  });

  it("rejects malformed or changed fixture results and mismatched versions", () => {
    const changed = clone();
    changed.scenarios[0].routes[0].expected.grossCopper = 23;
    expect(() => replayProfessionScenarios(changed)).toThrow();
    changed.scenarios[0].routes[0].expected.grossCopper = 24;
    changed.scenarios[0].recipes[0].reagents["2589"] = -1;
    expect(() => replayProfessionScenarios(changed)).toThrow();
    changed.schemaVersion = 2;
    expect(() => replayProfessionScenarios(changed)).toThrow(/version/i);
    expect(() =>
      evaluateRoute(fixture.scenarios[0], [{ craft: 2387, count: -1 }]),
    ).toThrow();
  });
});
