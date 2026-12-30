import { describe, expect, test } from "bun:test";
import type { BudgetPlan, PayDetails, PayScenario, Scenario, SharesScenario } from "@/types/budget";
import { normalizeScenarios } from "@/lib/budget-normalize";
import { createDefaultPlan } from "@/lib/budget-plan";
import { calculateSalary } from "@/lib/canada-tax";
import { getAnswer, getBreakdown, getPayChange, getSharesOutcome, isPurchase, simulate, withGross } from "@/lib/lab";
import { findCounted, getLabOwn, getScenarios } from "@/lib/lab-own";
import { toScenario, type LabAsk } from "@/lib/lab-request";
import { decodeLabShare, encodeLabShare, getLabBasis, getProjection, getShareable } from "@/lib/lab-share";
import { estimateGross, getMonthlyPay, getTaxOnShares, syncPay } from "@/lib/pay";
import { fromShareCode } from "@/lib/share-code";

const MONTH = "2026-12";
const pay: PayDetails = { country: "CA", region: "ON", gross: 100_000, ownRrspPercent: 5, employerRrspPercent: 5 };
const raise: PayScenario = { id: "r", kind: "pay", label: "Raise", startMonth: "2027-01", gross: 120_000, pay, incomeId: "i" };
const stock: SharesScenario = {
  id: "s", kind: "shares", label: "Acme", startMonth: "2027-06", holds: "shares", count: 1_000, cost: 10, price: 110, pay, incomeId: "i",
};

function planWith(scenarios: Scenario[], settings: Partial<BudgetPlan["settings"]> = {}, withPay = true): BudgetPlan {
  const plan = createDefaultPlan();
  return syncPay({
    ...plan,
    incomeItems: [{ id: "i", label: "Salary", amount: 6_000, sortOrder: 0, ...(withPay && { pay }) }],
    settings: { ...plan.settings, annualReturn: 5, annualInflation: 2, ...settings },
    scenarios,
  });
}
const run = (plan: BudgetPlan, scenarios = getScenarios(plan)) =>
  simulate({ ...getProjection(getLabBasis(plan, MONTH), 120), scenarios });

describe("a raise", () => {
  test("only what's left after tax reaches the month; RRSPs grow net worth but can't be spent", () => {
    const change = getPayChange(raise);
    expect(change.monthlyTakeHome).toBeCloseTo(getMonthlyPay({ ...pay, gross: 120_000 }).takeHome - getMonthlyPay(pay).takeHome, 2);
    expect(change.takeHome).toBeLessThan(20_000 * 0.7);
    expect(change.gross).toBeCloseTo(change.deductions + change.ownRrsp + change.takeHome, 6);
    expect(change.monthlyRrsp).toBeCloseTo(2_000 / 12, 1);
    const plan = planWith([raise]);
    const result = run(plan);
    expect(result.monthlyChange).toBeCloseTo(change.monthlyTakeHome, 6);
    const flat = simulate({
      ...getProjection(getLabBasis(plan, MONTH), 120),
      scenarios: [{ ...raise, kind: "cash", amount: change.monthlyTakeHome, repeats: "monthly" }],
    });
    expect(result.values[120] - flat.values[120]).toBeGreaterThan(change.monthlyRrsp * 119);
    expect(result.shortfall).toBeNull();
  });

  test("the breakdown adds up, and the answer says both sides of tax", () => {
    const [before, deductions, rrsp, after] = getBreakdown(raise).map(({ amount }) => amount);
    expect(before + deductions + rrsp).toBeCloseTo(after, 6);
    const answer = getAnswer([raise], 500, getPayChange(raise).monthlyTakeHome);
    expect(answer.label).toBe("More in your pocket each month");
    expect(answer.detail).toContain("$20,000 more before it");
  });

  test("its usual name follows its direction, but a name of your own stays", () => {
    expect(withGross(raise, 80_000).label).toBe("Pay cut");
    expect(withGross({ ...raise, label: "New job" }, 80_000).label).toBe("New job");
  });

  test("follows the salary in the plan", () => {
    const plan = planWith([raise]);
    const [same] = getScenarios(plan);
    expect(same).toBe(plan.scenarios![0]);
    const next = { ...plan, incomeItems: [{ ...plan.incomeItems[0], pay: { ...pay, gross: 110_000 } }] };
    expect(getScenarios(next)[0]).toMatchObject({ gross: 120_000, pay: { gross: 110_000 } });
  });

  test("works back a salary from take-home pay", () => {
    for (const region of ["ON", "QC", "BC", "AB"] as const) {
      for (const gross of [20_000, 85_000, 300_000]) {
        const { takeHome } = calculateSalary({ gross, region });
        expect(Math.abs(estimateGross(takeHome / 12, region) - gross)).toBeLessThanOrEqual(100);
      }
    }
    const { salaries } = getLabOwn(planWith([], {}, false));
    expect(salaries[0]).toMatchObject({ isEstimated: true, incomeId: "i" });
  });
});

describe("company stock", () => {
  test("half of a gain on shares is taxed on top of pay", () => {
    const { value, tax, after } = getSharesOutcome(stock);
    expect(value).toBe(110_000);
    // 50,000 taxable on top of about 99,000 in Ontario: between a third and 48%
    expect(tax).toBeGreaterThan(50_000 * 0.33);
    expect(tax).toBeLessThan(50_000 * 0.48);
    expect(after).toBeCloseTo(value - tax, 6);
  });

  test("RSUs are taxed as pay, options cost their price, and worthless options aren't used", () => {
    const units = getSharesOutcome({ ...stock, holds: "units" });
    expect(units.tax).toBeGreaterThan(getSharesOutcome({ ...stock, cost: 0 }).tax * 1.8);
    const options = getSharesOutcome({ ...stock, holds: "options" });
    expect(options.exercise).toBe(10_000);
    expect(options.after).toBeCloseTo(100_000 - options.tax, 6);
    expect(getSharesOutcome({ ...stock, holds: "options", price: 5 }).after).toBe(0);
    // Sold below cost: no tax, no bonus either
    expect(getSharesOutcome({ ...stock, price: 5 })).toMatchObject({ tax: 0, after: 5_000 });
  });

  test("Quebec taxes three quarters of a gain on options", () => {
    const quebec = { ...pay, region: "QC" as const };
    expect(getTaxOnShares(quebec, "options", 100_000)).toBeGreaterThan(getTaxOnShares(quebec, "shares", 100_000));
    expect(getTaxOnShares(pay, "options", 100_000)).toBeCloseTo(getTaxOnShares(pay, "shares", 100_000), 6);
  });

  test("shares already in the plan aren't counted twice", () => {
    const assets = [{ id: "a", label: "Acme shares", kind: "invested" as const, value: 40_000 }];
    const plan = planWith([], { assets });
    const counted = findCounted("Acme", getLabOwn(plan));
    expect(counted).toMatchObject({ assetId: "a", value: 40_000 });
    const month = 6;
    const added = (scenario: SharesScenario) => {
      const { values, baseline } = run(plan, [scenario]);
      return values[month] - baseline[month];
    };
    const expected = 40_000 * ((1 + 0.05 / 12) / 1.02 ** (1 / 12)) ** month;
    expect(added(stock) - added({ ...stock, counted })).toBeCloseTo(expected, 4);
    expect(findCounted("Globex", getLabOwn(plan))).toBeUndefined();
    // Sold the asset since: nothing left to take off
    expect((getScenarios(planWith([{ ...stock, counted }]))[0] as SharesScenario).counted).toBeUndefined();
  });
});

describe("kept and shared", () => {
  test("both survive storage; broken ones don't", () => {
    const counted = { assetId: "a", value: 1, annualRate: 5 };
    expect(normalizeScenarios(JSON.parse(JSON.stringify([raise, { ...stock, counted }])))).toEqual([raise, { ...stock, counted }]);
    expect(normalizeScenarios([{ ...raise, pay: null }, { ...stock, count: 0 }, { ...stock, price: "x" }])).toBeUndefined();
  });

  test("a link holds what they come to, never the salary, and gives the same result", () => {
    const plan = planWith([raise, stock]);
    const code = encodeLabShare(plan, MONTH, { includesWorth: true });
    const text = JSON.stringify(fromShareCode(code));
    for (const secret of ["100000", "120000", "gross", "incomeId", "count"]) expect(text).not.toContain(secret);
    const shared = decodeLabShare(code)!;
    const theirs = simulate({ ...getProjection(shared.basis, 120), scenarios: shared.scenarios });
    const mine = run(plan, getShareable(plan));
    expect(theirs.values[120]).toBeCloseTo(mine.values[120], 0);
    expect(theirs.monthlyChange).toBeCloseTo(mine.monthlyChange, 1);
    expect(shared.scenarios.every((scenario) => scenario.kind === "cash")).toBe(true);
  });
});

describe("asked for in words", () => {
  const ask = (patch: Partial<LabAsk>, plan = planWith([])) =>
    toScenario({ name: "Test", kind: "raise", amount: 10, ...patch }, plan, MONTH);

  test("a raise in percent, a new salary, and stock", () => {
    expect(ask({})).toMatchObject({ template: "pay", scenario: { kind: "pay", gross: 110_000, startMonth: "2027-01" } });
    expect(ask({ kind: "new salary", amount: 90_000 })).toMatchObject({ scenario: { gross: 90_000 } });
    expect(ask({ kind: "company stock", amount: 50, shares: { count: 200, holds: "options", cost: 5 } })).toMatchObject({
      template: "shares",
      scenario: { kind: "shares", count: 200, holds: "options", cost: 5, price: 50 },
    });
  });

  test("says what's missing instead of guessing", () => {
    expect(ask({ kind: "company stock", amount: 50 })).toHaveProperty("problem");
    expect(ask({}, { ...planWith([]), incomeItems: [] })).toHaveProperty("problem");
    expect(ask({ amount: 0 })).toHaveProperty("problem");
    expect(ask({ amount: -100 })).toHaveProperty("problem");
  });

  test("purchases come out as before", () => {
    const made = ask({ kind: "car", amount: 30_000, loan: { down: 3_000, months: 48 }, monthlyCosts: 150 });
    if ("problem" in made || !isPurchase(made.scenario)) throw new Error("not a purchase");
    expect(made.scenario).toMatchObject({ price: 30_000, loan: { downPayment: 3_000, annualRate: 6.5, months: 48 }, monthlyCosts: 150 });
    expect(ask({ kind: "home", amount: 500_000 })).toMatchObject({ scenario: { loan: { downPayment: 100_000, months: 300 } } });
  });
});
