import { describe, expect, test } from "bun:test";
import type { BudgetPlan, GrantScenario, PayDetails, Scenario, StockGrant } from "@/types/budget";
import { getNetWorthOutlook } from "@/lib/assets";
import { normalizePay, normalizeScenarios } from "@/lib/budget-normalize";
import { createDefaultPlan, serializePlan } from "@/lib/budget-plan";
import {
  createBlankScenario, getAnswer, getBreakdown, getExpectedVests, getGrantOutcome, hasAmount, simulate, toMonthKey, addMonths,
} from "@/lib/lab";
import { getLabOwn, getMainSalary, getScenarios } from "@/lib/lab-own";
import { toScenario } from "@/lib/lab-request";
import { decodeLabShare, encodeLabShare, getLabBasis, getProjection } from "@/lib/lab-share";
import { getTaxOnShares, syncPay } from "@/lib/pay";
import { fromShareCode } from "@/lib/share-code";
import { describeNext, describeVesting, getPayouts, getSchedule, getStockIn, toVesting } from "@/lib/stock";

const MONTH = "2026-12";
const shop: StockGrant = {
  id: "g", name: "SHOP", shares: 1_600, price: 100, currency: "CAD", start: "2026-06", months: 48, every: 3, cliff: 12,
};
const bare: PayDetails = { country: "CA", region: "ON", gross: 120_000, ownRrspPercent: 0, employerRrspPercent: 0 };
const pay: PayDetails = { ...bare, grants: [shop] };
const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

function planWith(details: PayDetails, scenarios: Scenario[] = []): BudgetPlan {
  const plan = createDefaultPlan();
  return syncPay({
    ...plan,
    incomeItems: [{ id: "i", label: "Salary", amount: 0, sortOrder: 0, pay: details }],
    settings: { ...plan.settings, annualReturn: 5, annualInflation: 2 },
    scenarios,
  });
}
const more: GrantScenario = {
  id: "r", kind: "grant", label: "SHOP refresher", startMonth: "2027-01", pay, incomeId: "i",
  vesting: { shares: 400, price: 100, currency: "CAD", months: 48, every: 3, cliff: 0 },
};

describe("a vesting schedule", () => {
  test("quarterly over four years with a one-year cliff", () => {
    const vests = getSchedule(shop);
    expect(vests).toHaveLength(13);
    expect(vests[0]).toEqual({ month: "2027-06", shares: 400 });
    expect(vests[1]).toEqual({ month: "2027-09", shares: 100 });
    expect(vests.at(-1)).toEqual({ month: "2030-06", shares: 100 });
  });

  test("every share arrives, whole, whatever the schedule", () => {
    for (const shares of [1, 7, 100, 1_001]) {
      for (const [months, every, cliff] of [[48, 1, 0], [48, 3, 12], [36, 12, 0], [10, 3, 4], [12, 1, 12], [48, 3, 13]]) {
        const vests = getSchedule({ ...shop, shares, months, every, cliff });
        expect(sum(vests.map((vest) => vest.shares))).toBe(shares);
        expect(vests.every((vest) => Number.isInteger(vest.shares) && vest.shares > 0)).toBe(true);
        expect(vests.at(-1)!.month <= addMonths(shop.start, months)).toBe(true);
      }
    }
  });

  test("reads the way people say it", () => {
    expect(describeVesting(shop)).toBe("Quarterly over 4 years, after a 1 year cliff");
    expect(describeVesting({ months: 18, every: 1, cliff: 0 })).toBe("Monthly over 18 months");
    expect(describeVesting({ months: 12, every: 3, cliff: 12 })).toBe("All at once after 1 year");
    expect(describeNext(pay, shop, MONTH)).toMatch(/^Next: 400 shares in June 2027, about \$[\d,]+ after tax\.$/);
    expect(describeNext(pay, shop, "2030-06")).toBe("Everything has vested.");
  });
});

describe("what stock pay is worth", () => {
  test("a year's vests are taxed together, on top of the salary", () => {
    const payouts = getPayouts(pay, MONTH);
    const in2027 = payouts.filter(({ month }) => month.startsWith("2027"));
    expect(sum(in2027.map(({ value }) => value))).toBe(60_000);
    expect(sum(in2027.map(({ after }) => after))).toBeCloseTo(60_000 - getTaxOnShares(bare, "units", 60_000), 6);
  });

  test("shares that vested before today are left out, but still raise that year's tax", () => {
    const later = getPayouts(pay, "2027-07").filter(({ month }) => month.startsWith("2027"));
    expect(later.map(({ month }) => month)).toEqual(["2027-09", "2027-12"]);
    const rate = getTaxOnShares(bare, "units", 60_000) / 60_000;
    expect(later[0].after).toBeCloseTo(10_000 * (1 - rate), 6);
  });

  test("US dollars become Canadian, and a private company brings nothing yet", () => {
    const us = getPayouts({ ...bare, grants: [{ ...shop, currency: "USD", rate: 1.4 }] }, MONTH);
    expect(us[0].value).toBeCloseTo(56_000, 6);
    expect(getPayouts({ ...bare, grants: [{ ...shop, isPrivate: true }] }, MONTH)).toEqual([]);
  });

  test("it grows net worth when it vests, and leaves the monthly income alone", () => {
    const now = toMonthKey(new Date());
    const grant = { ...shop, start: now };
    const [plain, stocked] = [bare, { ...bare, grants: [grant] }].map((details) => planWith(details));
    expect(stocked.incomeItems[0].amount).toBe(plain.incomeItems[0].amount);
    const at = (plan: BudgetPlan, month: number) => getNetWorthOutlook(plan, 60).netWorth.extraIn!(month);
    expect(at(stocked, 11)).toBe(at(plain, 11));
    expect(at(stocked, 12)).toBeCloseTo(new Map(getStockIn(stocked)).get(12)!, 6);
    expect(at(stocked, 12)).toBeGreaterThan(20_000);
  });

  test("saving keeps it, a plan link never has it, and nonsense is dropped", () => {
    expect(normalizePay(JSON.parse(JSON.stringify(pay)))).toEqual(pay);
    expect(normalizePay({ ...pay, grants: [{ ...shop, shares: -1 }, { ...shop, start: "soon" }, 4] })).toEqual(bare);
    expect(normalizePay({ ...pay, grants: [{ ...shop, months: 1e9, every: 0, cliff: 1e9 }] })!.grants![0]).toMatchObject({ months: 240, every: 1, cliff: 240 });
    expect(JSON.stringify(serializePlan(planWith(pay)))).not.toContain("SHOP");
  });
});

describe("a refresher in Lab", () => {
  test("starts from the grant that's there, without a number of shares", () => {
    const salary = getMainSalary(getLabOwn(planWith(pay)), "grant");
    const blank = createBlankScenario("grant", { id: "x", startMonth: "2027-01", income: 0, rent: 0, salary });
    expect(blank).toMatchObject({ label: "SHOP refresher", vesting: { shares: 0, price: 100, months: 48, every: 3, cliff: 12 } });
    expect(hasAmount(blank)).toBe(false);
    const first = createBlankScenario("grant", { id: "x", startMonth: "2027-01", income: 0, rent: 0, salary: getMainSalary(getLabOwn(planWith(bare))) });
    expect(first).toMatchObject({ label: "", vesting: { shares: 0, price: 0 } });
  });

  test("comes on top of the grant that's there, and is taxed on top of it too", () => {
    const outcome = getGrantOutcome(more);
    expect(outcome.value).toBe(40_000);
    expect(outcome.after).toBeLessThan(getGrantOutcome({ ...more, pay: bare }).after);
    const plan = planWith(pay, [more]);
    const flat = { ...getProjection(getLabBasis(plan, MONTH), 60), annualReturn: 0, annualInflation: 0 };
    const { values, baseline, monthlyChange, shortfall } = simulate({ ...flat, scenarios: getScenarios(plan) });
    expect(values[60] - baseline[60]).toBeCloseTo(outcome.after, 4);
    expect(values[3]).toBe(baseline[3]);
    expect(values[4]).toBeGreaterThan(baseline[4]);
    expect(monthlyChange).toBe(0);
    expect(shortfall).toBeNull();
    expect(sum(getBreakdown(more).slice(0, 2).map(({ amount }) => amount))).toBeCloseTo(outcome.after, 6);
    expect(getAnswer([more], 1_000, 0)).toMatchObject({ label: "You’d get after tax", amount: outcome.after, detail: "$40,000 before it, vesting until January 2031" });
  });

  test("RSUs that reach a price replace what their own grant was going to bring", () => {
    const reach = { id: "s", kind: "shares", label: "Shop", startMonth: "2027-01", holds: "units", count: 800, cost: 0, price: 200, pay } as const;
    const all = sum(getPayouts(pay, MONTH).map(({ after }) => after));
    expect(getExpectedVests(reach, MONTH)).toBeCloseTo(all / 2, 6);
    expect(getExpectedVests({ ...reach, label: "Other" }, MONTH)).toBe(0);
  });

  test("a link holds what it comes to, never the shares or the price", () => {
    const plan = planWith(pay, [more]);
    const code = encodeLabShare(plan, MONTH, { includesWorth: true });
    expect(JSON.stringify(fromShareCode(code))).not.toMatch(/vesting|shares|price|"pay"/);
    const shared = decodeLabShare(code)!;
    const own = simulate({ ...getProjection(getLabBasis(plan, MONTH), 60), scenarios: getScenarios(plan) });
    const theirs = simulate({ ...getProjection(shared.basis, 60), scenarios: shared.scenarios });
    // getLabBasis goes by today's month, so only compare what the scenario adds
    expect(theirs.values[60] - theirs.baseline[60]).toBeCloseTo(own.values[60] - own.baseline[60], 0);
    expect(normalizeScenarios([more])).toEqual([more]);
  });
});

describe("in someone's own words", () => {
  test("fills in what wasn't said", () => {
    expect(toVesting({ shares: 100, price: 5, over: 48, every: 3, cliff: 12 })).toEqual({ shares: 100, price: 5, currency: "CAD", months: 48, every: 3, cliff: 12 });
    expect(toVesting({ shares: 100, price: 5, over: 36, every: 1 }).cliff).toBe(0);
    expect(toVesting({ shares: 100 }, { ...shop, currency: "USD", rate: 1.4 })).toMatchObject({ price: 100, currency: "USD", rate: 1.4, cliff: 12 });
  });

  test("a stock grant goes to Lab, or says what's missing", () => {
    const made = toScenario({ name: "Refresher", kind: "stock grant", amount: 100, stock: { shares: 400 } }, planWith(pay), MONTH);
    expect(made).toMatchObject({ template: "grant", scenario: { kind: "grant", label: "Refresher", vesting: { shares: 400, months: 48, cliff: 12 } } });
    expect(toScenario({ name: "Refresher", kind: "stock grant", amount: 100 }, planWith(pay), MONTH)).toHaveProperty("problem");
  });
});
