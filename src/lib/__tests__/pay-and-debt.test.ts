import { describe, expect, test } from "bun:test";
import type { BudgetPlan, PayDetails } from "@/types/budget";
import { createHistory, historyReducer, type HistoryState } from "@/lib/budget-context";
import { normalizePlan, normalizeSerializedBudget } from "@/lib/budget-normalize";
import {
  createDefaultPlan,
  getSavingsTotal,
  getTotalIncome,
  getUnbudgetedAmount,
  planFromSerialized,
  serializePlan,
} from "@/lib/budget-plan";
import { decodeBudget, encodeBudget } from "@/lib/budget-serialization";
import { getDebtOutlook, getDebts, monthsToDebtFree } from "@/lib/debt";
import { parseYearlyAmount } from "@/lib/money-input";
import { getMonthlyPay, getRrspExcess, guessRegion } from "@/lib/pay";
import { projectNetWorth } from "@/lib/projection";

const PAY: PayDetails = {
  country: "CA", region: "ON", gross: 180_000, ownRrspPercent: 4, employerRrspPercent: 4,
};

type Action = Parameters<typeof historyReducer>[1];
const run = (state: HistoryState, ...actions: Action[]) => actions.reduce(historyReducer, state);
const start = () => createHistory({ currentPlan: createDefaultPlan(), savedBudgets: [], revision: 0 });
const planOf = (state: HistoryState): BudgetPlan => state.store.currentPlan;
const salary = (pay = PAY): Action => ({ type: "SET_SALARY", id: "job", label: "Salary", pay });
const rrspLines = (plan: BudgetPlan) => plan.budgetItems.filter((item) => item.fromPay);

describe("a salary before tax", () => {
  test("$180,000 in Toronto with a 4% match", () => {
    const plan = planOf(run(start(), salary()));
    expect(rrspLines(plan).map((item) => item.amount)).toEqual([600, 600]);
    expect(getSavingsTotal(plan)).toBe(1_200);
    // What's left to plan with is exactly the take-home pay.
    expect(getUnbudgetedAmount(plan)).toBeCloseTo(9_787.24, 2);
    expect(getTotalIncome(plan)).toBeCloseTo(10_987.24, 2);
  });

  test("follows changes, and undoes as one step", () => {
    const first = run(start(), salary());
    const second = run(first, salary({ ...PAY, employerRrspPercent: 0 }));
    expect(rrspLines(planOf(second)).map((item) => item.fromPay?.part)).toEqual(["own"]);
    expect(planOf(run(second, { type: "UNDO" }))).toEqual(planOf(first));
  });

  test("replaces an income item instead of adding to it", () => {
    const state = run(
      start(),
      { type: "ADD_INCOME_ITEM", item: { id: "job", label: "Pay", amount: 5_000, sortOrder: 0 } },
      salary(),
    );
    expect(planOf(state).incomeItems).toHaveLength(1);
  });

  test("removing an RRSP line stops that contribution; removing the salary clears both", () => {
    const state = run(start(), salary());
    const own = rrspLines(planOf(state)).find((item) => item.fromPay?.part === "own")!;
    const stopped = planOf(run(state, { type: "REMOVE_BUDGET_ITEM", id: own.id }));
    expect(stopped.incomeItems[0].pay?.ownRrspPercent).toBe(0);
    expect(rrspLines(stopped)).toHaveLength(1);
    const removed = planOf(run(state, { type: "REMOVE_INCOME_ITEM", id: "job" }));
    expect(removed.budgetItems).toHaveLength(0);
  });

  test("RRSP counts as saving wherever it's moved, and survives its category", () => {
    const state = run(start(), salary());
    const { categories, budgetItems } = planOf(state);
    const moved = run(state, {
      type: "MOVE_BUDGET_ITEM", id: budgetItems[0].id, categoryId: categories[0].id,
    });
    expect(getSavingsTotal(planOf(moved))).toBe(1_200);
    const deleted = run(state, {
      type: "DELETE_CATEGORY", categoryId: categories[2].id, behavior: "delete", childBehavior: "promote",
    });
    expect(getSavingsTotal(planOf(deleted))).toBe(1_200);
    expect(getUnbudgetedAmount(planOf(deleted))).toBeCloseTo(getMonthlyPay(PAY).takeHome, 2);
  });

  test("makes a savings category when there is none", () => {
    const plan = { ...createDefaultPlan(), categories: [] };
    const state = run(createHistory({ currentPlan: plan, savedBudgets: [], revision: 0 }), salary());
    expect(planOf(state).categories.map((category) => category.name)).toEqual(["Savings"]);
    expect(rrspLines(planOf(state)).every((item) => item.categoryId !== null)).toBe(true);
  });

  test("survives a reload, with amounts worked out again", () => {
    const stored = JSON.parse(JSON.stringify(planOf(run(start(), salary()))));
    stored.incomeItems[0].amount = 1;
    const plan = normalizePlan(stored)!;
    expect(plan.incomeItems[0].amount).toBeCloseTo(10_987.24, 2);
    expect(rrspLines(plan)).toHaveLength(2);
    stored.incomeItems[0].pay.region = "XX";
    expect(rrspLines(normalizePlan(stored)!)).toHaveLength(0);
  });

  test("warns past the RRSP room a salary makes", () => {
    expect(getRrspExcess(PAY)).toBe(0);
    expect(getRrspExcess({ ...PAY, ownRrspPercent: 16 })).toBeCloseTo(36_000 - 32_400, 6);
    expect(getRrspExcess({ ...PAY, gross: 400_000, ownRrspPercent: 10 })).toBeCloseTo(56_000 - 35_390, 6);
  });

  test("reads yearly amounts and guesses the province", () => {
    expect(["180k", "180,000", "180000/yr", "15000/mo", "x"].map(parseYearlyAmount)).toEqual([
      180_000, 180_000, 180_000, 180_000, null,
    ]);
    expect([guessRegion("America/Toronto"), guessRegion("America/Vancouver"), guessRegion("Europe/Paris")])
      .toEqual(["ON", "BC", "ON"]);
  });
});

function withCarLoan(state: HistoryState): HistoryState {
  return run(state, {
    type: "SET_DEBT",
    item: {
      id: "car", label: "Car loan", amount: 500, sortOrder: 0,
      categoryId: planOf(state).categories[0].id,
      debt: { balance: 6_000, annualRate: 0 },
    },
  });
}

describe("sharing and saving", () => {
  const plan = planOf(withCarLoan(run(start(), salary())));

  test("share links carry amounts but no salary or debt details", () => {
    const shared = decodeBudget(encodeBudget(plan))!;
    expect(JSON.stringify(shared)).not.toMatch(/pay|gross|region|debt|balance|180000/i);
    expect(getSavingsTotal(planFromSerialized(shared))).toBe(1_200);
  });

  test("saved plans keep both", () => {
    const stored = JSON.parse(JSON.stringify(serializePlan(plan, { includePrivate: true })));
    const saved = planFromSerialized(normalizeSerializedBudget(stored)!);
    expect(saved.incomeItems[0].pay).toEqual(PAY);
    expect(rrspLines(saved).map((item) => item.fromPay?.incomeId)).toEqual([
      saved.incomeItems[0].id, saved.incomeItems[0].id,
    ]);
    expect(getDebts(saved)[0].debt).toEqual({ balance: 6_000, annualRate: 0 });
  });
});

describe("debts", () => {
  test("are paid off, then free up the payment", () => {
    const plan = planOf(withCarLoan(start()));
    expect(monthsToDebtFree(plan)).toBe(12);
    const { owedAt, freedAt } = getDebtOutlook(plan, 24);
    expect([owedAt(0), owedAt(6), owedAt(12), owedAt(24)]).toEqual([6_000, 3_000, 0, 0]);
    expect([freedAt(12), freedAt(13)]).toEqual([0, 500]);
  });

  test("inflation matches doing it in ordinary dollars and converting at the end", () => {
    const plan = planOf(withCarLoan(start()));
    const inflation = 3;
    const prices = (month: number) => (1 + inflation / 100) ** (month / 12);
    const { owedAt, freedAt } = getDebtOutlook(plan, 24, inflation);
    const real = projectNetWorth({
      start: 1_000, monthly: 200, annualReturn: 5, annualInflation: inflation, months: 24,
      extraIn: freedAt, owedAt,
    });
    // $700 a month goes to savings and the loan together, and rises with prices.
    let owned = 1_000;
    let owed = 6_000;
    for (let month = 1; month <= 24; month += 1) {
      const paid = Math.min(500, owed);
      owed -= paid;
      owned = owned * (1 + 0.05 / 12) + 700 * prices(month) - paid;
    }
    expect(real[24]).toBeCloseTo((owned - owed) / prices(24), 4);
  });

  test("stopping tracking keeps the payment", () => {
    const plan = planOf(run(withCarLoan(start()), { type: "REMOVE_DEBT", id: "car" }));
    expect(getDebts(plan)).toHaveLength(0);
    expect(plan.budgetItems[0].amount).toBe(500);
  });
});
