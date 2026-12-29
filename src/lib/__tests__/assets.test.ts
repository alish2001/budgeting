import { describe, expect, test } from "bun:test";
import type { Asset } from "@/types/budget";
import {
  getNetWorth,
  getNetWorthOutlook,
  getTotalOwned,
  getUnlisted,
  getUsualRate,
  guessAssetKind,
  toHolding,
} from "@/lib/assets";
import { createHistory, historyReducer, type HistoryState } from "@/lib/budget-context";
import { normalizePlan } from "@/lib/budget-normalize";
import { createDefaultPlan } from "@/lib/budget-plan";
import { decodeBudget, encodeBudget } from "@/lib/budget-serialization";
import { monthsToReach, projectNetWorth } from "@/lib/projection";

type Action = Parameters<typeof historyReducer>[1];
const run = (state: HistoryState, ...actions: Action[]) => actions.reduce(historyReducer, state);
const planOf = (state: HistoryState) => state.store.currentPlan;
const start = (currentNetWorth?: number) => {
  const plan = createDefaultPlan();
  if (currentNetWorth !== undefined) plan.settings.currentNetWorth = currentNetWorth;
  return createHistory({ currentPlan: plan, savedBudgets: [], revision: 0 });
};
const asset = (id: string, kind: Asset["kind"], value: number, annualRate?: number): Asset => ({
  id, label: id, kind, value, ...(annualRate === undefined ? {} : { annualRate }),
});
const add = (item: Asset, isUnlisted = false): Action => ({ type: "SET_ASSET", asset: item, isUnlisted });

describe("listing assets", () => {
  test("a plan without assets keeps the net worth that was typed in", () => {
    const plan = planOf(start(40_000));
    expect([getTotalOwned(plan), getNetWorth(plan)]).toEqual([40_000, 40_000]);
    const { netWorth } = getNetWorthOutlook(plan, 120);
    expect(projectNetWorth({ ...netWorth, months: 120 })).toEqual(
      projectNetWorth({ start: 40_000, monthly: 0, annualReturn: 5, annualInflation: 2.1, months: 120 }),
    );
  });

  test("money already counted isn't counted twice, and undo puts it back", () => {
    const listed = run(start(40_000), add(asset("TFSA", "invested", 15_000), true));
    expect([getUnlisted(planOf(listed)), getTotalOwned(planOf(listed))]).toEqual([25_000, 40_000]);
    const both = run(listed, add(asset("Car", "vehicle", 10_000)));
    expect(getTotalOwned(planOf(both))).toBe(50_000);
    // A new balance changes the total; only listing something new moves money.
    const updated = run(both, add(asset("TFSA", "invested", 16_000), true));
    expect([getUnlisted(planOf(updated)), getTotalOwned(planOf(updated))]).toEqual([25_000, 51_000]);
    expect(getUnlisted(planOf(run(listed, { type: "UNDO" })))).toBe(40_000);
  });

  test("they survive storage, and bad ones are dropped", () => {
    const plan = planOf(run(start(), add(asset("Condo", "home", 500_000, 4))));
    const stored = JSON.parse(JSON.stringify(plan));
    stored.settings.assets.push({ label: "Broken", value: "lots" }, { label: "Odd", kind: "toString", value: 5 });
    expect(normalizePlan(stored)!.settings.assets?.map(({ label, kind, value, annualRate }) => [label, kind, value, annualRate]))
      .toEqual([["Condo", "home", 500_000, 4], ["Odd", "other", 5, undefined]]);
  });

  test("they stay out of share links, and stay when a shared plan is opened", () => {
    const state = run(start(), add(asset("Secret villa", "home", 987_654)));
    expect(JSON.stringify(decodeBudget(encodeBudget(planOf(state))))).not.toMatch(/villa|987654|asset/i);
    const opened = run(state, { type: "IMPORT_PLAN", plan: createDefaultPlan() });
    expect(getTotalOwned(planOf(opened))).toBe(987_654);
  });

  test("the name gives away the type", () => {
    expect(["My TFSA", "RRSP", "Condo downtown", "Honda car", "House savings", "Chequing", "Violin"].map(guessAssetKind))
      .toEqual(["invested", "retirement", "home", "vehicle", "cash", "cash", null]);
  });
});

describe("growth", () => {
  test("each type changes at its own rate, and investments follow the plan's", () => {
    const settings = { annualReturn: 6, annualInflation: 3 };
    expect((["cash", "invested", "retirement", "home", "vehicle", "other"] as const).map((kind) => getUsualRate(kind, settings)))
      .toEqual([2.4, 6, 6, 4, -15, 3]);
    const car = projectNetWorth({
      start: 0, holdings: [toHolding({ kind: "vehicle", value: 20_000 }, settings)],
      monthly: 0, annualReturn: 6, months: 12,
    });
    expect(car[12]).toBeCloseTo(17_000, 6);
  });

  test("moving money from the typed-in figure to an investment changes nothing", () => {
    const project = (state: HistoryState) =>
      projectNetWorth({ ...getNetWorthOutlook(planOf(state), 240).netWorth, months: 240 })[240];
    const before = start(40_000);
    expect(project(run(before, add(asset("TFSA", "invested", 15_000), true)))).toBeCloseTo(project(before), 4);
    expect(project(run(before, add(asset("RRSP", "retirement", 15_000), true)))).toBeCloseTo(project(before), 4);
  });

  test("money going out uses cash before investments, and never what's locked in", () => {
    const base = { start: 1_000, monthly: -300, annualReturn: 0, months: 5 };
    const cash = { value: 500, annualRate: -1e-9, isReachable: true };
    const rrsp = { value: 9_000, annualRate: 12, isReachable: false };
    expect(projectNetWorth({ ...base, holdings: [cash] })[5]).toBeCloseTo(0, 4);
    // The RRSP goes on growing untouched while the rest runs out.
    expect(projectNetWorth({ ...base, months: 10, holdings: [cash, rrsp] })[10])
      .toBeCloseTo(9_000 * 1.01 ** 10 - 1_500, 4);
    // Cash that earns nothing is spent while the investments keep earning.
    const earning = { ...base, annualReturn: 12, monthly: 0, months: 12, extraIn: (month: number) => (month === 1 ? -500 : 0) };
    const idle = { ...cash, annualRate: 0 };
    expect(projectNetWorth({ ...earning, holdings: [idle] })[12]).toBeCloseTo(1_000 * 1.01 ** 12, 6);
  });

  test("spending more than there is stays linear, as Lab relies on", () => {
    const cost = (startWith: number) => {
      const plan = { start: startWith, monthly: 100, annualReturn: 5, annualInflation: 2, months: 60 };
      const without = projectNetWorth(plan)[60];
      return without - projectNetWorth({ ...plan, extraIn: (month) => (month === 3 ? -10_000 : 0) })[60];
    };
    expect(cost(0)).toBeCloseTo(cost(50_000), 6);
  });
});

describe("what a milestone counts", () => {
  const reach = (state: HistoryState, which: "netWorth" | "money" | "reachable", target: number) =>
    monthsToReach(target, getNetWorthOutlook(planOf(state), 720)[which]);

  test("an emergency fund can't be an RRSP or a home", () => {
    const locked = run(start(), add(asset("RRSP", "retirement", 40_000)), add(asset("Home", "home", 600_000)));
    expect(reach(locked, "reachable", 6_000)).toBeNull();
    expect(reach(locked, "money", 40_000)).toBe(0);
    expect(reach(locked, "netWorth", 640_000)).toBe(0);
    expect(reach(run(locked, add(asset("Savings", "cash", 6_000))), "reachable", 6_000)).toBe(0);
  });

  test("a mortgage counts against the home first, then against money", () => {
    const withMortgage = (home: number) =>
      run(start(), add(asset("Funds", "invested", 100_000)), add(asset("Home", "home", home)), {
        type: "SET_DEBT",
        item: {
          id: "m", label: "Mortgage", amount: 2_000, sortOrder: 0, categoryId: null,
          debt: { balance: 400_000, annualRate: 0 },
        },
      });
    const moneyToday = (home: number) =>
      projectNetWorth({ ...getNetWorthOutlook(planOf(withMortgage(home)), 12).money, months: 0 })[0];
    expect(moneyToday(500_000)).toBe(100_000);
    expect(moneyToday(350_000)).toBe(50_000);
    expect(getNetWorth(planOf(withMortgage(500_000)))).toBe(200_000);
  });
});
