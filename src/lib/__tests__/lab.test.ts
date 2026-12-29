import { describe, expect, test } from "bun:test";
import { createHistory, historyReducer } from "@/lib/budget-context";
import { normalizePlan, normalizeScenarios, normalizeSerializedBudget } from "@/lib/budget-normalize";
import { planFromSerialized } from "@/lib/budget-plan";
import { decodeBudget, encodeBudget } from "@/lib/budget-serialization";
import {
  addMonths, createScenario, getAnswer, buyNow, getMonthsToSave, getSmallestShare, getWait, getMoneyBy, keepSavingUp, saveUpFor, fromSemiAnnualRate, getAmortization, guessTemplate, monthsBetween, simulate, summarizeLoan,
} from "@/lib/lab";
import { avoidTints, getTint } from "@/lib/lab-colors";
import { isUntouchedSample, SAMPLE_PLAN } from "@/lib/sample-plan";
import type { CashScenario, PurchaseScenario, Scenario } from "@/types/budget";

const cash = (patch: Partial<CashScenario> = {}): CashScenario => ({
  id: "c", kind: "cash", label: "Pay cut", amount: -500, repeats: "monthly", startMonth: "2027-06", ...patch,
});
const purchase = (patch: Partial<PurchaseScenario> = {}): PurchaseScenario => ({
  id: "p", kind: "purchase", label: "Mattress", price: 1200, startMonth: "2027-01", ...patch,
});
/** How much further on financing leaves you than paying in full. */
const compareWithPayingUpfront = (scenario: PurchaseScenario, input: Omit<Parameters<typeof simulate>[0], "scenarios">) => {
  const worth = (option: Scenario) => simulate({ ...input, scenarios: [option] }).values[input.months];
  return worth(scenario) - worth({ ...scenario, loan: undefined });
};
const base = { start: 10_000, monthly: 1000, annualReturn: 0, months: 12, thisMonth: "2026-12" };
const effect = (scenario: Scenario, patch = {}) => {
  const { values, baseline } = simulate({ ...base, ...patch, scenarios: [scenario] });
  return values.map((value, month) => value - baseline[month]);
};

describe("months", () => {
  test("count across years", () => {
    expect(monthsBetween("2026-12", "2027-06")).toBe(6);
    expect(monthsBetween("2027-01", "2026-12")).toBe(-1);
    expect(addMonths("2026-12", 1)).toBe("2027-01");
  });
});

describe("cash scenarios", () => {
  test("a monthly change counts from its month on", () => {
    const change = effect(cash());
    expect(change.slice(4, 9)).toEqual([0, 0, -500, -1000, -1500]);
  });

  test("a one-off counts once, in its month", () => {
    const change = effect(cash({ amount: 2000, repeats: "once" }));
    expect(change.slice(5, 8)).toEqual([0, 2000, 2000]);
  });

  test("this month and dates gone by mean now, and today stays put", () => {
    for (const startMonth of ["2026-12", "2025-03"]) {
      expect(effect(cash({ startMonth })).slice(0, 3)).toEqual([0, -500, -1000]);
    }
  });

  test("nothing changes past the horizon, or when switched off", () => {
    expect(effect(cash({ startMonth: "2030-01" })).every((value) => value === 0)).toBe(true);
    expect(effect(cash({ isOff: true })).every((value) => value === 0)).toBe(true);
  });

  test("several add up", () => {
    const { values, baseline, monthlyChange } = simulate({
      ...base, scenarios: [cash(), cash({ id: "d", amount: 200, startMonth: "2027-01" })],
    });
    expect(values[12] - baseline[12]).toBe(-500 * 7 + 200 * 12);
    expect(monthlyChange).toBe(-300);
  });
});

describe("purchases", () => {
  test("paid in full: gone, unless it can be resold", () => {
    expect(effect(purchase())[12]).toBe(-1200);
    const kept = effect(purchase({ yearlyValueChange: -50 }));
    expect(kept[1]).toBeCloseTo(0, 6);
    expect(kept[12]).toBeCloseTo(-1200 + 1200 * 0.5 ** (11 / 12), 6);
  });

  test("financed at 0%: the debt counts at once, so net worth ends up the same", () => {
    const loan = { downPayment: 200, annualRate: 0, months: 10 };
    const result = simulate({ ...base, scenarios: [purchase({ loan })] });
    expect(result.values[1] - result.baseline[1]).toBe(-1200);
    expect(result.values[12] - result.baseline[12]).toBeCloseTo(-1200, 6);
    expect(result).toMatchObject({ upfront: 200, loanPayments: 100, monthlyChange: -100, interest: 0 });
  });

  test("financing costs exactly its interest when money earns nothing", () => {
    const loan = { downPayment: 0, annualRate: 12, months: 6 };
    const { interest } = summarizeLoan(purchase(), loan);
    expect(interest).toBeGreaterThan(0);
    expect(effect(purchase({ loan }))[12]).toBeCloseTo(-1200 - interest, 6);
  });

  test("financing beats paying in full only when returns beat the rate", () => {
    const loan = { downPayment: 0, annualRate: 5, months: 60 };
    const at = (annualReturn: number) =>
      compareWithPayingUpfront(purchase({ price: 20_000, loan }), { ...base, months: 60, annualReturn });
    expect(at(8)).toBeGreaterThan(0);
    expect(at(2)).toBeLessThan(0);
    expect(at(5)).toBeCloseTo(0, 4);
  });

  test("inflation wears down a loan, but not a price or a running cost", () => {
    const input = { months: 13, annualInflation: 10 };
    const loan = { downPayment: 0, annualRate: 0, months: 12 };
    const real = simulate({ ...base, ...input, monthly: 0, start: 0, annualReturn: 0, scenarios: [purchase({ loan })] });
    // Cash loses value at the rate debts do, so owing 1200 at 0% costs 1200 of the day's dollars
    expect(real.values[1]).toBeCloseTo(-1200, 6);
    expect(real.values[13]).toBeCloseTo(-1200 / 1.1, 6);
    expect(real).toMatchObject({ loanPayments: 100, monthlyChange: -100 });
    // Fixed payments never beat paying in full when the money would earn exactly the loan's rate
    const even = purchase({ price: 20_000, loan: { downPayment: 0, annualRate: 5, months: 60 } });
    expect(compareWithPayingUpfront(even, { ...base, months: 60, annualReturn: 5, annualInflation: 3 })).toBeCloseTo(0, 4);
    const { opportunityCost } = simulate({ ...base, monthly: 0, annualReturn: 0, annualInflation: 0, scenarios: [purchase()] });
    expect(opportunityCost).toBe(0);
  });

  test("opportunity cost is the growth missed, not the money spent", () => {
    const input = { ...base, months: 121, annualReturn: 6 };
    const { opportunityCost } = simulate({ ...input, scenarios: [purchase({ price: 1000 })] });
    expect(opportunityCost).toBeCloseTo(1000 * 1.005 ** 120 - 1000, 4);
    expect(simulate({ ...base, scenarios: [purchase()] }).opportunityCost).toBe(0);
  });

  test("points out the first month the money runs out", () => {
    const result = simulate({ ...base, scenarios: [purchase({ price: 13_000, startMonth: "2027-02" })] });
    expect(result.shortfall).toEqual({ month: 2, amount: 1000 });
    expect(simulate({ ...base, scenarios: [purchase()] }).shortfall).toBeNull();
  });
});

describe("homes", () => {
  const home = createScenario("home", { id: "h", startMonth: "2027-01", income: 0, rent: 1850 }) as PurchaseScenario;

  test("compound twice a year, as Canadian fixed-rate mortgages do", () => {
    expect((1 + fromSemiAnnualRate(5) / 1200) ** 12).toBeCloseTo(1.025 ** 2, 10);
    // A published figure for $100,000 at 6% over 25 years, compounded semi-annually
    expect(summarizeLoan({ price: 100_000, kind: "home" }, { downPayment: 0, annualRate: 6, months: 300 }).payment)
      .toBeCloseTo(639.81, 1);
  });

  test("equity counts, so buying costs nothing on the day", () => {
    expect(effect(home, { months: 1 })[1]).toBeCloseTo(1850 - 900, 6);
  });

  test("the schedule pays off everything borrowed, and the interest adds up", () => {
    const years = getAmortization(home, home.loan!);
    const total = (key: "interest" | "principal") => years.reduce((sum, year) => sum + year[key], 0);
    expect(years).toHaveLength(25);
    expect(years[24].owed).toBe(0);
    expect(total("principal")).toBeCloseTo(560_000, 2);
    expect(total("interest")).toBeCloseTo(summarizeLoan(home, home.loan!).interest, 2);
  });

  test("a down payment over the price borrows nothing", () => {
    const loan = { downPayment: 5000, annualRate: 5, months: 12 };
    expect(simulate({ ...base, scenarios: [purchase({ loan })] })).toMatchObject({ upfront: 1200, loanPayments: 0 });
  });
});

describe("keeping scenarios", () => {
  const withScenarios = () => ({ ...planFromSerialized(SAMPLE_PLAN), scenarios: [cash(), purchase()] });
  const start = () => createHistory({ currentPlan: withScenarios(), savedBudgets: [], revision: 0 });

  test("they survive storage and backups; plans from before have none", () => {
    const stored = JSON.parse(JSON.stringify(withScenarios()));
    expect(normalizePlan(stored)?.scenarios).toEqual([cash(), purchase()]);
    delete stored.scenarios;
    expect(normalizePlan(stored)).not.toHaveProperty("scenarios");
  });

  test("damaged ones are dropped without losing the rest", () => {
    expect(normalizeScenarios([
      null, cash({ amount: NaN }), cash({ startMonth: "2027-13" }), purchase({ price: -5 }), { kind: "other" },
      cash({ label: " " }),
      { ...purchase(), loan: { downPayment: 0, annualRate: "x", months: 12 } },
    ])).toEqual([cash({ label: "Untitled" }), purchase()]);
    expect(normalizeScenarios("nope")).toBeUndefined();
  });

  test("they never travel in a share link", () => {
    const data = decodeBudget(encodeBudget(withScenarios()))!;
    expect(JSON.stringify(data)).not.toContain("Pay cut");
    expect(normalizeSerializedBudget({ ...data, scenarios: [cash()] })).not.toHaveProperty("scenarios");
  });

  test("a saved plan opens with its own, not the ones on screen", () => {
    const saved = (id: string, scenarios?: Scenario[]) =>
      ({ id, name: id, createdAt: "", lastModifiedAt: "", data: SAMPLE_PLAN, scenarios });
    let state = createHistory({
      currentPlan: withScenarios(), savedBudgets: [saved("a", [cash()]), saved("old")], revision: 0,
    });
    state = historyReducer(state, { type: "LOAD_SAVED_BUDGET", budgetId: "a" });
    expect(state.store.currentPlan.scenarios).toEqual([cash()]);
    state = historyReducer(state, { type: "LOAD_SAVED_BUDGET", budgetId: "old" });
    expect(state.store.currentPlan.scenarios).toBeUndefined();
  });

  test("add, edit as one step, remove, undo", () => {
    let state = start();
    for (const amount of [-1, -10, -100]) {
      state = historyReducer(state, { type: "SAVE_SCENARIO", scenario: cash({ id: "n", amount }), coalesceKey: "k" });
    }
    expect(state.past).toHaveLength(1);
    expect(state.store.currentPlan.scenarios?.[2]).toMatchObject({ amount: -100 });
    state = historyReducer(state, { type: "REMOVE_SCENARIO", id: "n" });
    expect(state.store.currentPlan.scenarios).toHaveLength(2);
    expect(state.notice).toMatchObject({ message: "Removed Pay cut", canUndo: true });
    state = historyReducer(state, { type: "UNDO" });
    expect(state.store.currentPlan.scenarios).toHaveLength(3);
  });

  test("a sample plan with scenarios is worth keeping", () => {
    expect(isUntouchedSample(planFromSerialized(SAMPLE_PLAN))).toBe(true);
    expect(isUntouchedSample(withScenarios())).toBe(false);
  });
});

describe("the plan’s own debts", () => {
  test("are in both lines, and don't change what a scenario costs", () => {
    const debts = { owedAt: (month: number) => Math.max(0, 600 - month * 100), extraIn: (month: number) => (month > 6 ? 100 : 0) };
    const { baseline, opportunityCost, monthlyShares } = simulate({ ...base, ...debts, scenarios: [cash()] });
    expect(baseline[0]).toBe(9_400);
    expect(baseline[12]).toBe(22_600);
    expect(effect(cash(), debts)).toEqual(effect(cash()));
    expect(opportunityCost).toBeCloseTo(0);
    expect(monthlyShares).toEqual({ c: -500 });
  });
});

describe("the plan’s assets", () => {
  const cashPile = { value: 20_000, annualRate: 0, isReachable: true };
  const rrsp = { value: 90_000, annualRate: 0, isReachable: false };
  const input = { ...base, start: 0, monthly: 0 };
  const laptop = purchase({ price: 10_000 });

  test("money sitting in cash misses less growth than investments", () => {
    const at = (patch: object) =>
      simulate({ ...input, months: 121, annualReturn: 6, ...patch, scenarios: [laptop] });
    expect(at({ start: 20_000 }).opportunityCost).toBeCloseTo(10_000 * 1.005 ** 120 - 10_000, 4);
    expect(at({ holdings: [cashPile] }).opportunityCost).toBeCloseTo(0, 6);
    // Both on hand: cash goes first, and the investments keep growing
    const both = at({ start: 20_000, holdings: [cashPile] });
    expect(both.opportunityCost).toBeCloseTo(0, 6);
    expect(both.baseline[121] - both.values[121]).toBeCloseTo(10_000, 6);
  });

  test("what's locked in counts as net worth, but can't pay for anything", () => {
    const stuck = simulate({ ...input, holdings: [rrsp], scenarios: [laptop] });
    expect(stuck.baseline[0]).toBe(90_000);
    expect(stuck.shortfall).toEqual({ month: 1, amount: 10_000 });
    expect(getMoneyBy(3, { ...input, holdings: [rrsp, cashPile] })).toBe(20_000);
    expect(simulate({ ...input, holdings: [rrsp, cashPile], scenarios: [laptop] }).shortfall).toBeNull();
  });

  test("RRSP contributions don't pay for anything either", () => {
    const saving = { ...input, monthly: 1_000, scenarios: [purchase({ price: 3_000, startMonth: "2027-06" })] };
    expect(simulate(saving).shortfall).toBeNull();
    expect(simulate({ ...saving, lockedIn: 800 }).shortfall).toEqual({ month: 6, amount: 1_800 });
    expect(simulate({ ...saving, lockedIn: 800 }).baseline).toEqual(simulate(saving).baseline);
  });
});

describe("tints", () => {
  const typed = (name: string) =>
    Array.from({ length: name.length + 1 }, (_, end) => getTint(0.6, { name: name.slice(0, end) }));
  const moves = (tints: number[]) => tints.slice(1).map((tint, index) => Math.abs(tint - tints[index]));

  test("close in: each thing said moves them by less", () => {
    for (const name of ["Eight Sleep", "Laptop", "Bigger apartment"]) {
      const steps = moves(typed(name));
      expect(Math.max(...steps.slice(0, 3))).toBeGreaterThan(0.1);
      steps.forEach((step, index) => expect(step).toBeLessThanOrEqual(0.42 * 0.74 ** index + 1e-9));
    }
    const priced = ["4", "45", "450", "4500"].map((amount) =>
      getTint(0.6, { name: "Trip", amount: Number(amount) }),
    );
    for (const move of moves(priced)) expect(move).toBeLessThan(0.07);
    const before = getTint(0.6, { name: "Trip", amount: 4500 });
    const after = getTint(0.6, { name: "Trip", amount: 4500, details: ["financed"] });
    expect(Math.abs(after - before)).toBeLessThanOrEqual(0.03);
  });

  test("are the same for the same words, stay on the ramp and avoid ones in use", () => {
    expect(getTint(0.6, { name: " Eight Sleep" })).toBe(getTint(0.6, { name: "eight sleep" }));
    const taken = [0.2, 0.4, 0.6, 0.95];
    for (let amount = 1; amount < 500; amount += 1) {
      const tint = getTint(0.6, { name: "Trip", amount }, taken);
      expect(tint >= 0 && tint <= 1).toBe(true);
      for (const used of taken) expect(Math.abs(tint - used)).toBeGreaterThan(0.069);
    }
    expect(avoidTints(0.5, Array.from({ length: 40 }, (_, index) => index / 39))).toBeLessThanOrEqual(1);
  });

  test("are kept when valid", () => {
    const scenarios = [{ ...cash(), tint: 0.3 }, { ...cash(), tint: 9 }];
    expect(normalizeScenarios(scenarios)?.map(({ tint }) => tint)).toEqual([0.3, undefined]);
  });
});

test("a home or a car is known by its name", () => {
  for (const name of ["home", "A lake house", "Toronto condo", "New home!"]) expect(guessTemplate(name)).toBe("home");
  for (const name of ["car", "a used truck", "Electric SUV"]) expect(guessTemplate(name)).toBe("car");
  for (const name of ["Car seat", "Dog house", "House plant", "Toy car", "Eight Sleep", ""]) {
    expect(guessTemplate(name)).toBe("purchase");
  }
});

describe("answers", () => {
  const loan = { downPayment: 0, annualRate: 10, months: 12 };
  const input = { ...base, start: 0 };

  test("waiting is offered when it skips interest or a shortfall", () => {
    expect(getMonthsToSave(1200, 400)).toBe(3);
    expect(getMonthsToSave(1201, 400)).toBe(4);
    expect(getMonthsToSave(1200, 0)).toBeNull();
    expect(getWait(purchase({ loan }), 400, input)).toEqual({ now: purchase({ loan }), shortBy: 0 });
    // Too soon to pay for in full
    expect(getWait(purchase(), 400, { ...input, monthly: 400 })?.shortBy).toBeGreaterThan(0);
    expect(getWait(purchase(), 400, base)).toBeNull();
    // Free credit, next month's money, and a lifetime of saving
    expect(getWait(purchase({ loan: { ...loan, annualRate: 0 } }), 400, input)).toBeNull();
    expect(getWait(purchase({ loan }), 5000, input)).toBeNull();
    expect(getWait(purchase({ loan }), 1, input)).toBeNull();
  });

  test("setting aside less takes longer, and can be undone", () => {
    const now = purchase({ loan });
    const saving = saveUpFor(now, 400, base.thisMonth);
    expect(saving).toMatchObject({ startMonth: "2027-03", loan: undefined, savingUp: { share: 100 } });
    expect(saveUpFor(now, 400, base.thisMonth, 50).startMonth).toBe("2027-06");
    expect(buyNow(saving)).toEqual(now);
    // Both ways stay on offer once it's chosen
    expect(getWait(saving, 400, input)?.now).toEqual(now);
    expect(getSmallestShare(1200, 400)).toBe(10);
    expect(getSmallestShare(24_000, 400)).toBe(50);
    expect(normalizeScenarios([saving])).toEqual([saving]);
    expect(normalizeScenarios([{ ...saving, savingUp: { share: 0 } }])?.[0]).not.toHaveProperty("savingUp");
  });

  test("editing what's being saved for moves the day, or ends the saving", () => {
    const saving = saveUpFor(purchase({ loan }), 400, base.thisMonth);
    const edit = (patch: Partial<PurchaseScenario>) =>
      keepSavingUp(saving, { ...saving, ...patch }, 400, base.thisMonth) as PurchaseScenario;
    expect(edit({ price: 2400 })).toMatchObject({ startMonth: "2027-06", savingUp: { share: 100 } });
    expect(edit({ startMonth: "2028-01" }).savingUp).toBeUndefined();
    expect(edit({ loan }).savingUp).toBeUndefined();
    expect(edit({ label: "Bed" }).savingUp).toBeDefined();
  });

  test("a purchase answers with its cost, and a change with what's left", () => {
    const { interest } = summarizeLoan(purchase(), loan);
    const financed = getAnswer([purchase({ loan })], 400, -100);
    expect(financed).toMatchObject({ label: "Total cost" });
    expect(financed.amount).toBeCloseTo(1200 + interest, 6);
    expect(financed.detail).toContain("more than buying outright");
    expect(getAnswer([purchase()], 400, 0).detail).toBe("About 3 months of what you have left over");
    expect(getAnswer([cash()], 400, -500)).toMatchObject({ amount: 100, isShort: true });
    expect(getAnswer([cash({ isOff: true })], 400, 0)).toMatchObject({ amount: 400, isShort: false });
  });
});
